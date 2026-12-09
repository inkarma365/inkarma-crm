/**
 * Core of the «Assistenza» module (docs/assistenza/DESIGN.md): access, ticket creation and
 * activation, customer messages, status/priority/category/assignment changes, events, push
 * notifications. SERVER ONLY. No email is sent here (B and C do it) and nothing here talks to the AI.
 *
 * Conventions
 * - Functions taking `db` open their own transaction (`db.transaction` nests as a savepoint, so a
 *   caller may wrap several calls in one transaction); they throw `UserError` with an Italian message.
 * - Push notifications are NEVER sent inside a transaction: the caller commits, then calls
 *   `notifyTicket` for each of `activationNotices(ticket)` (and for the `messaggio`/`assegnato`
 *   notices it decides itself). `notifyTicket` never throws.
 * - Every `now` is injectable through `opts.now`.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, domainName, mailAccount, ticket, ticketEvent, ticketMessage, user as userTable } from "@/db/schema";
import { isSimilarSubject, DUPLICATE_DAYS } from "@/domain/tickets/match";
import { resolutionDueAfterPriorityChange, slaDueDates } from "@/domain/tickets/sla";
import {
  canTransition,
  isActive,
  nextStatusOnCustomerMessage,
  transitionPatch,
} from "@/domain/tickets/status";
import { parseTicketCode, ticketCode, ticketDeskPath } from "@/domain/tickets/code";
import {
  ACTIVE_STATUSES,
  type TicketCategory,
  type TicketChannel,
  type TicketEventActor,
  type TicketEventData,
  type TicketEventType,
  type TicketPriority,
  type TicketSettings,
  type TicketStatus,
  type TicketUpload,
} from "@/domain/tickets/types";
import { isLocale, type Locale } from "@/i18n/locales";
import ticketErrors from "@/i18n/messages/mailsrv-tickets";
import errors from "@/i18n/messages/ticketsrv-errors";
import push from "@/i18n/messages/ticketsrv-push";
import { tFor, type TextKey } from "@/i18n/translate";
import { userError } from "@/server/errors";
import { type MailAccountPublic } from "@/server/mail/accounts";
import { canAccessAccount, mailNotifyUserIds, type MailUser } from "@/server/mail/access";
import { getCustomerContext } from "@/server/mail/customer-context";
import { pushToUser } from "@/server/notify";
import { sendPush as realSendPush, type SendPush } from "@/server/push";
import { nextSequence } from "@/server/sequences";
import { getSettings } from "@/server/settings";

export type TicketRow = typeof ticket.$inferSelect;
export type TicketMessageRow = typeof ticketMessage.$inferSelect;
export type TicketEventRow = typeof ticketEvent.$inferSelect;

/** Who does it: written in the event log and decides the rules (locks, notices, allowed transitions). */
export type TicketActor = { kind: TicketEventActor; userId?: string | null };
export type CoreOpts = { now?: Date };

export const TICKET_NOT_FOUND: string = errors.it.notFound;
const NUMBER_OFFSET = 999;

const run = <T>(db: Db, fn: (d: Db) => T): T => db.transaction((t) => fn(t as unknown as Db) as never) as T;

// ── Access ───────────────────────────────────────────────────────────────────────────────────

/**
 * Settings, the support mailbox (without secrets) and whether the module works: `ready` = enabled,
 * the mailbox exists and is enabled. Public pages and workers use `ready`.
 */
export function ticketConfig(db: Db): { settings: TicketSettings; account: MailAccountPublic | null; ready: boolean } {
  const settings = getSettings(db).tickets;
  let account: MailAccountPublic | null = null;
  if (settings.accountId) {
    const row = db.select().from(mailAccount).where(eq(mailAccount.id, settings.accountId)).get();
    if (row) {
      const { passwordEnc: _p, syncLeaseUntil: _u, syncLeaseOwner: _o, ...pub } = row;
      account = pub;
    }
  }
  return { settings, account, ready: settings.enabled && !!account && account.enabled };
}

/** Administrators always; operators when they may access the support mailbox. */
export function canUseTickets(db: Db, user: MailUser): boolean {
  if (user.role === "admin") return true;
  const id = getSettings(db).tickets.accountId;
  return !!id && canAccessAccount(db, user, id);
}

