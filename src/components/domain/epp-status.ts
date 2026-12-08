import type { Locale } from "@/i18n/locales";
import calendarDomain from "@/i18n/messages/calendar-domain";
import { tFor } from "@/i18n/translate";

type EppKey = keyof typeof calendarDomain.it.epp;

function isEppKey(key: string): key is EppKey {
  return Object.prototype.hasOwnProperty.call(calendarDomain.it.epp, key);
}

/** A WHOIS/RDAP status ("clientTransferProhibited", "client transfer prohibited") in plain language; unknown ones as they are. */
export function eppStatusLabel(raw: string, locale: Locale = "it"): string {
  const key = raw.toLowerCase().replace(/[^a-z]/g, "");
  if (!isEppKey(key)) return raw;
  return tFor(calendarDomain, locale)(`epp.${key}` as const);
}
