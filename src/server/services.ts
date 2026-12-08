import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, domainName, renewalLog, renewalReminder, service, type ReminderStatus } from "@/db/schema";
import { annualCents, BILLING_PERIODS, nextRenewalKey, SERVICE_KINDS } from "@/domain/billing-period";
import { effectiveExpiryKey } from "@/domain/domain-expiry";
import { displayDomainName } from "@/domain/domain-name";
import { addDaysKey, isDateKey, romeDateKey } from "@/domain/rome-time";
import { UserError } from "@/server/errors";
import { assertPerson } from "@/server/mail/drafts";
import type { MailUser } from "@/server/mail/access";
import { listRenewals, type RenewalItem } from "@/server/renewals";
import { z } from "@/lib/zod-it";

export type Service = typeof service.$inferSelect;

const dayKey = z.string().refine(isDateKey, "Data non valida");
const optDay = z
  .union([z.literal(""), dayKey])
  .nullish()
  .transform((v) => (v ? v : null));
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Massimo ${max} caratteri`)
    .nullish()
    .transform((v) => (v ? v : null));
const cents = z.number().int("Importo non valido").min(0, "L'importo non può essere negativo").max(100_000_000_00, "Importo troppo alto");

export const serviceInput = z.object({
  kind: z.enum(SERVICE_KINDS),
  description: z.string().trim().min(1, "Scrivi una descrizione").max(200, "Massimo 200 caratteri"),
  domainId: z
    .string()
    .max(100)
    .nullish()
    .transform((v) => (v ? v : null)),
  provider: optText(100),
  priceCents: cents,
  costCents: cents.nullish().transform((v) => v ?? null),
  period: z.enum(BILLING_PERIODS),
  startedAt: optDay,
  nextRenewalAt: dayKey,
  autoRenew: z.boolean().default(true),
  reminderEnabled: z.boolean().default(true),
  notes: optText(2000),
});
export type ServiceInput = z.input<typeof serviceInput>;
export type ParsedServiceInput = z.output<typeof serviceInput>;

/** A linked domain must belong to the same customer (a domain of another customer is never shown here). */
function checkDomain(db: Db, customerId: string, domainId: string | null) {
  if (!domainId) return;
  const d = db.select({ customerId: domainName.customerId }).from(domainName).where(eq(domainName.id, domainId)).get();
  if (!d || d.customerId !== customerId) throw new UserError("Il dominio scelto non appartiene a questo cliente");
}

/** The service, or a `UserError` "Servizio non trovato". */
export function getService(db: Db, id: string): Service {
  const s = db.select().from(service).where(eq(service.id, id)).get();
  if (!s) throw new UserError("Servizio non trovato");
  return s;
}

/**
 * `byServiceAccount`: the write comes from the external API. It sets `agentEditedAt`, which keeps
 * the renewal reminders of the service suspended until a person confirms it (the reminder email is
 * customer-facing and must never carry text an agent wrote without a person looking at it).
 */
export type ServiceWriteOptions = { byServiceAccount?: boolean };

export function createService(
  db: Db,
  customerId: string,
  input: ServiceInput,
  byUserId: string,
  now: Date = new Date(),
  opts: ServiceWriteOptions = {},
): Service {
  const i = serviceInput.parse(input);
  if (!db.select({ id: customer.id }).from(customer).where(eq(customer.id, customerId)).get()) throw new UserError("Cliente non trovato");
  checkDomain(db, customerId, i.domainId);
  return db
    .insert(service)
    .values({
      id: crypto.randomUUID(),
      customerId,
      ...i,
      createdById: byUserId,
      createdAt: now,
      updatedAt: now,
      ...(opts.byServiceAccount ? { agentEditedAt: now } : {}),
    })
    .returning()
    .get();
}

/**
 * `check` (optional) sees the stored service right before the write, in the same transaction: the
 * external API passes its If-Match comparison here, so nothing can change in between.
 */
export type ServiceCheck = (current: Service) => void;

export function updateService(
  db: Db,
  id: string,
  input: ServiceInput,
  now: Date = new Date(),
  check?: ServiceCheck,
  opts: ServiceWriteOptions = {},
): Service {
  const i = serviceInput.parse(input);
  return db.transaction((tx) => {
    const prev = getService(tx as unknown as Db, id);
    check?.(prev);
    checkDomain(tx as unknown as Db, prev.customerId, i.domainId);
    return tx.update(service).set({ ...i, updatedAt: now, ...(opts.byServiceAccount ? { agentEditedAt: now } : {}) }).where(eq(service.id, id)).returning().get()!;
  });
}

/** A person confirms what an agent wrote: the renewal reminders of the service resume. Service accounts are refused. */
export function confirmServiceAgentEdit(db: Db, id: string, user: MailUser): void {
  assertPerson(db, user);
  getService(db, id);
  db.update(service).set({ agentEditedAt: null }).where(eq(service.id, id)).run();
}

export function deleteService(db: Db, id: string): void {
  getService(db, id);
  db.delete(service).where(eq(service.id, id)).run();
}

/** Ended service: out of totals, renewals and reminders, but kept in the history. */
export function cancelService(db: Db, id: string, now: Date = new Date(), check?: ServiceCheck): void {
  db.transaction((tx) => {
    check?.(getService(tx as unknown as Db, id));
    tx.update(service).set({ cancelledAt: now, updatedAt: now }).where(eq(service.id, id)).run();
  });
}

/** `byServiceAccount`: an agent reactivating a service can restart its customer reminders, so they wait for a person's confirm. */
export function reactivateService(db: Db, id: string, now: Date = new Date(), check?: ServiceCheck, opts: ServiceWriteOptions = {}): void {
  db.transaction((tx) => {
    check?.(getService(tx as unknown as Db, id));
    tx.update(service)
      .set({ cancelledAt: null, updatedAt: now, ...(opts.byServiceAccount ? { agentEditedAt: now } : {}) })
      .where(eq(service.id, id))
      .run();
  });
}

/** "Rinnovato": moves the renewal one period ahead and logs it; the amount is the price at that moment. */
export function markServiceRenewed(db: Db, id: string, byUserId: string | null, now: Date = new Date(), check?: ServiceCheck, opts: ServiceWriteOptions = {}): { from: string; to: string } {
  return db.transaction((tx) => {
    const s = tx.select().from(service).where(eq(service.id, id)).get();
    if (!s) throw new UserError("Servizio non trovato");
    check?.(s);
    if (s.cancelledAt) throw new UserError("Il servizio è cessato: riattivalo prima di rinnovarlo");
    const to = nextRenewalKey(s.nextRenewalAt, s.period, s.startedAt);
    tx.update(service)
      .set({ nextRenewalAt: to, updatedAt: now, ...(opts.byServiceAccount ? { agentEditedAt: now } : {}) })
      .where(eq(service.id, id))
      .run();
    tx.insert(renewalLog)
      .values({
        id: crypto.randomUUID(),
        itemKind: "servizio",
        itemId: id,
        customerId: s.customerId,
        fromDate: s.nextRenewalAt,
        toDate: to,
        amountCents: s.priceCents,
        byUserId,
        at: now,
      })
      .run();
    return { from: s.nextRenewalAt, to };
  });
}

export type CustomerDomainRow = {
  id: string;
  name: string;
  renewalPriceCents: number | null;
  /** Effective expiry day, null when unknown. */
  dueDate: string | null;
  /** An agent wrote it and no person confirmed it yet: reminders are suspended. */
  agentEdited: boolean;
};

export type CustomerServicesSummary = {
  services: Service[];
  domains: CustomerDomainRow[];
  /** Active services (annualized) + yearly price of the managed domains. */
  annualTotalCents: number;
  /** Yearly cost of the active services with a known cost; null when no cost is known. */
  annualCostCents: number | null;
  /** Yearly price minus yearly cost, on the services whose cost is known; null when no cost is known. */
  marginCents: number | null;
  /** Earliest upcoming-or-overdue renewal among active services and managed domains. */
  nextRenewalKey: string | null;
};

export function customerServicesSummary(db: Db, customerId: string): CustomerServicesSummary {
  const services = db
    .select()
    .from(service)
    .where(eq(service.customerId, customerId))
    .all()
    .sort((a, b) => (a.nextRenewalAt < b.nextRenewalAt ? -1 : a.nextRenewalAt > b.nextRenewalAt ? 1 : a.description.localeCompare(b.description, "it")));
  const domains = db
    .select()
    .from(domainName)
    .where(and(eq(domainName.customerId, customerId), eq(domainName.managedByUs, true)))
    .all()
    .map((d) => ({ id: d.id, name: displayDomainName(d.name), renewalPriceCents: d.renewalPriceCents, dueDate: effectiveExpiryKey(d), agentEdited: d.agentEditedAt !== null }))
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.name.localeCompare(b.name));

  const active = services.filter((s) => !s.cancelledAt);
  const annualTotalCents =
    active.reduce((n, s) => n + annualCents(s.priceCents, s.period), 0) + domains.reduce((n, d) => n + (d.renewalPriceCents ?? 0), 0);
  const withCost = active.filter((s) => s.costCents !== null);
  const annualCostCents = withCost.length ? withCost.reduce((n, s) => n + annualCents(s.costCents!, s.period), 0) : null;
  const marginCents = annualCostCents === null ? null : withCost.reduce((n, s) => n + annualCents(s.priceCents, s.period), 0) - annualCostCents;
  const dates = [...active.map((s) => s.nextRenewalAt), ...domains.map((d) => d.dueDate).filter((k): k is string => !!k)].sort();
  return { services, domains, annualTotalCents, annualCostCents, marginCents, nextRenewalKey: dates[0] ?? null };
}

export type RenewalRow = RenewalItem & {
  /** Latest reminder email that listed this item for this due date. */
  reminder: { status: ReminderStatus; at: Date | null } | null;
  /** Services only: the renewal date "Rinnovato" would move to (anchored on the start day). */
  renewTo: string | null;
};

export type RenewalMonthGroup = { monthKey: string; items: RenewalRow[]; totalCents: number };

export type RenewalsOverview = {
  overdue: RenewalRow[];
  months: RenewalMonthGroup[];
  kpi: {
    /** Yearly recurring revenue of every customer (active services + managed domains with a price). */
    annualRecurringCents: number;
    /**
     * Amount falling due from today to today + days (overdue not included). A service that renews
     * more than once in the period counts every renewal (a monthly one three times in 90 days).
     */
    dueInPeriodCents: number;
    /** Items (overdue or upcoming) whose customer has no email. */
    withoutEmailCount: number;
  };
};

export function renewalsOverview(db: Db, { days, todayKey }: { days: number; todayKey: string }): RenewalsOverview {
  const toKey = addDaysKey(todayKey, days);
  // every overdue item, however old: it stays here until it is renewed, cancelled or edited
  const all = listRenewals(db, { toKey });

  const reminders = db.select().from(renewalReminder).all();
  const reminderFor = (it: RenewalItem): RenewalRow["reminder"] => {
    let best: (typeof reminders)[number] | null = null;
    for (const r of reminders) {
      if (r.customerId !== it.customerId || r.dueDate !== it.dueDate) continue;
      if (!r.items.some((x) => x.kind === it.kind && x.id === it.id)) continue;
      if (!best || r.createdAt > best.createdAt) best = r;
    }
    return best ? { status: best.status, at: best.sentAt } : null;
  };
  const serviceById = new Map(db.select().from(service).all().map((s) => [s.id, s]));
  const renewToFor = (it: RenewalItem) => {
    const s = it.kind === "servizio" ? serviceById.get(it.id) : undefined;
    return s ? nextRenewalKey(s.nextRenewalAt, s.period, s.startedAt) : null;
  };
  const rows: RenewalRow[] = all.map((it) => ({ ...it, reminder: reminderFor(it), renewTo: renewToFor(it) }));

  const overdue = rows.filter((r) => r.dueDate < todayKey);
  const upcoming = rows.filter((r) => r.dueDate >= todayKey);
  const months: RenewalMonthGroup[] = [];
  for (const r of upcoming) {
    const monthKey = r.dueDate.slice(0, 7);
    let g = months.find((m) => m.monthKey === monthKey);
    if (!g) months.push((g = { monthKey, items: [], totalCents: 0 }));
    g.items.push(r);
    g.totalCents += r.amountCents ?? 0;
  }

  const activeServices = db.select().from(service).where(isNull(service.cancelledAt)).all();
  const domainPrices = db
    .select({ p: domainName.renewalPriceCents })
    .from(domainName)
    .where(eq(domainName.managedByUs, true))
    .all();
  const annualRecurringCents =
    activeServices.reduce((n, s) => n + annualCents(s.priceCents, s.period), 0) + domainPrices.reduce((n, d) => n + (d.p ?? 0), 0);

  return {
    overdue,
    months,
    kpi: {
      annualRecurringCents,
      dueInPeriodCents: upcoming.reduce((n, r) => n + (r.amountCents ?? 0) * occurrencesUntil(r, serviceById.get(r.id), toKey), 0),
      withoutEmailCount: rows.filter((r) => !r.customerEmail).length,
    },
  };
}

/** How many times an upcoming item falls due up to `toKey` (domains: once; services: each renewal). */
function occurrencesUntil(r: RenewalRow, s: typeof service.$inferSelect | undefined, toKey: string): number {
  if (r.kind !== "servizio" || !s) return 1;
  let n = 1;
  for (let key = nextRenewalKey(r.dueDate, s.period, s.startedAt); key <= toKey && n < 1000; key = nextRenewalKey(key, s.period, s.startedAt)) n++;
  return n;
}

/** Today's Rome day (kept here so pages and tests share one definition). */
export const todayKey = (now: Date = new Date()) => romeDateKey(now);