/** Throws `UserError("Non hai accesso all'assistenza")`. Every staff entry point calls it first. */
export function assertTicketStaff(db: Db, user: MailUser): void {
  if (!canUseTickets(db, user)) throw userError(errors, "noAccess");
}

/** The language of a member of staff; Italian when unknown (the system user, a missing row). */
export function viewerLocale(db: Db, userId: string): Locale {
  const locale = db.select({ locale: userTable.locale }).from(userTable).where(eq(userTable.id, userId)).get()?.locale;
  return isLocale(locale) ? locale : "it";
}

/** Users to notify about tickets: `mailNotifyUserIds` of the support mailbox (empty when none is set). */
export function ticketStaffIds(db: Db): string[] {
  const id = getSettings(db).tickets.accountId;
  return id ? mailNotifyUserIds(db, id) : [];
}

// ── Lookup ───────────────────────────────────────────────────────────────────────────────────

/** A ticket by id or by code (`T-1000`); follows nothing (a merged ticket is returned as it is). */
export function findTicket(db: Db, idOrCode: string): TicketRow | null {
  const n = parseTicketCode(idOrCode);
  const where = n === null ? eq(ticket.id, idOrCode) : eq(ticket.number, n);
  return db.select().from(ticket).where(where).get() ?? null;
}

