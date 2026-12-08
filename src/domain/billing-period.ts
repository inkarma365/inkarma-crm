import type { BillingPeriod, ServiceKind } from "../db/schema.ts";
import { daysBetweenKeys, isDateKey, splitKey } from "./rome-time.ts";

export { BILLING_PERIODS, SERVICE_KINDS } from "../db/schema.ts";
export type { BillingPeriod, ServiceKind };

/** Months in one billing period. */
export const PERIOD_MONTHS: Record<BillingPeriod, number> = {
  mensile: 1,
  bimestrale: 2,
  trimestrale: 3,
  semestrale: 6,
  annuale: 12,
  biennale: 24,
  triennale: 36,
};

export const PERIOD_LABELS: Record<BillingPeriod, string> = {
  mensile: "Mensile",
  bimestrale: "Bimestrale",
  trimestrale: "Trimestrale",
  semestrale: "Semestrale",
  annuale: "Annuale",
  biennale: "Biennale",
  triennale: "Triennale",
};

export const SERVICE_KIND_LABELS: Record<ServiceKind, string> = {
  hosting: "Hosting",
  email: "Caselle email",
  spazio_aggiuntivo: "Spazio aggiuntivo",
  ssl: "Certificato SSL",
  backup: "Backup",
  manutenzione: "Manutenzione",
  seo: "SEO",
  marketing: "Marketing",
  licenza: "Licenza software",
  altro: "Altro",
};

const pad = (n: number) => String(n).padStart(2, "0");
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * `key` moved `months` months forward (or back), day clamped to the month's last day.
 * `anchorDay` (1–31): the day of month the series is anchored to, so that 31 Jan → 28 Feb →
 * 31 Mar does not drift to the 28th; defaults to the day of `key`.
 */
export function addMonthsClamped(key: string, months: number, anchorDay?: number): string {
  if (!isDateKey(key)) throw new Error(`Data non valida: ${key}`);
  const [y, m, d] = splitKey(key);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const day = Math.min(anchorDay ?? d, daysInMonth(ny, nm));
  return `${ny}-${pad(nm)}-${pad(day)}`;
}

/**
 * The renewal date after `current` for a service billed every `period`. `startedAt` (a day key),
 * when known, anchors the day of month (see addMonthsClamped), as long as `current` still belongs
 * to that series: a renewal date set on another day (e.g. an add-on aligned to its main service)
 * keeps its own day.
 */
export function nextRenewalKey(current: string, period: BillingPeriod, startedAt?: string | null): string {
  let anchor = startedAt && isDateKey(startedAt) ? splitKey(startedAt)[2] : undefined;
  if (anchor !== undefined && isDateKey(current)) {
    const [y, m, d] = splitKey(current);
    if (d !== Math.min(anchor, daysInMonth(y, m))) anchor = undefined;
  }
  return addMonthsClamped(current, PERIOD_MONTHS[period], anchor);
}

/** Price per period → price per year (cents, rounded). */
export function annualCents(priceCents: number, period: BillingPeriod): number {
  return Math.round((priceCents * 12) / PERIOD_MONTHS[period]);
}

/**
 * Days before the due date a reminder stage fires. Periods shorter than 3 months renew too often
 * for a month's notice: they use `shortLeadDays` (never more than the configured stage).
 */
export function effectiveLeadDays(stageDays: number, period: BillingPeriod, shortLeadDays: number): number {
  return PERIOD_MONTHS[period] < 3 ? Math.min(stageDays, shortLeadDays) : stageDays;
}

/** Whole days from `todayKey` to `dueKey` (negative = overdue). */
export function daysUntil(todayKey: string, dueKey: string): number {
  return daysBetweenKeys(todayKey, dueKey);
}
