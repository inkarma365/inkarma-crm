/**
 * The URL is the state of the mail client: view / mailbox / folder in the path, `?m=` the open
 * email, `?q=` the search, `?ordine=importanza` the sort. Pure: no React, no window.
 */
import { MAIL_VIEWS, SPECIAL_USE_LABELS, mailViewHref, type Category, type MailView, type SpecialUse } from "@/domain/mail/types";

export type MailScope =
  | { kind: "view"; view: MailView }
  | { kind: "account"; accountId: string; folderId: string | null };

export type MailSort = "data" | "importanza";

export type ListState = { q: string; sort: MailSort };

export type UrlState = ListState & { m: string | null };

type Params = { get(name: string): string | null };

export function readUrlState(params: Params): UrlState {
  return {
    m: params.get("m") || null,
    q: params.get("q") ?? "",
    sort: params.get("ordine") === "importanza" ? "importanza" : "data",
  };
}

export function scopeHref(scope: MailScope): string {
  if (scope.kind === "view") return mailViewHref(scope.view);
  const base = `/posta/casella/${encodeURIComponent(scope.accountId)}`;
  return scope.folderId ? `${base}/${encodeURIComponent(scope.folderId)}` : base;
}

export const scopeKey = (scope: MailScope): string =>
  scope.kind === "view" ? `vista:${scope.view}` : `casella:${scope.accountId}:${scope.folderId ?? ""}`;

export const listKey = (scope: MailScope, state: ListState): string => `${scopeKey(scope)}|${state.sort}|${state.q.trim()}`;

/** The JSON route behind a list (`GET /api/posta/messaggi`). */
export function listApiUrl(scope: MailScope, state: ListState, page: { cursor?: string | null; limit?: number } = {}): string {
  const p = new URLSearchParams();
  if (scope.kind === "view") p.set("vista", scope.view);
  else {
    p.set("casella", scope.accountId);
    if (scope.folderId) p.set("cartella", scope.folderId);
  }
  if (state.q.trim()) p.set("q", state.q.trim());
  if (state.sort === "importanza") p.set("ordine", "importanza");
  if (page.cursor) p.set("cursor", page.cursor);
  if (page.limit) p.set("limite", String(page.limit));
  return `/api/posta/messaggi?${p}`;
}

/** The current query string with some mail parameters changed (`null` or empty = removed). */
export function mailSearch(current: string, patch: { m?: string | null; q?: string | null; sort?: MailSort }): string {
  const p = new URLSearchParams(current);
  const set = (key: string, value: string | null | undefined) => {
    if (value) p.set(key, value);
    else p.delete(key);
  };
  if ("m" in patch) set("m", patch.m);
  if ("q" in patch) set("q", patch.q?.trim() ? patch.q : null);
  if (patch.sort) set("ordine", patch.sort === "importanza" ? "importanza" : null);
  const s = p.toString();
  return s ? `?${s}` : "";
}

// ── Search operators (the filters menu writes them into the search box) ────────────────────────

const TOKENS = /(?:[^\s"]+:)?"[^"]*"?|\S+/g;

const tokensOf = (q: string): string[] => q.match(TOKENS) ?? [];

export const hasSearchToken = (q: string, token: string): boolean =>
  tokensOf(q).some((t) => t.toLowerCase() === token.toLowerCase());

export function toggleSearchToken(q: string, token: string): string {
  const tokens = tokensOf(q);
  return hasSearchToken(q, token)
    ? tokens.filter((t) => t.toLowerCase() !== token.toLowerCase()).join(" ")
    : [...tokens, token].join(" ");
}

export function categoryOfSearch(q: string): string | null {
  const token = tokensOf(q).find((t) => t.toLowerCase().startsWith("categoria:"));
  return token ? token.slice("categoria:".length).toLowerCase() : null;
}

export function setSearchCategory(q: string, category: Category | null): string {
  const rest = tokensOf(q).filter((t) => !t.toLowerCase().startsWith("categoria:"));
  return (category ? [...rest, `categoria:${category}`] : rest).join(" ");
}

export const SEARCH_OPERATORS: { token: string; help: string }[] = [
  { token: "da:", help: "mittente" },
  { token: "a:", help: "destinatario" },
  { token: "oggetto:", help: "parole nell'oggetto" },
  { token: "ha:allegati", help: "con allegati" },
  { token: "è:nonletta", help: "non lette" },
  { token: "è:stella", help: "con stella" },
  { token: "categoria:", help: "cliente, supporto, newsletter…" },
  { token: "prima:", help: "data, es. 2026-11-01" },
  { token: "dopo:", help: "data, es. 2026-11-01" },
];

// ── Titles and empty states ────────────────────────────────────────────────────────────────────

type TitleAccount = { id: string; name: string; folders: { id: string; name: string; specialUse: SpecialUse }[] };

export const viewLabel = (view: MailView): string => MAIL_VIEWS.find((v) => v.slug === view)?.label ?? "Posta";

export const folderLabel = (folder: { name: string; specialUse: SpecialUse }): string =>
  folder.specialUse === "altro" ? folder.name : SPECIAL_USE_LABELS[folder.specialUse];

export function scopeTitle(scope: MailScope, accounts: TitleAccount[]): string {
  if (scope.kind === "view") return viewLabel(scope.view);
  const account = accounts.find((a) => a.id === scope.accountId);
  if (!account) return "Casella";
  const folder = account.folders.find((f) => f.id === scope.folderId);
  return folder ? `${account.name} · ${folderLabel(folder)}` : account.name;
}

export function emptyListText(scope: MailScope, q: string): string {
  if (q.trim()) return `Nessuna email per "${q.trim()}" — prova senza filtri`;
  if (scope.kind === "view" && scope.view === "arrivo") {
    return "Nessuna email da leggere. Le bozze da approvare sono in Da approvare.";
  }
  return scope.kind === "view" ? "Nessuna email in questa vista." : "Nessuna email in questa cartella.";
}