/** Follows `mergedIntoId` (at most 10 hops); returns the last ticket reached. */
export function resolveMerged(db: Db, t: TicketRow): TicketRow {
  let cur = t;
  for (let i = 0; i < 10 && cur.mergedIntoId; i++) {
    const next = db.select().from(ticket).where(eq(ticket.id, cur.mergedIntoId)).get();
    if (!next) break;
    cur = next;
  }
  return cur;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** 32 random bytes as 43 base64url characters: the key to the public portal. */
export function newPublicToken(): string {
  return randomBytes(32).toString("base64url");
}

export function isTicketToken(s: string): boolean {
  return TOKEN_RE.test(s);
}

function load(db: Db, id: string): TicketRow {
  const t = db.select().from(ticket).where(eq(ticket.id, id)).get();
  if (!t) throw userError(errors, "notFound");
  return t;
}

// ── Events ───────────────────────────────────────────────────────────────────────────────────

/** Appends a `ticket_event`. */
export function recordEvent(
  db: Db,
  ticketId: string,
  type: TicketEventType,
  actor: TicketActor,
  data: TicketEventData = {},
  opts: CoreOpts = {},
): void {
  db.insert(ticketEvent)
    .values({
      id: randomUUID(),
      ticketId,
      type,
      data,
      actor: actor.kind,
      userId: actor.kind === "staff" ? (actor.userId ?? null) : null,
      createdAt: opts.now ?? new Date(),
    })
    .run();
}

// ── Activation ───────────────────────────────────────────────────────────────────────────────

/** Customer recognised by the web «sito o dominio» field: the domain or one of its parents is a `domain_name`. */
function customerByDomain(db: Db, domain: string): string | null {
  const labels = domain.split(".");
  for (let i = 0; i + 1 < labels.length; i++) {
    const row = db
      .select({ customerId: domainName.customerId })
      .from(domainName)
      .innerJoin(customer, eq(customer.id, domainName.customerId))
      .where(sql`lower(${domainName.name}) = ${labels.slice(i).join(".")}`)
      .get();
    if (row) return row.customerId;
  }
  return null;
}

/** Whether `userId` is an active user who may work on the support mailbox. */
function canWorkOn(db: Db, userId: string, accountId: string): boolean {
  const u = db.select({ id: userTable.id, role: userTable.role, banned: userTable.banned }).from(userTable).where(eq(userTable.id, userId)).get();
  if (!u || u.banned) return false;
  return canAccessAccount(db, { id: u.id, role: u.role === "admin" ? "admin" : "user" } as MailUser, accountId);
}

/**
 * Makes a ticket active (it is already `nuovo`): SLA due dates, customer match, automatic
 * assignment, duplicate check, AI queue, `confermato` event. Idempotent enough to run once per ticket.
 */
function activate(db: Db, id: string, now: Date, settings: TicketSettings): void {
  const t = load(db, id);
  const patch: Partial<typeof ticket.$inferInsert> = { updatedAt: now };

  const due = slaDueDates(t.priority, t.confirmedAt ?? t.createdAt, settings);
  patch.firstResponseDueAt = due.firstResponseDueAt;
  patch.resolutionDueAt = due.resolutionDueAt;
  patch.slaWarnedAt = null;
  patch.slaBreachedAt = null;

  if (!t.customerId) {
    const ctx = getCustomerContext(db, t.requesterEmail, now);
    if (ctx) {
      patch.customerId = ctx.customer.id;
      patch.customerMatch = ctx.match;
    } else if (t.domain) {
      const byDomain = customerByDomain(db, t.domain);
      if (byDomain) {
        patch.customerId = byDomain;
        patch.customerMatch = "dominio";
      }
    }
  }

  if (!t.assigneeId) {
    const wanted = settings.assignment[t.category];
    if (wanted && settings.accountId && canWorkOn(db, wanted, settings.accountId)) patch.assigneeId = wanted;
  }

  patch.aiStatus = settings.aiTriage ? "da_fare" : "saltato";

  const since = new Date(now.getTime() - DUPLICATE_DAYS * 86_400_000);
  const others = db
    .select({ id: ticket.id, subject: ticket.subject })
    .from(ticket)
    .where(
      and(
        eq(ticket.requesterEmail, t.requesterEmail),
        inArray(ticket.status, [...ACTIVE_STATUSES]),
        gt(ticket.createdAt, since),
        sql`${ticket.id} <> ${t.id}`,
        sql`${ticket.mergedIntoId} IS NULL`,
      ),
    )
    .orderBy(sql`${ticket.createdAt} DESC`)
    .all();
  const dup = others.find((o) => isSimilarSubject(o.subject, t.subject));
  if (dup) patch.possibleDuplicateOfId = dup.id;

  db.update(ticket).set(patch).where(eq(ticket.id, id)).run();
  recordEvent(db, id, "confermato", { kind: "sistema" }, { channel: t.channel }, { now });
  if (dup) recordEvent(db, id, "doppione", { kind: "sistema" }, { to: dup.id }, { now });
}

// ── Creation ─────────────────────────────────────────────────────────────────────────────────

export type CreateTicketInput = {
  channel: TicketChannel;
  /** `da_confermare` for the web form, `nuovo` for email (activated at once). */
  status: "da_confermare" | "nuovo";
  subject: string;
  requesterName: string;
  requesterEmail: string;
  requesterPhone?: string | null;
  requesterCompany?: string | null;
  /** Normalized site/domain given by the customer. */
  domain?: string | null;
  /** The customer's choice (web) is only a hint: not locked. Default `altro`. */
  category?: TicketCategory;
  /** The customer said it blocks their work: priority at least Alta. */
  blocking?: boolean;
  /** Default 1 (2 when `blocking`). */
  priority?: TicketPriority;
  /** First message of the customer. */
  body: string;
  attachments?: TicketUpload[];
  mailMessageId?: string | null;
  emailMessageId?: string | null;
  foreignSender?: boolean;
  ipHash?: string | null;
  /** A closed ticket this one continues. */
  previousTicketId?: string | null;
  /** True when the automatic acknowledgement must not be sent (automated senders, own mailboxes…). */
  skipAck?: boolean;
};

/**
 * One transaction: number (`T-1000`…), public token, the ticket, its first `cliente` message, the
 * `creato` event; a `nuovo` ticket is also activated (SLA, customer, assignment, duplicates, AI queue,
 * `confermato` event). `ackSentAt` is set (nothing to send) for `skipAck`, and for email tickets when
 * `emailAck` is off; otherwise the worker sends the acknowledgement. Does not notify: see `activationNotices`.
 */
export function createTicket(db: Db, input: CreateTicketInput, opts: CoreOpts = {}): { ticket: TicketRow; message: TicketMessageRow } {
  const now = opts.now ?? new Date();
  const settings = getSettings(db).tickets;
  return run(db, (tx) => {
    const id = randomUUID();
    const priority = input.priority ?? (input.blocking ? 2 : 1);
    const active = input.status === "nuovo";
    const ackNotDue = input.skipAck || (input.channel === "email" && !settings.emailAck);
    tx.insert(ticket)
      .values({
        id,
        number: nextSequence(tx, "ticket") + NUMBER_OFFSET,
        publicToken: newPublicToken(),
        status: input.status,
        channel: input.channel,
        category: input.category ?? "altro",
        priority: Math.max(priority, input.blocking ? 2 : 0),
        subject: input.subject,
        requesterName: input.requesterName,
        requesterEmail: input.requesterEmail.trim().toLowerCase(),
        requesterPhone: input.requesterPhone || null,
        requesterCompany: input.requesterCompany || null,
        domain: input.domain || null,
        blocking: !!input.blocking,
        previousTicketId: input.previousTicketId ?? null,
        lastCustomerAt: now,
        confirmedAt: active && input.channel === "web" ? now : null,
        ackSentAt: active && ackNotDue ? now : null,
        ipHash: input.ipHash ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const message = insertCustomerMessage(tx, id, input, now);
    recordEvent(tx, id, "creato", { kind: "cliente" }, { channel: input.channel, ...(input.previousTicketId ? { to: input.previousTicketId } : {}) }, { now });
    if (active) activate(tx, id, now, settings);
    return { ticket: load(tx, id), message };
  });
}

/**
 * `da_confermare → nuovo` (double opt-in): `confirmedAt`, then the activation. Returns the ticket,
 * or null when it was not `da_confermare` (already confirmed, spam, deleted): two clicks confirm once.
 * Does not notify: see `activationNotices`.
 */
export function confirmTicket(db: Db, ticketId: string, opts: CoreOpts = {}): TicketRow | null {
  const now = opts.now ?? new Date();
  const settings = getSettings(db).tickets;
  return run(db, (tx) => {
    const res = tx
      .update(ticket)
      .set({ status: "nuovo", confirmedAt: now, updatedAt: now })
      .where(and(eq(ticket.id, ticketId), eq(ticket.status, "da_confermare")))
      .run();
    if (Number(res.changes) === 0) return null;
    activate(tx, ticketId, now, settings);
    return load(tx, ticketId);
  });
}

// ── Customer messages ────────────────────────────────────────────────────────────────────────

export type CustomerMessageInput = {
  body: string;
  source: "web" | "email";
  /** Defaults to the requester's name. */
  authorName?: string;
  attachments?: TicketUpload[];
  mailMessageId?: string | null;
  emailMessageId?: string | null;
  foreignSender?: boolean;
};

function insertCustomerMessage(
  db: Db,
  ticketId: string,
  m: { body: string; source?: "web" | "email"; channel?: TicketChannel; authorName?: string; requesterName?: string; attachments?: TicketUpload[]; mailMessageId?: string | null; emailMessageId?: string | null; foreignSender?: boolean },
  now: Date,
): TicketMessageRow {
  const row = db
    .insert(ticketMessage)
    .values({
      id: randomUUID(),
      ticketId,
      kind: "cliente",
      source: m.source ?? m.channel ?? "web",
      authorName: m.authorName ?? m.requesterName ?? "",
      body: m.body,
      mailMessageId: m.mailMessageId ?? null,
      emailMessageId: m.emailMessageId ?? null,
      attachments: m.attachments ?? [],
      foreignSender: !!m.foreignSender,
      createdAt: now,
    })
    .returning()
    .get();
  return row;
}

/**
 * A message from the customer (portal or email) on a ticket (a merged one follows `mergedIntoId`):
 * the status rules of `nextStatusOnCustomerMessage` (waiting → working/new, resolved/closed →
 * reopened, closed for more than `reopenDays` → a NEW ticket with `previousTicketId`), the waiting
 * pause, `lastCustomerAt`. A reopened ticket gets a fresh `resolutionDueAt` from now. For a
 * `da_confermare` or spam ticket the message is stored and the status stays. `createdNew` tells the
 * caller to notify `nuovo` instead of `messaggio`. A repeated `mailMessageId` throws (unique index):
 * callers claim the mail first.
 */
export function addCustomerMessage(
  db: Db,
  ticketId: string,
  msg: CustomerMessageInput,
  opts: CoreOpts = {},
): { ticket: TicketRow; message: TicketMessageRow; createdNew: boolean } {
  const now = opts.now ?? new Date();
  const settings = getSettings(db).tickets;
  return run(db, (tx) => {
    const t = resolveMerged(tx, load(tx, ticketId));
    const outcome = nextStatusOnCustomerMessage(t, now, settings);

    if (outcome.newTicket) {
      const created = createTicket(
        tx,
        {
          channel: msg.source,
          status: "nuovo",
          subject: t.subject,
          requesterName: t.requesterName,
          requesterEmail: t.requesterEmail,
          requesterPhone: t.requesterPhone,
          requesterCompany: t.requesterCompany,
          domain: t.domain,
          category: t.category,
          body: msg.body,
          attachments: msg.attachments,
          mailMessageId: msg.mailMessageId,
          emailMessageId: msg.emailMessageId,
          foreignSender: msg.foreignSender,
          previousTicketId: t.id,
          skipAck: true,
        },
        { now },
      );
      return { ...created, createdNew: true };
    }

    const message = insertCustomerMessage(tx, t.id, msg, now);
    const patch: Partial<typeof ticket.$inferInsert> = { lastCustomerAt: now, updatedAt: now };
    if (outcome.status !== t.status) {
      const moved = transitionPatch(t, outcome.status, "cliente", now, settings);
      Object.assign(patch, moved);
      if (outcome.reopened) {
        // a reopened ticket is not born overdue: the resolution clock restarts from now
        patch.resolutionDueAt = slaDueDates(t.priority, now, settings).resolutionDueAt;
        patch.slaWarnedAt = null;
        patch.slaBreachedAt = null;
      }
    }
    tx.update(ticket).set(patch).where(eq(ticket.id, t.id)).run();
    if (outcome.status !== t.status) {
      recordEvent(tx, t.id, outcome.reopened ? "riaperto" : "stato", { kind: "cliente" }, { from: t.status, to: outcome.status }, { now });
    }
    if (msg.foreignSender) recordEvent(tx, t.id, "mittente_diverso", { kind: "sistema" }, { note: msg.authorName ?? "" }, { now });
    return { ticket: load(tx, t.id), message, createdNew: false };
  });
}

// ── Changes ──────────────────────────────────────────────────────────────────────────────────

/**
 * Changes the status (`canTransition` for the actor, else `UserError`); the same status is a no-op.
 * Timestamps, the waiting pause and the notices come from `transitionPatch`: the customer resolving
 * it sets `resolvedNoticeAt` (no email), and spam sends nothing. `da_confermare → nuovo` is a
 * confirmation (activation included); leaving spam for `nuovo` restarts the SLA from now when the
 * ticket never had one. Events: `stato`, or `riaperto` / `spam` / `non_spam`.
 */
export function setStatus(db: Db, ticketId: string, to: TicketStatus, actor: TicketActor, opts: CoreOpts = {}): TicketRow {
  const now = opts.now ?? new Date();
  const settings = getSettings(db).tickets;
  return run(db, (tx) => {
    const t = load(tx, ticketId);
    if (t.status === to) return t;
    if (!canTransition(t.status, to, actor.kind)) throw userError(ticketErrors, "transition");
    if (t.status === "da_confermare" && to === "nuovo") {
      // the double opt-in is the customer's: staff (or the system) never confirm for them
      if (actor.kind !== "cliente") throw userError(ticketErrors, "transition");
      return confirmTicket(tx, ticketId, { now }) ?? load(tx, ticketId);
    }
    if (t.status === "spam" && to === "nuovo" && t.channel === "web" && !t.confirmedAt) {
      // never confirmed by the customer: back to waiting for the confirmation, not activated
      tx.update(ticket).set({ status: "da_confermare", updatedAt: now }).where(eq(ticket.id, ticketId)).run();
      recordEvent(tx, ticketId, "non_spam", actor, { from: t.status, to: "da_confermare" }, { now });
      return load(tx, ticketId);
    }
    const patch: Partial<typeof ticket.$inferInsert> = transitionPatch(t, to, actor.kind, now, settings);
    if (t.status === "spam" && to === "nuovo" && !t.firstResponseDueAt) {
      const due = slaDueDates(t.priority, now, settings);
      patch.firstResponseDueAt = due.firstResponseDueAt;
      patch.resolutionDueAt = due.resolutionDueAt;
    }
    if ((t.status === "risolto" || t.status === "chiuso") && isActive(to)) {
      patch.resolutionDueAt = slaDueDates(t.priority, now, settings).resolutionDueAt;
      patch.slaWarnedAt = null;
      patch.slaBreachedAt = null;
    }
    tx.update(ticket).set(patch).where(eq(ticket.id, ticketId)).run();
    const type: TicketEventType = to === "spam" ? "spam" : t.status === "spam" ? "non_spam" : (t.status === "risolto" || t.status === "chiuso") && isActive(to) ? "riaperto" : "stato";
    recordEvent(tx, ticketId, type, actor, { from: t.status, to }, { now });
    return load(tx, ticketId);
  });
}

/**
 * New priority. A staff actor sets `priorityLocked`; the AI/system leave a locked priority alone
 * (no-op). While the ticket is active: before the first reply the first-response due date is
 * recomputed from the start (`confirmedAt`/`createdAt`); `resolutionDueAt` takes the budget of the
 * new priority but keeps the shift of the pauses already finished; the SLA warnings reset.
 */
export function setPriority(db: Db, ticketId: string, priority: TicketPriority, actor: TicketActor, opts: CoreOpts = {}): TicketRow {
  const now = opts.now ?? new Date();
  const settings = getSettings(db).tickets;
  return run(db, (tx) => {
    const t = load(tx, ticketId);
    const staff = actor.kind === "staff";
    if (!staff && t.priorityLocked) return t;
    const patch: Partial<typeof ticket.$inferInsert> = { updatedAt: now };
    if (staff) patch.priorityLocked = true;
    if (priority !== t.priority) {
      patch.priority = priority;
      if (isActive(t.status)) {
        const start = t.confirmedAt ?? t.createdAt;
        const due = slaDueDates(priority, start, settings);
        if (!t.firstResponseAt) patch.firstResponseDueAt = due.firstResponseDueAt;
        // the shift of the pauses already finished stays in the resolution deadline
        patch.resolutionDueAt = resolutionDueAfterPriorityChange(t.resolutionDueAt, t.priority, priority, start, settings);
        patch.slaWarnedAt = null;
        patch.slaBreachedAt = null;
      }
    }
    tx.update(ticket).set(patch).where(eq(ticket.id, ticketId)).run();
    if (priority !== t.priority) recordEvent(tx, ticketId, "priorita", actor, { from: t.priority, to: priority }, { now });
    return load(tx, ticketId);
  });
}

/**
 * New category. A staff actor sets `categoryLocked`; the AI/system leave a locked category alone.
 * When a non-staff actor changes it on an active, unassigned ticket, the automatic assignment of the
 * new category applies (the AI learns the category after the activation).
 */
export function setCategory(db: Db, ticketId: string, category: TicketCategory, actor: TicketActor, opts: CoreOpts = {}): TicketRow {
  const now = opts.now ?? new Date();
  const settings = getSettings(db).tickets;
  return run(db, (tx) => {
    const t = load(tx, ticketId);
    const staff = actor.kind === "staff";
    if (!staff && t.categoryLocked) return t;
    const patch: Partial<typeof ticket.$inferInsert> = { updatedAt: now };
    if (staff) patch.categoryLocked = true;
    patch.category = category;
    tx.update(ticket).set(patch).where(eq(ticket.id, ticketId)).run();
    if (category !== t.category) recordEvent(tx, ticketId, "categoria", actor, { from: t.category, to: category }, { now });
    if (!staff && !t.assigneeId && isActive(t.status) && category !== t.category) {
      const wanted = settings.assignment[category];
      if (wanted && settings.accountId && canWorkOn(tx, wanted, settings.accountId)) {
        tx.update(ticket).set({ assigneeId: wanted }).where(eq(ticket.id, ticketId)).run();
        recordEvent(tx, ticketId, "assegnato", { kind: "sistema" }, { from: null, to: wanted }, { now });
      }
    }
    return load(tx, ticketId);
  });
}

/**
 * Assigns the ticket to a user who may work on the support mailbox, or unassigns it (`null`).
 * A staff assignment of a `nuovo` ticket moves it to `in_lavorazione`. Does not notify: for
 * «assegnata a te» the caller sends `notifyTicket({ kind: "assegnato", ticketId, byUserId })`.
 */
export function assignTicket(db: Db, ticketId: string, userId: string | null, actor: TicketActor, opts: CoreOpts = {}): TicketRow {
  const now = opts.now ?? new Date();
  const settings = getSettings(db).tickets;
  return run(db, (tx) => {
    const t = load(tx, ticketId);
    if (userId !== null && (!settings.accountId || !canWorkOn(tx, userId, settings.accountId))) {
      throw userError(ticketErrors, "personAccess");
    }
    if (t.assigneeId === userId) return t;
    tx.update(ticket).set({ assigneeId: userId, updatedAt: now }).where(eq(ticket.id, ticketId)).run();
    recordEvent(tx, ticketId, "assegnato", actor, { from: t.assigneeId, to: userId }, { now });
    if (actor.kind === "staff" && userId !== null && t.status === "nuovo") return setStatus(tx, ticketId, "in_lavorazione", actor, { now });
    return load(tx, ticketId);
  });
}

// ── Notifications ────────────────────────────────────────────────────────────────────────────

export type TicketNotice = {
  kind: "nuovo" | "messaggio" | "urgente" | "sla_rischio" | "sla_scaduto" | "assegnato";
  ticketId: string;
  /** The user who caused it (not notified about their own action). */
  byUserId?: string | null;
};

/** Notices to send after the commit of `createTicket` / `confirmTicket`: `nuovo` for an active ticket, none otherwise. */
export function activationNotices(t: Pick<TicketRow, "id" | "status">): TicketNotice[] {
  return t.status === "nuovo" ? [{ kind: "nuovo", ticketId: t.id }] : [];
}

const NOTICE_TITLE: Record<TicketNotice["kind"], TextKey<typeof push.it>> = {
  nuovo: "new",
  messaggio: "message",
  urgente: "urgent",
  sla_rischio: "slaRisk",
  sla_scaduto: "slaLate",
  assegnato: "assigned",
};

/**
 * Push to the right people (DESIGN «Notifiche»): the assignee when there is one, else everybody who
 * follows the support mailbox; `urgente` always everybody; `sla_scaduto` also the administrators;
 * `assegnato` only the assignee (if it is not the one who did it). Link `/assistenza/T-n`, tag
 * `ticket:<id>`. Spam and unconfirmed tickets notify nobody. Never throws: failures are logged.
 */
export async function notifyTicket(db: Db, notice: TicketNotice, deps: { sendPush?: SendPush } = {}): Promise<void> {
  try {
    const t = db.select().from(ticket).where(eq(ticket.id, notice.ticketId)).get();
    if (!t || t.status === "spam" || t.status === "da_confermare") return;
    const all = ticketStaffIds(db);
    const assignee = t.assigneeId && all.includes(t.assigneeId) ? t.assigneeId : null;
    let ids: string[];
    switch (notice.kind) {
      case "urgente":
        ids = all;
        break;
      case "assegnato":
        ids = t.assigneeId ? [t.assigneeId] : [];
        break;
      case "sla_scaduto": {
        const admins = db.select({ id: userTable.id, role: userTable.role, banned: userTable.banned }).from(userTable).all().filter((u) => u.role === "admin" && !u.banned).map((u) => u.id);
        ids = [...(assignee ? [assignee] : all), ...admins];
        break;
      }
      default:
        ids = assignee ? [assignee] : all;
    }
    ids = [...new Set(ids)].filter((id) => id !== notice.byUserId);
    if (ids.length === 0) return;
    const code = ticketCode(t.number);
    const message = (id: string) => ({
      title: tFor(push, viewerLocale(db, id))(NOTICE_TITLE[notice.kind], { code }),
      body: `${t.requesterName}: ${t.subject}`,
      url: ticketDeskPath(t.number),
      tag: `ticket:${t.id}`,
    });
    const send = deps.sendPush ?? realSendPush;
    await Promise.all(ids.map((id) => pushToUser(db, id, message(id), send)));
  } catch (e) {
    console.error("[tickets] notifica non riuscita", e instanceof Error ? e.message : e);
  }
}
