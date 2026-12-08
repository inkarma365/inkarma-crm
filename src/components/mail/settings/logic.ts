/**
 * Pure helpers of the mail settings screens (client- and server-safe): presets of the new mailbox
 * wizard, texts of the sync state, costs and sizes, and the rows of the access lists.
 */
import type { MailSecurity, SyncState } from "@/domain/mail/types";
import { romeDateKey } from "@/domain/rome-time";
import { formatTime, formatWhen } from "@/lib/format";

export type ActionState<T = object> = ({ ok: true } & T) | { ok: false; error: string };

// ── New mailbox ──────────────────────────────────────────────────────────────────────────────

export const ACCOUNT_PRESETS = [
  { key: "mailcow", label: "Mailcow (inKarma)" },
  { key: "gmail", label: "Gmail" },
  { key: "altro", label: "Altro" },
] as const;
export type AccountPreset = (typeof ACCOUNT_PRESETS)[number]["key"];

export type ServerValues = {
  imapHost: string;
  imapPort: number;
  imapSecurity: MailSecurity;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: MailSecurity;
};

export function presetServers(preset: AccountPreset, presetHost: string): ServerValues {
  if (preset === "gmail") {
    return {
      imapHost: "imap.gmail.com",
      imapPort: 993,
      imapSecurity: "tls",
      smtpHost: "smtp.gmail.com",
      smtpPort: 465,
      smtpSecurity: "tls",
    };
  }
  if (preset === "mailcow") {
    return { imapHost: presetHost, imapPort: 993, imapSecurity: "tls", smtpHost: presetHost, smtpPort: 465, smtpSecurity: "tls" };
  }
  return { imapHost: "", imapPort: 993, imapSecurity: "tls", smtpHost: "", smtpPort: 587, smtpSecurity: "starttls" };
}

/** The port people expect when they change the security, unless they typed one of their own. */
export function portFor(protocol: "imap" | "smtp", security: MailSecurity, current: number): number {
  const known = protocol === "imap" ? { tls: 993, starttls: 143 } : { tls: 465, starttls: 587 };
  return current === known.tls || current === known.starttls ? known[security] : current;
}

// ── Sync state ───────────────────────────────────────────────────────────────────────────────

export type SyncSummary = { tone: "ok" | "errore" | "attesa" | "spenta"; label: string };

/** One sentence for the list of mailboxes. `error` is already an Italian sentence without secrets. */
export function syncSummary(state: SyncState, enabled: boolean, now: Date): SyncSummary {
  if (!enabled) return { tone: "spenta", label: "Disattivata" };
  const when = (ms: number) => {
    const d = new Date(ms);
    return romeDateKey(d) === romeDateKey(now) ? `alle ${formatTime(d)}` : `il ${formatWhen(d)}`;
  };
  if (state.status === "errore") {
    return { tone: "errore", label: `${state.error ?? "Sincronizzazione non riuscita"}${state.errorAt ? ` (${when(state.errorAt)})` : ""}` };
  }
  if (state.status === "in_corso") return { tone: "attesa", label: "Sincronizzazione in corso" };
  if (state.status === "mai" || !state.lastSyncAt) return { tone: "attesa", label: "In attesa di sincronizzazione" };
  return { tone: "ok", label: `Sincronizzata ${when(state.lastSyncAt)}` };
}

// ── Numbers ──────────────────────────────────────────────────────────────────────────────────

const it = (v: number, max = 2, min = 0) =>
  new Intl.NumberFormat("it-IT", { maximumFractionDigits: max, minimumFractionDigits: min, useGrouping: "always" }).format(v);

export const formatInt = (v: number) => it(Math.round(v), 0);

/** OpenRouter bills in dollars: «0,4 cent» for the tiny ones, «1,25 $» otherwise. */
export function formatUsd(usd: number): string {
  if (!usd) return "0 $";
  if (usd < 0.01) return `${it(usd * 100, usd < 0.001 ? 3 : 1)} cent`;
  return `${it(usd, 2, 2)} $`;
}

/** Characters / 4, the same estimate the assistant's side uses. */
export const estimateTokens = (chars: number) => Math.ceil(chars / 4);

export function formatContext(tokens: number): string {
  if (!tokens) return "contesto non indicato";
  if (tokens >= 1_000_000) return `${it(tokens / 1_000_000, 1)} M token`;
  return `${it(tokens / 1000, 0)} mila token`;
}

export function formatModelPrice(promptUsdPerM: number, completionUsdPerM: number): string {
  if (!promptUsdPerM && !completionUsdPerM) return "prezzo non indicato";
  return `${it(promptUsdPerM, 3)} $ in · ${it(completionUsdPerM, 3)} $ out, per milione di token`;
}

/** Share of the monthly budget, 0–100 (a budget of 0 is spent at once). */
export function budgetPercent(spent: number, budget: number): number {
  if (budget <= 0) return 100;
  return Math.min(100, Math.max(0, (spent / budget) * 100));
}

// ── Access and notifications ─────────────────────────────────────────────────────────────────

export type AccessRow = { userId: string; notify: boolean };

/**
 * The new rows of a mailbox after choosing which operators see it. Rows of administrators (who see
 * everything: their row only stores the notification choice) are kept, as is everybody's choice.
 */
export function accessAfterOperators(current: AccessRow[], operatorIds: string[], adminIds: string[]): AccessRow[] {
  const previous = new Map(current.map((r) => [r.userId, r.notify]));
  const admins = current.filter((r) => adminIds.includes(r.userId));
  const operators = [...new Set(operatorIds)]
    .filter((id) => !adminIds.includes(id))
    .map((userId) => ({ userId, notify: previous.get(userId) ?? true }));
  return [...admins, ...operators];
}

/**
 * The rows after changing who is notified. `notify` covers administrators and the operators with
 * access; an operator without a row never gets one here (a row would grant access).
 */
export function accessAfterNotify(current: AccessRow[], notify: Record<string, boolean>, adminIds: string[]): AccessRow[] {
  const rows = new Map(current.map((r) => [r.userId, r.notify]));
  for (const [userId, on] of Object.entries(notify)) {
    if (rows.has(userId) || adminIds.includes(userId)) rows.set(userId, on);
  }
  return [...rows].map(([userId, on]) => ({ userId, notify: on }));
}

/** `id` moved by `delta` places; the same array when it cannot move. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
