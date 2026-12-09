import { keyToLocalDate, romeDateKey } from "@/domain/rome-time";
import { INTL_TAG, type Locale } from "@/i18n/locales";
import { isTerminal, type Status } from "@/domain/status";

/** "12 gennaio" (with the year when it is not the current one) for a Rome day key `YYYY-MM-DD`. */
export function formatDeadline(key: string, now: Date = new Date(), locale: Locale = "it"): string {
  const sameYear = key.slice(0, 4) === romeDateKey(now).slice(0, 4);
  return new Intl.DateTimeFormat(INTL_TAG[locale], {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(keyToLocalDate(key));
}

/** Shorter form for tables: "12 gen" / "12 gen 2027". */
export function formatDeadlineShort(key: string, now: Date = new Date(), locale: Locale = "it"): string {
  const sameYear = key.slice(0, 4) === romeDateKey(now).slice(0, 4);
  return new Intl.DateTimeFormat(INTL_TAG[locale], {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  })
    .format(keyToLocalDate(key))
    .replace(/\.$/, "");
}

/** The expected delivery is past and the project is still open. */
export function isOverdue(deadline: string | null, status: Status, now: Date = new Date()): boolean {
  return !!deadline && !isTerminal(status) && deadline < romeDateKey(now);
}
