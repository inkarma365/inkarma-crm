import { romeDaysSince } from "@/domain/rome-time";
import { makeFormat } from "@/i18n/format";
import type { Locale } from "@/i18n/locales";

/** dd/MM/yyyy in Europe/Rome (Croatian: d.M.yyyy.). */
export function formatDate(d: Date | string, locale: Locale = "it"): string {
  return makeFormat(locale).date(d);
}

/** HH:mm in Europe/Rome. */
export function formatTime(d: Date | string, locale: Locale = "it"): string {
  return makeFormat(locale).time(d);
}

/** "02/12/2026 alle 10:00" (Europe/Rome), for sentences. */
export function formatWhen(d: Date | string, locale: Locale = "it"): string {
  return makeFormat(locale).when(d);
}

/** dd/MM/yyyy HH:mm in Europe/Rome. */
export function formatDateTime(d: Date | string, locale: Locale = "it"): string {
  return makeFormat(locale).dateTime(d);
}

/**
 * Amount in cents → "1.234,50 €" (it-IT, thousands always grouped: its ICU data only groups from
 * 10.000 up, which would print "1250,50 €").
 */
export function formatEuro(cents: number, locale: Locale = "it"): string {
  return makeFormat(locale).euro(cents);
}

/**
 * Days from `from` to `now` counted as Europe/Rome calendar days, never negative: a status changed
 * yesterday evening is "1 g" this morning, as on the Home list (never blocks of 24 hours).
 */
export function daysSince(from: Date | string, now: Date = new Date()): number {
  return romeDaysSince(new Date(from), now);
}

/** "Mario Rossi" → "MR" (avatar fallback). */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
