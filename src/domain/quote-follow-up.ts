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

const ago = (n: number) => (n === 0 ? "oggi" : n === 1 ? "ieri" : `${n} giorni fa`);

/**
 * The one reminder shown on the home list for a quote awaiting an answer (never an automatic
 * message to the customer): expired, then not opened for 2 days, then opened 3+ days without answer.
 */
export function quoteFollowUp(
  link: { sentAt: Date; firstOpenedAt: Date | null },
  now: Date,
  validityDays: number,
): QuoteHint | null {
  const until = quoteValidUntil(link.sentAt, validityDays);
  if (until && now.getTime() > until.getTime()) return { tone: "warn", text: `Preventivo scaduto il ${dateLabel(until)} senza risposta` };
  if (!link.firstOpenedAt) {
    const n = romeDaysSince(link.sentAt, now);
    return n >= QUOTE_NOT_OPENED_DAYS ? { tone: "warn", text: `Preventivo non ancora aperto · inviato ${ago(n)}` } : null;
  }
  const n = romeDaysSince(link.firstOpenedAt, now);
  return n >= QUOTE_NO_ANSWER_DAYS ? { tone: "info", text: `Aperto ${ago(n)}, nessuna risposta: un richiamo?` } : null;
}
