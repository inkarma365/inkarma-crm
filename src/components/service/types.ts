/** Plain data shared by the server cards and the client dialogs (no server or db imports here). */
export type ServiceFormOptions = {
  kinds: { value: string; label: string }[];
  periods: { value: string; label: string; months: number }[];
  /** The customer's domains a service can be linked to. */
  domains: { id: string; name: string }[];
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
};

/** "2027-03-12" → "12/03/2027" without going through a Date (no timezone surprises). */
export function formatKey(key: string): string {
  const [y, m, d] = key.split("-");
  return `${d}/${m}/${y}`;
}

const monthFmt = new Intl.DateTimeFormat("it-IT", { timeZone: "UTC", month: "long", year: "numeric" });

/** "2027-01" → "Gennaio 2027". */
export function monthLabel(monthKey: string): string {
  const s = monthFmt.format(new Date(`${monthKey}-01T00:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
}
