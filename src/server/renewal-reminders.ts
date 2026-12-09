import { randomUUID } from "node:crypto";
import { and, eq, gte, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { renewalReminder } from "@/db/schema";
import { daysUntil } from "@/domain/billing-period";
import type { RenewalSettings, Settings } from "@/domain/defaults";
import { paymentInstructionsText, type PaymentMethod } from "@/domain/payment";
import { REMINDER_DAYS_LIMITS } from "@/domain/reminder-days";
import { addDaysKey, romeDateKey, romeParts } from "@/domain/rome-time";
import { serviceLeadDays } from "@/domain/service-state";
import { formatEuro } from "@/lib/format";
import type { Deps } from "@/server/deps";
import { brandWithLogo } from "@/server/email/brand";
import { renewalEmail } from "@/server/email/content";
import { recipientRefused } from "@/server/email-log";
import { sendCustomerEmail } from "@/server/email/send";
import { userError } from "@/server/errors";
import fileMessages from "@/i18n/messages/server-files";
import { SMTP_MISSING } from "@/server/mailer";
import { listRenewals, type RenewalItem } from "@/server/renewals";
import { getSettings } from "@/server/settings";

export type ReminderRunResult = { sent: number; failed: number; noEmail: number };
export type ReminderRow = typeof renewalReminder.$inferSelect;
type ReminderGroupKey = Pick<ReminderRow, "customerId" | "dueDate" | "leadDays">;
type ExistingReminder = ReminderGroupKey & Pick<ReminderRow, "status" | "attempts" | "items">;
type ReminderGroup = ReminderGroupKey & { items: RenewalItem[] };

const MAX_ATTEMPTS = 3;
const HOUR_MS = 60 * 60 * 1000;
const INTERRUPTED = "Invio interrotto: verifica se l'email è partita prima di reinviarla";
const SEND_FAILED = "Invio del promemoria non riuscito";
const REFUSED = "Il server ha rifiutato l'indirizzo del cliente";

const groupKey = ({ customerId, dueDate, leadDays }: ReminderGroupKey) =>
  JSON.stringify([customerId, dueDate, leadDays]);

const itemKey = ({ kind, id }: Pick<RenewalItem, "kind" | "id">) => `${kind}:${id}`;

/** The line of an item in the email and in the reminder history: add-ons name their main service. */
const emailLabel = ({ label, parentDescription }: Pick<RenewalItem, "label" | "parentDescription">) =>
  parentDescription ? `${label} (aggiuntivo di: ${parentDescription})` : label;

const snapshotItems = (items: RenewalItem[]): ReminderRow["items"] =>
  items.map((item) => ({ kind: item.kind, id: item.id, label: emailLabel(item), amountCents: item.amountCents }));

/** After the last sollecito stage plus this many days, an expired service gets nothing more. */
const OVERDUE_GRACE_DAYS = 30;

/** How many days past its due date a service can still receive a sollecito (0 when turned off). */
export function overdueWindowDays(settings: Pick<RenewalSettings, "overdueEnabled" | "overdueDays">): number {
  return settings.overdueEnabled && settings.overdueDays.length ? Math.max(...settings.overdueDays) + OVERDUE_GRACE_DAYS : 0;
}

/**
 * A reminder is sent only when it is on and nothing an agent wrote is waiting for a person's confirmation:
 * neither the item itself nor the customer's email or phone (the reminder goes to `customer.email`, read at send time).
 */
const reminderActive = (item: Pick<RenewalItem, "reminderEnabled" | "agentEdited" | "contactChanged">) =>
  item.reminderEnabled && !item.agentEdited && !item.contactChanged;

/**
 * The stage an item is in today, or null when nothing is due for it yet / any more. Positive or 0:
 * days of notice before the due date. Negative (services only): sollecito, days after it.
 */
export function currentStage(item: RenewalItem, settings: RenewalSettings, todayKey: string): number | null {
  const days = daysUntil(todayKey, item.dueDate);
  if (!reminderActive(item)) return null;
  if (days < 0) {
    if (item.kind !== "servizio" || -days > overdueWindowDays(settings)) return null;
    // only expiries from the day the solleciti were switched on
    if (!settings.overdueFrom || item.dueDate < settings.overdueFrom) return null;
    const passed = settings.overdueDays.filter((stage) => stage <= -days);
    return passed.length ? -Math.max(...passed) : null;
  }
  const stages = item.kind === "dominio" ? settings.leadDays : serviceLeadDays(item, settings);
  const leadDays = Math.min(...stages.filter((stage) => stage >= days));
  return Number.isFinite(leadDays) ? leadDays : null;
}

/** Select each item's current stage and skip items already handled at that stage. */
export function planReminders(
  items: readonly RenewalItem[],
  existingRows: readonly ExistingReminder[],
  settings: RenewalSettings,
  todayKey: string,
): ReminderGroup[] {
  if (!settings.enabled) return [];

  const handled = new Map<string, Set<string>>();
  for (const row of existingRows) {
    if (row.status === "errore" && row.attempts < MAX_ATTEMPTS) continue;
    const key = groupKey(row);
    const ids = handled.get(key) ?? new Set<string>();
    for (const item of row.items) ids.add(itemKey(item));
    handled.set(key, ids);
  }

  const groups = new Map<string, ReminderGroup>();
  for (const item of items) {
    const leadDays = currentStage(item, settings, todayKey);
    if (leadDays === null) continue;

    const { customerId, dueDate } = item;
    const key = groupKey({ customerId, dueDate, leadDays });
    if (handled.get(key)?.has(itemKey(item))) continue;

    const group = groups.get(key) ?? { customerId, dueDate, leadDays, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }

  return [...groups.values()];
}

/** Find the first day the worker can send a new reminder. */
export function nextPlannedReminder(
  items: RenewalItem[],
  rows: ReminderRow[],
  settings: RenewalSettings,
  now: Date,
): { date: string; items: RenewalItem[] } | null {
  if (!settings.enabled || !items.some(reminderActive)) return null;

  const today = romeDateKey(now);
  const retryByDay = new Map<string, RenewalItem[]>();
  for (const row of rows) {
    if (row.status !== "errore" || row.attempts >= MAX_ATTEMPTS) continue;

    const retryAt = (row.sentAt ?? row.createdAt).getTime() + HOUR_MS;
    const date = romeDateKey(new Date(Math.max(now.getTime(), retryAt)));
    if (row.leadDays >= 0 && date > row.dueDate) continue;
    const active = matchingItems(items, row).filter(reminderActive);
    if (active.length) retryByDay.set(date, [...(retryByDay.get(date) ?? []), ...active]);
  }

  // A tick can still run later today, including when today's send hour has yet to start.
  for (let offset = 0; offset <= 120; offset++) {
    const date = addDaysKey(today, offset);
    const groups = planReminders(items, rows, settings, date);
    const pending = groups.flatMap((group) => unclaimedItems(group, rows));
    const scheduled = new Map([...pending, ...(retryByDay.get(date) ?? [])].map((item) => [itemKey(item), item]));
    if (scheduled.size) return { date, items: [...scheduled.values()] };
  }
  return null;
}

type TemplateItem = Pick<RenewalItem, "label" | "amountCents">;

export function reminderTemplateVars(
  items: readonly TemplateItem[],
  context: {
    customerLabel: string;
    company: string;
    todayKey: string;
    dueDate: string;
    /** Sollecito: {{giorni}} counts the days since the due date. */
    overdue?: boolean;
    /** Text of {{pagamento}} (see paymentInstructionsText). */
    payment?: string;
  },
): Record<string, string> {
  const amounts = items.flatMap((item) => item.amountCents === null ? [] : [item.amountCents]);
  const days = daysUntil(context.todayKey, context.dueDate);
  return {
    cliente: context.customerLabel,
    azienda: context.company,
    scadenza: context.dueDate.split("-").reverse().join("/"),
    giorni: String(Math.max(0, context.overdue ? -days : days)),
    elenco: items.map(({ label, amountCents }) => `• ${label}${amountCents === null ? "" : `: ${formatEuro(amountCents)}`}`).join("\n"),
    totale: amounts.length ? formatEuro(amounts.reduce((sum, amount) => sum + amount, 0)) : "da definire",
    pagamento: context.payment ?? "",
  };
}

/** Sample data of the previews and test sends; `overdue` for the sollecito. */
export function exampleReminderVars(company: string, { overdue = false, instructions = {} as Partial<Record<PaymentMethod, string>> } = {}) {
  return reminderTemplateVars(
    [
      { label: "Dominio esempio.it", amountCents: 2_500 },
      { label: "Hosting — Piano Pro (esempio.it)", amountCents: 12_000 },
    ].slice(overdue ? 1 : 0),
    {
      customerLabel: "Rossi S.r.l.",
      company,
      todayKey: overdue ? "2027-01-04" : "2026-12-02",
      dueDate: "2027-01-01",
      overdue,
      payment: paymentInstructionsText(["bonifico"], instructions),
    },
  );
}

function sameGroup({ customerId, dueDate, leadDays }: ReminderGroupKey) {
  return and(
    eq(renewalReminder.customerId, customerId),
    eq(renewalReminder.dueDate, dueDate),
    eq(renewalReminder.leadDays, leadDays),
  );
}

function unclaimedItems(group: ReminderGroup, rows: readonly ReminderRow[]): RenewalItem[] {
  // Retryable rows own their items too; their next attempt must update the original row.
  const key = groupKey(group);
  const claimed = new Set(rows.filter((row) => groupKey(row) === key).flatMap((row) => row.items.map(itemKey)));
  return group.items.filter((item) => !claimed.has(itemKey(item)));
}

function claimNew(db: Db, candidate: ReminderGroup, settings: RenewalSettings, now: Date) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const { customerId, dueDate, leadDays } = candidate;
    const rows = t.select().from(renewalReminder).where(sameGroup(candidate)).all();
    const current = listRenewals(t, { customerId, fromKey: dueDate, toKey: dueDate });
    const group = planReminders(current, rows, settings, romeDateKey(now)).find((g) => g.leadDays === leadDays);
    if (!group) return null;

    // Check item overlap under the write lock even when a concurrent claim has a different itemsKey.
    const items = unclaimedItems(group, rows);
    if (!items.length) return null;
    const to = items[0].customerEmail?.trim() || null;
    const row = t.insert(renewalReminder).values({
      id: randomUUID(),
      customerId,
      dueDate,
      leadDays,
      items: snapshotItems(items),
      itemsKey: items.map(itemKey).sort().join(","),
      to,
      status: to ? "in_invio" : "non_inviata_no_email",
      createdAt: now,
      sentAt: to ? now : null,
      attempts: to ? 1 : 0,
    }).onConflictDoNothing().returning().get();

    return row ? { row, customerLabel: items[0].customerLabel, methods: items.map((i) => i.paymentMethod) } : null;
  }, { behavior: "immediate" });
}

