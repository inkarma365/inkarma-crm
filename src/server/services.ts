import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, domainName, renewalLog, renewalReminder, service, type ReminderStatus } from "@/db/schema";
import { anchorDayFor, annualCents, BILLING_PERIODS, nextRenewalKey, SERVICE_KINDS } from "@/domain/billing-period";
import { effectiveExpiryKey } from "@/domain/domain-expiry";
import { displayDomainName } from "@/domain/domain-name";
import { PAYMENT_METHODS, PAYMENT_NOTE_MAX, type PaymentMethod } from "@/domain/payment";
import { isReminderDays } from "@/domain/reminder-days";
import { addDaysKey, isDateKey, romeDateKey } from "@/domain/rome-time";
import { userError } from "@/server/errors";
import { assertPerson } from "@/server/mail/drafts";
import type { MailUser } from "@/server/mail/access";
import { listRenewals, type RenewalItem } from "@/server/renewals";
import { z } from "@/lib/zod-it";
import msg from "@/i18n/messages/server-core";
import servicesExtra from "@/i18n/messages/services-extra";
import storedMessages from "@/i18n/messages/server-stored";
import { tFor } from "@/i18n/translate";
import { vmsg } from "@/i18n/zod";
import type { Locale } from "@/i18n/locales";

export type Service = typeof service.$inferSelect;

const dayKey = z.string().refine(isDateKey, vmsg(msg, "validation.dateInvalid"));
const optDay = z
  .union([z.literal(""), dayKey])
  .nullish()
  .transform((v) => (v ? v : null));
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, vmsg(msg, "validation.max", { max }))
    .nullish()
    .transform((v) => (v ? v : null));
const cents = z.number().int(vmsg(msg, "validation.amountInvalid")).min(0, vmsg(msg, "validation.amountNegative")).max(100_000_000_00, vmsg(msg, "validation.amountTooHigh"));
const optId = z
  .string()
  .max(100)
  .nullish()
  .transform((v) => (v ? v : null));
const optMethod = z
  .union([z.literal(""), z.enum(PAYMENT_METHODS)])
  .nullish()
  .transform((v) => (v ? v : null));
const reminderDays = z
  .custom<number[]>(isReminderDays, vmsg(msg, "services.reminderDays"))
  .nullish()
  .transform((v) => (v ? [...v].sort((a, b) => b - a) : null));

