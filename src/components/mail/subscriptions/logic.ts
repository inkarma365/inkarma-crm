/** Pure logic of the «Iscrizioni» page (client- and server-safe). */
import { formatInt, groupedCount } from "@/components/mail/settings/logic";
import type { SubscriptionStatus, UnsubscribeMethod } from "@/domain/mail/types";
import { romeDateKey } from "@/domain/rome-time";
import type { Locale } from "@/i18n/locales";
import messages from "@/i18n/messages/mailset-subs";
import { tFor } from "@/i18n/translate";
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

export const NO_METHOD_REASON = messages.it.reason.noMethod;

/** Why «Disiscrivi» is disabled, as visible text; null when it works. */
export function unsubscribeReason(row: Pick<SubscriptionRow, "refusal" | "method">, locale: Locale = "it"): string | null {
  return row.refusal ?? (row.method ? null : tFor(messages, locale)("reason.noMethod"));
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

export function headline({ senders, emails90, suggested }: Summary, locale: Locale = "it"): string {
  const t = tFor(messages, locale);
  if (senders === 0) return t("headline.none");
  const wrote = groupedCount(
    t.plural("headline.wrote", senders, { emails: formatInt(emails90, locale) }),
    senders,
    locale,
  );
  if (suggested === 0) return wrote;
  return `${wrote} ${t("headline.unopened", { number: formatInt(suggested, locale) })}`;
}

/** «alle 10:42» today, «il 03/12/2026» before. */
export function whenActed(at: number, now: Date, locale: Locale = "it"): string {
  const t = tFor(messages, locale);
  const d = new Date(at);
  return romeDateKey(d) === romeDateKey(now)
    ? t("when.at", { time: formatTime(d, locale) })
    : t("when.on", { date: formatDate(d, locale) });
}

/** What happened, shown in the row; null for a sender nobody touched. */
export function outcomeText(row: SubscriptionRow, now: Date, locale: Locale = "it"): string | null {
  const t = tFor(messages, locale);
  // one sentence per shape: no time, today at a time, on an earlier day
  const dated = (key: "unsubscribed" | "sent" | "blocked") => {
    if (!row.actedAt) return t(`outcome.${key}`);
    const d = new Date(row.actedAt);
    return romeDateKey(d) === romeDateKey(now)
      ? t(`outcome.${key}At`, { time: formatTime(d, locale) })
      : t(`outcome.${key}On`, { date: formatDate(d, locale) });
  };
  switch (row.status) {
    case "attiva":
      return null;
    case "disiscritta":
      return dated("unsubscribed");
    case "in_corso":
      return dated("sent");
    case "da_confermare":
      return t("outcome.completeOnSite");
    case "bloccata":
      return dated("blocked");
    case "tenuta":
      return t("outcome.kept");
    case "errore":
      return row.error ?? t("outcome.failed");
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
export function unsubscribePlan(rows: SubscriptionRow[], locale: Locale = "it"): Plan {
  const plan: Plan = { oneClick: [], mailto: [], link: [], skipped: [] };
  for (const row of rows) {
    const reason = unsubscribeReason(row, locale) ?? (isOpen(row) ? null : tFor(messages, locale)("reason.handled"));
    if (reason) plan.skipped.push({ row, reason });
    else if (row.method === "one_click") plan.oneClick.push(row);
    else if (row.method === "mailto") plan.mailto.push(row);
    else plan.link.push(row);
  }
  return plan;
}

export const planned = (plan: Plan) => [...plan.oneClick, ...plan.mailto, ...plan.link];

export function cleanupMessage(action: Cleanup, result: { ok: number; failed: number }, locale: Locale = "it"): string {
  const t = tFor(messages, locale);
  if (result.ok === 0 && result.failed === 0) return t("cleanup.none");
  const done = groupedCount(
    t.plural(action === "archive" ? "cleanup.archived" : "cleanup.trashed", result.ok),
    result.ok,
    locale,
  );
  if (result.failed === 0) return done;
  return t("cleanup.partial", { done, failed: formatInt(result.failed, locale) });
}