// While pending or failed, sentAt holds the attempt timestamp. Older rows fall back to createdAt.
const lastAttempt = sql<number>`coalesce(${renewalReminder.sentAt}, ${renewalReminder.createdAt})`;

function matchingItems(items: readonly RenewalItem[], row: ReminderRow) {
  const keys = new Set(row.items.map(itemKey));
  return items.filter((item) => item.customerId === row.customerId && item.dueDate === row.dueDate && keys.has(itemKey(item)));
}

const SUPERSEDED = "Non reinviato: è già partito, o partirà, il promemoria della scadenza successiva";

function claimRetry(db: Db, id: string, now: Date, manual: boolean, settings: RenewalSettings) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const cutoff = now.getTime() - HOUR_MS;
    const allowed = manual
      ? sql`${renewalReminder.status} in ('errore', 'non_inviata_no_email')`
      : and(eq(renewalReminder.status, "errore"), lt(renewalReminder.attempts, MAX_ATTEMPTS), lte(lastAttempt, cutoff));
    const where = and(eq(renewalReminder.id, id), allowed);
    const row = t.select().from(renewalReminder).where(where).get();
    if (!row) {
      if (manual) throw userError(fileMessages, "reminderRetry");
      return null;
    }

    const { customerId, dueDate } = row;
    // an advance notice is pointless after the due date; a sollecito is checked by its stage below
    if (!manual && row.leadDays >= 0 && dueDate < romeDateKey(now)) return null;

    const current = listRenewals(t, { customerId, fromKey: dueDate, toKey: dueDate });
    const today = romeDateKey(now);
    const enabled = matchingItems(current, row).filter((item) => manual || reminderActive(item));
    // An automatic retry only carries the items still at its stage: those that moved on to a
    // nearer stage get that stage's own reminder, never a second email in the same run.
    const items = manual ? enabled : enabled.filter((item) => currentStage(item, settings, today) === row.leadDays);
    if (!items.length) {
      if (manual) throw userError(fileMessages, "reminderItems");
      if (enabled.length) {
        t.update(renewalReminder).set({ attempts: MAX_ATTEMPTS, error: SUPERSEDED })
          .where(and(where, eq(renewalReminder.attempts, row.attempts))).run();
      }
      return null;
    }

    const to = items[0].customerEmail?.trim() || null;
    if (manual && !to) throw userError(fileMessages, "reminderEmail");
    const claimed = t.update(renewalReminder).set({
      to,
      items: snapshotItems(items),
      status: to ? "in_invio" : "non_inviata_no_email",
      attempts: row.attempts + (to ? 1 : 0),
      sentAt: to ? now : null,
      error: null,
    }).where(and(where, eq(renewalReminder.attempts, row.attempts))).returning().get();

    return claimed ? { row: claimed, customerLabel: items[0].customerLabel, methods: items.map((i) => i.paymentMethod) } : null;
  }, { behavior: "immediate" });
}

