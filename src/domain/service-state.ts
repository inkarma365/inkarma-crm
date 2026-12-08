import { daysUntil, effectiveLeadDays, type BillingPeriod } from "./billing-period.ts";
import type { RenewalSettings } from "./defaults.ts";
import type { PaymentStatus } from "./payment.ts";

/** What a service of a customer needs now, derived from its dates and its last renewal. */
export type ServiceState = "attivo" | "in_scadenza" | "scaduto" | "da_incassare" | "cessato";

export const SERVICE_STATE_LABELS: Record<ServiceState, string> = {
  attivo: "Attivo",
  in_scadenza: "In scadenza",
  scaduto: "Scaduto · da pagare",
  da_incassare: "Da incassare",
  cessato: "Cessato",
};

/** Notice days of a service: its own list as is, else the global stages (shorter for short periods). */
export function serviceLeadDays(
  s: { period: BillingPeriod; reminderDays: number[] | null },
  settings: Pick<RenewalSettings, "leadDays" | "shortPeriodLeadDays">,
): number[] {
  return s.reminderDays?.length
    ? s.reminderDays
    : settings.leadDays.map((stage) => effectiveLeadDays(stage, s.period, settings.shortPeriodLeadDays));
}

export function serviceState(
  s: { cancelledAt: Date | null; nextRenewalAt: string; period: BillingPeriod; reminderDays: number[] | null },
  lastLog: { paymentStatus: PaymentStatus | null } | null | undefined,
  settings: Pick<RenewalSettings, "leadDays" | "shortPeriodLeadDays">,
  todayKey: string,
): ServiceState {
  if (s.cancelledAt) return "cessato";
  const days = daysUntil(todayKey, s.nextRenewalAt);
  if (days < 0) return "scaduto";
  if (lastLog?.paymentStatus === "da_incassare") return "da_incassare";
  return days <= Math.max(...serviceLeadDays(s, settings)) ? "in_scadenza" : "attivo";
}
