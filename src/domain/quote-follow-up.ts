import type { Locale } from "../i18n/locales";
import hintMessages from "../i18n/messages/server-quote-hint";
import { tFor } from "../i18n/translate";
import { addDaysKey, romeDateKey, romeDaysSince, romeToUtc } from "./rome-time";

export const QUOTE_NOT_OPENED_DAYS = 2;
export const QUOTE_NO_ANSWER_DAYS = 3;

export type QuoteHint = { tone: "warn" | "info"; text: string };

/** End of the Rome day `validityDays` after `sentAt`; null when validityDays is 0 (no expiry printed). */
export function quoteValidUntil(sentAt: Date, validityDays: number): Date | null {
  if (validityDays <= 0) return null;
  return new Date(romeToUtc(addDaysKey(romeDateKey(sentAt), validityDays + 1)).getTime() - 1);
}

const dateLabel = (d: Date) => {
  const [y, m, day] = romeDateKey(d).split("-");
  return `${day}/${m}/${y}`;
};

/**
 * The one reminder shown on the home list for a quote awaiting an answer (never an automatic
 * message to the customer): expired, then not opened for 2 days, then opened 3+ days without answer.
 */
export function quoteFollowUp(
  link: { sentAt: Date; firstOpenedAt: Date | null },
  now: Date,
  validityDays: number,
  locale: Locale = "it",
): QuoteHint | null {
  const t = tFor(hintMessages, locale);
  const ago = (n: number) => (n === 0 ? t("today") : n === 1 ? t("yesterday") : t.plural("daysAgo", n));
  const until = quoteValidUntil(link.sentAt, validityDays);
  if (until && now.getTime() > until.getTime()) return { tone: "warn", text: t("expired", { date: dateLabel(until) }) };
  if (!link.firstOpenedAt) {
    const n = romeDaysSince(link.sentAt, now);
    return n >= QUOTE_NOT_OPENED_DAYS ? { tone: "warn", text: t("notOpened", { ago: ago(n) }) } : null;
  }
  const n = romeDaysSince(link.firstOpenedAt, now);
  return n >= QUOTE_NO_ANSWER_DAYS ? { tone: "info", text: t("noAnswer", { ago: ago(n) }) } : null;
}
