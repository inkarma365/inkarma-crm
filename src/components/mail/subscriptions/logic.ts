/** Pure logic of the «Iscrizioni» page (client- and server-safe). */
import type { SubscriptionStatus, UnsubscribeMethod } from "@/domain/mail/types";
import { romeDateKey } from "@/domain/rome-time";
import { formatDate, formatTime } from "@/lib/format";

/** A `SubscriptionView` as the browser gets it: instants in milliseconds, only what is shown. */
export type SubscriptionRow = {
  accountId: string;
  key: string;
  name: string;
  address: string;
  count30: number;
  count90: number;
  readRate: number;
  lastReceivedAt: number | null;
  method: UnsubscribeMethod | null;
  httpUrl: string | null;
  mailto: { to: string; subject: string } | null;
  refusal: string | null;
  status: SubscriptionStatus;
  actedAt: number | null;
  error: string | null;
  seenAfterAt: number | null;
  suggested: boolean;
};

export type Cleanup = "archive" | "trash";

export const rowId = (r: { accountId: string; key: string }) => `${r.accountId} ${r.key}`;

export const NO_METHOD_REASON = "Non offre un modo per disiscriverti: puoi bloccarlo";

/** Why «Disiscrivi» is disabled, as visible text; null when it works. */
export function unsubscribeReason(row: Pick<SubscriptionRow, "refusal" | "method">): string | null {
  return row.refusal ?? (row.method ? null : NO_METHOD_REASON);
}

/** Whether «Disiscrivi» makes sense for the row's state. */
export function isOpen(row: Pick<SubscriptionRow, "status">): boolean {
  return row.status === "attiva" || row.status === "tenuta" || row.status === "errore";
}

export type Filters = { accountId: string; status: SubscriptionStatus | ""; suggestedOnly: boolean };
export const NO_FILTERS: Filters = { accountId: "", status: "", suggestedOnly: false };

/**
 * The rows to show. Those acted on during this visit stay, so their outcome can be read even when
 * they no longer match the status filter or «solo suggeriti».
 */
export function filterRows(rows: SubscriptionRow[], filters: Filters, acted: ReadonlySet<string>): SubscriptionRow[] {
  return rows.filter((r) => {
    if (filters.accountId && r.accountId !== filters.accountId) return false;
    if (acted.has(rowId(r))) return true;
    return (!filters.status || r.status === filters.status) && (!filters.suggestedOnly || r.suggested);
  });
}

export type Summary = { senders: number; emails90: number; suggested: number };

export function summarize(rows: SubscriptionRow[], accountId: string): Summary {
  const mine = rows.filter((r) => (!accountId || r.accountId === accountId) && r.count90 > 0);
  return {
    senders: mine.length,
    emails90: mine.reduce((n, r) => n + r.count90, 0),
    suggested: mine.filter((r) => r.suggested).length,
  };
}

const count = (n: number) => new Intl.NumberFormat("it-IT", { useGrouping: "always" }).format(n);

export function headline({ senders, emails90, suggested }: Summary): string {
  if (senders === 0) return "Negli ultimi 90 giorni non ti ha scritto nessuna newsletter o lista.";
  const wrote =
    senders === 1
      ? `1 mittente ti ha scritto ${count(emails90)} email negli ultimi 90 giorni.`
      : `${count(senders)} mittenti ti hanno scritto ${count(emails90)} email negli ultimi 90 giorni.`;
  if (suggested === 0) return wrote;
  return `${wrote} Non ne apri ${count(suggested)}.`;
}

/** «alle 10:42» today, «il 03/12/2026» before. */
export function whenActed(at: number, now: Date): string {
  const d = new Date(at);
  return romeDateKey(d) === romeDateKey(now) ? `alle ${formatTime(d)}` : `il ${formatDate(d)}`;
}

/** What happened, shown in the row; null for a sender nobody touched. */
export function outcomeText(row: SubscriptionRow, now: Date): string | null {
  const when = row.actedAt ? ` ${whenActed(row.actedAt, now)}` : "";
  switch (row.status) {
    case "attiva":
      return null;
    case "disiscritta":
      return `Disiscritto${when}`;
    case "in_corso":
      return `Email di disiscrizione inviata${when}`;
    case "da_confermare":
      return "Completa sul sito";
    case "bloccata":
      return `Bloccato${when}: le nuove email vanno nel cestino`;
    case "tenuta":
      return "Tenuta: non te la suggeriamo più";
    case "errore":
      return row.error ?? "Disiscrizione non riuscita";
  }
}

/** Only web addresses are ever opened (the header is written by the sender). */
export function safeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

export type Plan = {
  oneClick: SubscriptionRow[];
  mailto: SubscriptionRow[];
  /** To be finished on the sender's site, one by one. */
  link: SubscriptionRow[];
  skipped: { row: SubscriptionRow; reason: string }[];
};

/** What «Disiscrivi» on several rows would do. */
export function unsubscribePlan(rows: SubscriptionRow[]): Plan {
  const plan: Plan = { oneClick: [], mailto: [], link: [], skipped: [] };
  for (const row of rows) {
    const reason = unsubscribeReason(row) ?? (isOpen(row) ? null : "Già gestito");
    if (reason) plan.skipped.push({ row, reason });
    else if (row.method === "one_click") plan.oneClick.push(row);
    else if (row.method === "mailto") plan.mailto.push(row);
    else plan.link.push(row);
  }
  return plan;
}

export const planned = (plan: Plan) => [...plan.oneClick, ...plan.mailto, ...plan.link];

export function cleanupMessage(action: Cleanup, result: { ok: number; failed: number }): string {
  const verb = action === "archive" ? ["archiviata", "archiviate"] : ["spostata nel cestino", "spostate nel cestino"];
  if (result.ok === 0 && result.failed === 0) return "Nessuna email da spostare";
  const done = result.ok === 1 ? `1 email ${verb[0]}` : `${count(result.ok)} email ${verb[1]}`;
  if (result.failed === 0) return done;
  return `${done}, ${count(result.failed)} non spostate`;
}