async function deliver(
  db: Db,
  deps: Deps,
  { renewals, company, payments }: Settings,
  { row, customerLabel, methods }: { row: ReminderRow; customerLabel: string; methods: (PaymentMethod | null)[] },
  byUserId: string | null = null,
): Promise<{ outcome: keyof ReminderRunResult; error?: string }> {
  if (!row.to) return { outcome: "noEmail" };

  const overdue = row.leadDays < 0;
  const vars = reminderTemplateVars(row.items, {
    customerLabel, company: company.name, todayKey: romeDateKey(deps.now()), dueDate: row.dueDate, overdue,
    payment: paymentInstructionsText(methods, payments.instructions),
  });
  const copy = company.email.trim();
  const bcc = renewals.bccCompany && copy && copy.toLowerCase() !== row.to.toLowerCase() ? copy : undefined;
  let error: string | null = null;
  try {
    const result = await sendCustomerEmail(deps, {
      to: row.to,
      ...renewalEmail(
        overdue ? { subject: renewals.overdueSubject, body: renewals.overdueBody } : renewals,
        vars,
        { overdue },
      ),
      brand: brandWithLogo(db, { company }),
      ...(bcc ? { bcc } : {}),
      meta: {
        kind: overdue ? "sollecito" : "rinnovo",
        customerId: row.customerId,
        serviceId: row.items.length === 1 && row.items[0].kind === "servizio" ? row.items[0].id : null,
        ref: `renewal_reminder:${row.id}`,
        byUserId,
      },
    });
    // the hidden copy can be accepted while the customer is not
    if (recipientRefused(row.to, result)) error = REFUSED;
  } catch (e) {
    console.error(`[renewal-reminders] ${row.id}`, e);
    error = e instanceof Error && e.message === SMTP_MISSING ? SMTP_MISSING : SEND_FAILED;
  }
  // An expired claim may have been cleared by another process during the send.
  db.update(renewalReminder).set({ status: error ? "errore" : "inviata", error, sentAt: deps.now() })
    .where(and(
      eq(renewalReminder.id, row.id),
      eq(renewalReminder.status, "in_invio"),
      eq(renewalReminder.attempts, row.attempts),
      row.sentAt ? eq(renewalReminder.sentAt, row.sentAt) : undefined,
    )).run();
  return error ? { outcome: "failed", error } : { outcome: "sent" };
}