export const serviceInput = z.object({
  kind: z.enum(SERVICE_KINDS),
  description: z.string().trim().min(1, vmsg(msg, "services.descriptionRequired")).max(200, vmsg(msg, "validation.max", { max: 200 })),
  domainId: optId,
  parentServiceId: optId,
  paymentMethod: optMethod,
  reminderDays,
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
  if (!d || d.customerId !== customerId) throw userError(msg, "services.domainOtherCustomer");
}

/**
 * Add-on rules: the main service belongs to the same customer and is not an add-on itself (one
 * level only), so a service with add-ons cannot become one. `id` is null for a new service.
 */
function checkParent(db: Db, customerId: string, id: string | null, parentId: string | null, previous: string | null) {
  if (!parentId) return;
  if (parentId === id) throw userError(msg, "services.addonSelf");
  const p = db.select().from(service).where(eq(service.id, parentId)).get();
  if (!p || p.customerId !== customerId) throw userError(msg, "services.parentOtherCustomer");
  if (p.parentServiceId) throw userError(msg, "services.parentIsAddon");
  if (p.cancelledAt && parentId !== previous) throw userError(msg, "services.parentCancelled");
  if (id && db.select({ id: service.id }).from(service).where(eq(service.parentServiceId, id)).get()) {
    throw userError(msg, "services.hasAddons");
  }
}

/**
 * Anchor of a renewal date chosen by hand. An add-on aligned to its main service takes the main
 * one's anchor, so the two keep expiring together (a parent of the 31st seen on 28 Feb).
 */
function renewalAnchor(db: Db, i: { nextRenewalAt: string; startedAt: string | null; parentServiceId: string | null }): number {
  const parent = i.parentServiceId ? db.select().from(service).where(eq(service.id, i.parentServiceId)).get() : undefined;
  if (parent && parent.nextRenewalAt === i.nextRenewalAt) {
    return parent.renewalAnchorDay ?? anchorDayFor(parent.nextRenewalAt, parent.startedAt);
  }
  return anchorDayFor(i.nextRenewalAt, i.startedAt);
}

/** The service, or a `UserError` "Servizio non trovato". */
export function getService(db: Db, id: string): Service {
  const s = db.select().from(service).where(eq(service.id, id)).get();
  if (!s) throw userError(msg, "notFound.service");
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
  if (!db.select({ id: customer.id }).from(customer).where(eq(customer.id, customerId)).get()) throw userError(msg, "notFound.customer");
  checkDomain(db, customerId, i.domainId);
  checkParent(db, customerId, null, i.parentServiceId, null);
  return db
    .insert(service)
    .values({
      id: crypto.randomUUID(),
      customerId,
      ...i,
      renewalAnchorDay: renewalAnchor(db, i),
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
    checkParent(tx as unknown as Db, prev.customerId, id, i.parentServiceId, prev.parentServiceId);
    // an edit that keeps the date keeps the anchor too (28 Feb of a series of the 31st)
    const anchor = i.nextRenewalAt !== prev.nextRenewalAt ? { renewalAnchorDay: renewalAnchor(tx as unknown as Db, i) } : {};
    return tx
      .update(service)
      .set({ ...i, ...anchor, updatedAt: now, ...(opts.byServiceAccount ? { agentEditedAt: now } : {}) })
      .where(eq(service.id, id))
      .returning()
      .get()!;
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

/**
 * Ended service: out of totals, renewals and reminders, but kept in the history. Its add-ons stay
 * active unless `withChildren` is asked for.
 */
export function cancelService(
  db: Db,
  id: string,
  now: Date = new Date(),
  { withChildren = false, check }: { withChildren?: boolean; check?: ServiceCheck } = {},
): void {
  db.transaction((tx) => {
    const current = getService(tx as unknown as Db, id);
    check?.(current);
    tx.update(service).set({ cancelledAt: now, updatedAt: now }).where(eq(service.id, id)).run();
    if (withChildren) {
      tx.update(service)
        .set({ cancelledAt: now, updatedAt: now })
        .where(and(eq(service.parentServiceId, id), isNull(service.cancelledAt)))
        .run();
    }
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

// ── Renewals and payments ────────────────────────────────────────────────────────────────────

const paymentFields = {
  method: optMethod,
  paidAt: optDay,
  note: optText(PAYMENT_NOTE_MAX),
};

/** What the «Registra rinnovo» dialog sends. `paid`: true / false, null = nothing about the payment. */
export const renewalPaymentInput = z.object({
  ...paymentFields,
  /** null / omitted: the price of the service (or of the domain). */
  amountCents: cents.nullish().transform((v) => v ?? null),
  paid: z.boolean().nullable(),
  /** Due date the operator saw: a page left open does not renew twice. */
  expectedFrom: optDay,
});
export type RenewalPaymentInput = z.input<typeof renewalPaymentInput>;

function paidDay(paidAt: string | null, now: Date): string {
  const today = romeDateKey(now);
  if (paidAt && paidAt > today) throw userError(msg, "services.paidInFuture");
  return paidAt ?? today;
}

type RenewalPayment = z.output<typeof renewalPaymentInput>;

function paymentColumns(p: RenewalPayment | null, byUserId: string | null, now: Date) {
  if (!p || p.paid === null) return p ? { paymentMethod: p.method, paymentNote: p.note } : {};
  return {
    paymentStatus: p.paid ? ("pagato" as const) : ("da_incassare" as const),
    paymentMethod: p.method,
    paymentNote: p.note,
    paidAt: p.paid ? paidDay(p.paidAt, now) : null,
    paidById: p.paid ? byUserId : null,
  };
}

/**
 * Records a renewal: moves the date one period ahead and logs it with its payment; the amount is
 * the price at that moment unless the operator typed another one.
 */
export function markServiceRenewed(
  db: Db,
  id: string,
  byUserId: string | null,
  now: Date = new Date(),
  payment?: RenewalPaymentInput,
  { check, byServiceAccount }: ServiceWriteOptions & { check?: ServiceCheck } = {},
): { from: string; to: string } {
  const p = payment ? renewalPaymentInput.parse(payment) : null;
  return db.transaction((tx) => {
    const s = tx.select().from(service).where(eq(service.id, id)).get();
    if (!s) throw userError(msg, "notFound.service");
    check?.(s);
    if (s.cancelledAt) throw userError(msg, "services.cancelled");
    if (p?.expectedFrom && p.expectedFrom !== s.nextRenewalAt) throw userError(msg, "services.staleRenewal");
    const to = nextRenewalKey(s.nextRenewalAt, s.period, s.startedAt, s.renewalAnchorDay);
    tx.update(service)
      .set({ nextRenewalAt: to, updatedAt: now, ...(byServiceAccount ? { agentEditedAt: now } : {}) })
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
        amountCents: p?.amountCents ?? s.priceCents,
        byUserId,
        at: now,
        ...paymentColumns(p, byUserId, now),
      })
      .run();
    return { from: s.nextRenewalAt, to };
  });
}

/**
 * A managed domain renewed by us: one year after the current expiry becomes the manual expiry
 * (the registry date wins again as soon as it is later), logged with its payment.
 */
export function markDomainRenewed(
  db: Db,
  id: string,
  byUserId: string | null,
  payment: RenewalPaymentInput,
  now: Date = new Date(),
): { from: string; to: string } {
  const p = renewalPaymentInput.parse(payment);
  return db.transaction((tx) => {
    const d = tx.select().from(domainName).where(eq(domainName.id, id)).get();
    if (!d || !d.managedByUs) throw userError(msg, "notFound.domain");
    const customerId = d.customerId;
    if (!customerId) throw userError(msg, "services.domainNoCustomer");
    const from = effectiveExpiryKey(d);
    if (!from) throw userError(msg, "services.domainExpiryUnknown");
    if (p.expectedFrom && p.expectedFrom !== from) throw userError(msg, "services.staleRenewal");
    const to = nextRenewalKey(from, "annuale");
    tx.update(domainName).set({ expiresAtManual: to, updatedAt: now }).where(eq(domainName.id, id)).run();
    tx.insert(renewalLog)
      .values({
        id: crypto.randomUUID(),
        itemKind: "dominio",
        itemId: id,
        customerId,
        fromDate: from,
        toDate: to,
        amountCents: p.amountCents ?? d.renewalPriceCents,
        byUserId,
        at: now,
        ...paymentColumns(p, byUserId, now),
      })
      .run();
    return { from, to };
  });
}

export const markPaidInput = z.object(paymentFields);
export type MarkPaidInput = z.input<typeof markPaidInput>;

/** «Segna pagato» on a renewal still to collect; an empty method or note keeps the recorded one. */
export function markRenewalPaid(db: Db, logId: string, input: MarkPaidInput, byUserId: string, now: Date = new Date()): void {
  const i = markPaidInput.parse(input);
  const changes = db
    .update(renewalLog)
    .set({
      paymentStatus: "pagato",
      paidAt: paidDay(i.paidAt, now),
      paidById: byUserId,
      ...(i.method ? { paymentMethod: i.method } : {}),
      ...(i.note ? { paymentNote: i.note } : {}),
    })
    .where(and(eq(renewalLog.id, logId), eq(renewalLog.paymentStatus, "da_incassare")))
    .run().changes;
  if (!Number(changes)) throw userError(msg, "services.notToCollect");
}

export type UnpaidRenewal = {
  id: string;
  itemKind: "dominio" | "servizio";
  itemId: string;
  customerId: string;
  customerLabel: string;
  label: string;
  fromDate: string | null;
  toDate: string;
  amountCents: number | null;
  paymentMethod: PaymentMethod | null;
  paymentNote: string | null;
  at: Date;
};

/** Every renewal recorded as «da incassare», oldest first. */
export function listUnpaidRenewals(db: Db, locale: Locale = "it"): UnpaidRenewal[] {
  const t = tFor(servicesExtra, locale);
  const logs = db.select().from(renewalLog).where(eq(renewalLog.paymentStatus, "da_incassare")).orderBy(renewalLog.at).all();
  if (!logs.length) return [];
  const customers = new Map(db.select().from(customer).all().map((c) => [c.id, c]));
  const services = new Map(db.select({ id: service.id, description: service.description }).from(service).all().map((s) => [s.id, s.description]));
  const domains = new Map(db.select({ id: domainName.id, name: domainName.name }).from(domainName).all().map((d) => [d.id, d.name]));
  return logs.map((l) => {
    const c = customers.get(l.customerId);
    const domain = domains.get(l.itemId);
    const label =
      l.itemKind === "servizio"
        ? (services.get(l.itemId) ?? t("renewals.deletedService"))
        : domain
          ? tFor(storedMessages, locale)("renewal.domain", { name: displayDomainName(domain) })
          : t("renewals.deletedDomain");
    return {
      id: l.id,
      itemKind: l.itemKind,
      itemId: l.itemId,
      customerId: l.customerId,
      customerLabel: c ? (c.kind === "azienda" && c.companyName ? c.companyName : c.name) : t("renewals.deletedCustomer"),
      label,
      fromDate: l.fromDate,
      toDate: l.toDate,
      amountCents: l.amountCents,
      paymentMethod: l.paymentMethod,
      paymentNote: l.paymentNote,
      at: l.at,
    };
  });
}

/** The services of a customer with at least one renewal still to collect (for serviceState). */
export function unpaidServiceIds(db: Db, customerId: string): Set<string> {
  const rows = db
    .select({ id: renewalLog.itemId })
    .from(renewalLog)
    .where(and(eq(renewalLog.customerId, customerId), eq(renewalLog.itemKind, "servizio"), eq(renewalLog.paymentStatus, "da_incassare")))
    .all();
  return new Set(rows.map((r) => r.id));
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
  /** Latest reminder email that listed this item for this due date (negative leadDays: overdue). */
  reminder: { status: ReminderStatus; at: Date | null; leadDays: number } | null;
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

export function renewalsOverview(db: Db, { days, todayKey, locale }: { days: number; todayKey: string; locale?: Locale }): RenewalsOverview {
  const toKey = addDaysKey(todayKey, days);
  // every overdue item, however old: it stays here until it is renewed, cancelled or edited
  const all = listRenewals(db, { toKey, locale });

  const reminders = db.select().from(renewalReminder).all();
  const reminderFor = (it: RenewalItem): RenewalRow["reminder"] => {
    let best: (typeof reminders)[number] | null = null;
    for (const r of reminders) {
      if (r.customerId !== it.customerId || r.dueDate !== it.dueDate) continue;
      if (!r.items.some((x) => x.kind === it.kind && x.id === it.id)) continue;
      if (!best || r.createdAt > best.createdAt) best = r;
    }
    return best ? { status: best.status, at: best.sentAt, leadDays: best.leadDays } : null;
  };
  const serviceById = new Map(db.select().from(service).all().map((s) => [s.id, s]));
  const renewToFor = (it: RenewalItem) => {
    const s = it.kind === "servizio" ? serviceById.get(it.id) : undefined;
    return s ? nextRenewalKey(s.nextRenewalAt, s.period, s.startedAt, s.renewalAnchorDay) : null;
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
    .where(and(eq(domainName.managedByUs, true), isNotNull(domainName.customerId))) // nobody pays for a domain without customer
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
  const next = (from: string) => nextRenewalKey(from, s.period, s.startedAt, s.renewalAnchorDay);
  for (let key = next(r.dueDate); key <= toKey && n < 1000; key = next(key)) n++;
  return n;
}

/** Today's Rome day (kept here so pages and tests share one definition). */
export const todayKey = (now: Date = new Date()) => romeDateKey(now);
