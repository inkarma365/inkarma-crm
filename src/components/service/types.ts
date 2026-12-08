import { INTL_TAG, type Locale } from "@/i18n/locales";

import type { PaymentMethod } from "@/domain/payment";

/** Plain data shared by the server cards and the client dialogs (no server or db imports here). */
export type ServiceFormOptions = {
  kinds: { value: string; label: string }[];
  periods: { value: string; label: string; months: number }[];
  /** The customer's domains a service can be linked to. */
  domains: { id: string; name: string }[];
  /** The customer's services that are not add-ons themselves (choice of the main service). */
  parents: { id: string; description: string; nextRenewalAt: string; paymentMethod: PaymentMethod | null; cancelled: boolean }[];
  /** Notice days of the global settings, per billing period. */
  defaultLeadDays: Record<string, number[]>;
};

export type ServiceFormData = {
  id: string;
  kind: string;
  description: string;
  domainId: string | null;
  provider: string | null;
  priceCents: number;
  costCents: number | null;
  period: string;
  startedAt: string | null;
  nextRenewalAt: string;
  autoRenew: boolean;
  reminderEnabled: boolean;
  notes: string | null;
  parentServiceId: string | null;
  paymentMethod: PaymentMethod | null;
  reminderDays: number[] | null;
  /** Add-ons of this service: all of them and the ones still active. */
  childCount: number;
  activeChildCount: number;
};

/** "2027-03-12" → "12/03/2027" (Italian) without going through a Date (no timezone surprises). */
export function formatKey(key: string, locale: Locale = "it"): string {
  const [y, m, d] = key.split("-");
  if (locale === "hr") return keyDateFmt.format(new Date(`${key}T00:00:00Z`));
  return `${d}/${m}/${y}`;
}

const keyDateFmt = new Intl.DateTimeFormat(INTL_TAG.hr, { timeZone: "UTC", day: "numeric", month: "numeric", year: "numeric" });
const monthFmts: Record<Locale, Intl.DateTimeFormat> = {
  it: new Intl.DateTimeFormat(INTL_TAG.it, { timeZone: "UTC", month: "long", year: "numeric" }),
  hr: new Intl.DateTimeFormat(INTL_TAG.hr, { timeZone: "UTC", month: "long", year: "numeric" }),
};

/** "2027-01" → "Gennaio 2027" (Italian) / "Siječanj 2027" (Croatian). */
export function monthLabel(monthKey: string, locale: Locale = "it"): string {
  const s = monthFmts[locale].format(new Date(`${monthKey}-01T00:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
}
