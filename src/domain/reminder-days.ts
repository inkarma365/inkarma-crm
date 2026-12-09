/**
 * Notice days before a service expires: its own list, or the global settings. Pure (client-safe).
 */

export const REMINDER_DAYS_LIMITS = { min: 0, max: 365, count: 5 } as const;

// i18n: data (translated in the catalogs services-extra and server-core)
export const REMINDER_DAYS_ERROR = `Scrivi da 1 a ${REMINDER_DAYS_LIMITS.count} numeri diversi tra ${REMINDER_DAYS_LIMITS.min} e ${REMINDER_DAYS_LIMITS.max}, separati da virgola`;

/** A valid own list: 1–5 distinct integers 0–365. */
export function isReminderDays(days: unknown): days is number[] {
  return (
    Array.isArray(days) &&
    days.length >= 1 &&
    days.length <= REMINDER_DAYS_LIMITS.count &&
    days.every((d) => Number.isInteger(d) && d >= REMINDER_DAYS_LIMITS.min && d <= REMINDER_DAYS_LIMITS.max) &&
    new Set(days).size === days.length
  );
}

/** "60, 30,7" → [60, 30, 7] (descending), or null when the text is not a valid list. */
export function parseReminderDays(text: string): number[] | null {
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  const days = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  return isReminderDays(days) ? days.sort((a, b) => b - a) : null;
}
