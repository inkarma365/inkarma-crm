import type { Locale } from "@/i18n/locales";
import calendarDomain from "@/i18n/messages/calendar-domain";
import { tFor } from "@/i18n/translate";

/** "adesso", "3 min fa", "2 ore fa", "5 giorni fa" (a time in the future counts as "adesso"). */
export function relativeTime(at: Date, now: Date, locale: Locale = "it"): string {
  const t = tFor(calendarDomain, locale);
  const s = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 1000));
  if (s < 45) return t("relative.now");
  const min = Math.round(s / 60);
  if (min < 60) return t("relative.minutes", { count: min });
  const h = Math.round(min / 60);
  if (h < 24) return t.plural("relative.hours", h);
  const d = Math.round(h / 24);
  return t.plural("relative.days", d);
}