/** Worker step: sends today's due renewal reminders (idempotent; no-op before sendHour Rome time). */
export async function runRenewalReminders(db: Db, deps: Deps): Promise<ReminderRunResult> {
  const settings = getSettings(db);
  const { renewals } = settings;
  const now = deps.now();
  const result = { sent: 0, failed: 0, noEmail: 0 };
  if (!renewals.enabled || romeParts(now).hour < renewals.sendHour) return result;

  const cutoff = now.getTime() - HOUR_MS;
  const today = romeDateKey(now);
  // services past their due date still get solleciti; a service's own notice can be a year long
  const overdueFrom = addDaysKey(today, -overdueWindowDays(renewals));
  const toKey = addDaysKey(today, Math.max(...renewals.leadDays, REMINDER_DAYS_LIMITS.max));
  result.failed += Number(db.update(renewalReminder)
    .set({ status: "errore", attempts: MAX_ATTEMPTS, error: INTERRUPTED })
    .where(and(eq(renewalReminder.status, "in_invio"), lt(lastAttempt, cutoff))).run().changes);

  const retries = db.select({ id: renewalReminder.id }).from(renewalReminder).where(and(
    eq(renewalReminder.status, "errore"),
    lt(renewalReminder.attempts, MAX_ATTEMPTS),
    lte(lastAttempt, cutoff),
    or(gte(renewalReminder.dueDate, today), and(lt(renewalReminder.leadDays, 0), gte(renewalReminder.dueDate, overdueFrom))),
  )).all();
  for (const { id } of retries) {
    const claim = claimRetry(db, id, deps.now(), false, renewals);
    if (claim) result[(await deliver(db, deps, settings, claim)).outcome]++;
  }

  const rows = db.select().from(renewalReminder)
    .where(and(gte(renewalReminder.dueDate, overdueFrom), lte(renewalReminder.dueDate, toKey))).all();
  const groups = planReminders(listRenewals(db, { fromKey: overdueFrom, toKey }), rows, renewals, today);
  for (const group of groups) {
    if (!unclaimedItems(group, rows).length) continue;
    const claim = claimNew(db, group, renewals, deps.now());
    if (claim) result[(await deliver(db, deps, settings, claim)).outcome]++;
  }
  return result;
}

export async function resendReminder(db: Db, reminderId: string, deps: Deps, byUserId: string): Promise<void> {
  const settings = getSettings(db);
  const claim = claimRetry(db, reminderId, deps.now(), true, settings.renewals);
  if (!claim) throw userError(fileMessages, "reminderRetry");

  const result = await deliver(db, deps, settings, claim, byUserId);
  console.info("[renewal-reminders] manual resend", { byUserId, reminderId, outcome: result.outcome });
  if (result.error) throw userError(fileMessages, result.error === SMTP_MISSING ? "smtpMissing" : "reminderFailed");
}
