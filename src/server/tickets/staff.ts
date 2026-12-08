/**
 * The desk of the «Assistenza» module (docs/assistenza/DESIGN.md «Scrivania»): lists, detail, field
 * changes, notes, merge, spam and blocks, bulk actions, counters for the shell, canned responses.
 * SERVER ONLY.
 *
 * Every exported function starts with `assertTicketStaff` (session user + access to the support
 * mailbox); canned responses and blocked senders are written by administrators only
 * (`assertMailAdmin`). Business errors are `UserError` with an Italian message. Push notices are
 * never sent here: functions that cause one return it (`notices`) and the caller sends it after the
 * commit with `notifyTicket`. Replies to the customer are not here (see `replies.ts`).
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  customer,
  job,
  mailAccount,
  mailAccountAccess,
  mailDraft,
  ticket,
  ticketBlock,
  ticketCanned,
  ticketEvent,
  ticketMessage,
  user as userTable,
} from "@/db/schema";
import { parseTicketCode, ticketCode } from "@/domain/tickets/code";
import { slaInfo, type SlaInfo } from "@/domain/tickets/sla";
import { isNeverConfirmed, isUnconfirmedExpired } from "@/domain/tickets/status";
import {
  ACTIVE_STATUSES,
  TICKET_BLOCK_KINDS,
  type TicketBlockKind,
  type TicketCategory,
  type TicketPriority,
  type TicketStatus,
  type TicketUpload,
} from "@/domain/tickets/types";
import {
  blockSchema,
  cannedResponseSchema,
  staffTicketPatchSchema,
  ticketNoteSchema,
  ticketStatusSchema,
  type CannedResponseInput,
  type StaffTicketPatch,
} from "@/domain/tickets/validation";
import type { Deps } from "@/server/deps";
import type { Locale } from "@/i18n/locales";
import ticketErrors from "@/i18n/messages/mailsrv-tickets";
import errors from "@/i18n/messages/ticketsrv-errors";
import { renderRef } from "@/i18n/ref";
import { tFor } from "@/i18n/translate";
import { userError, UserError } from "@/server/errors";
import { assertMailAdmin, type MailUser } from "@/server/mail/access";
import { discardDraft } from "@/server/mail/drafts";
import { getSettings } from "@/server/settings";
import { addTask, type Task } from "@/server/tasks";
import {
  assertTicketStaff,
  assignTicket,
  findTicket,
  recordEvent,
  resolveMerged,
  setCategory,
  setPriority,
  setStatus,
  viewerLocale,
  type TicketEventRow,
  type TicketMessageRow,
  type TicketNotice,
  type TicketRow,
} from "./core";
import { isUploadId, moveTicketUploads } from "./files";

export const PAGE_SIZE = 50;
/** At most this many tickets per bulk action. */
export const BULK_MAX = 200;
/** Candidates loaded when the SLA filter has to be computed in memory. */
const SLA_SCAN_MAX = 2000;

type Opts = { now?: Date };
const staffActor = (user: MailUser) => ({ kind: "staff" as const, userId: user.id });
const run = <T>(db: Db, fn: (d: Db) => T): T => db.transaction((t) => fn(t as unknown as Db) as never) as T;
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function load(db: Db, idOrCode: string): TicketRow {
  const t = findTicket(db, idOrCode);
  if (!t) throw userError(errors, "notFound");
  return t;
}

function nameOf(db: Db, userId: string, locale: Locale = "it"): string {
  return db.select({ name: userTable.name }).from(userTable).where(eq(userTable.id, userId)).get()?.name ?? tFor(errors, locale)("operator");
}

/** The assistant's summary in the viewer's language; Italian when there is no translation. */
function summaryFor(t: TicketRow, locale: Locale): string | null {
  return (locale === "hr" && t.aiSummary && t.aiTriage?.i18n?.hr.summary) || t.aiSummary;
}

/**
 * The row with the assistant's summary and reason in the viewer's language. `missingInfo` stays
 * Italian: the desk copies it into the reply to the customer.
 */
function analysisFor(t: TicketRow, locale: Locale): TicketRow {
  const hr = locale === "hr" ? t.aiTriage?.i18n?.hr : undefined;
  if (!hr || !t.aiTriage) return t;
  const summary = summaryFor(t, locale);
  return { ...t, aiSummary: summary, aiTriage: { ...t.aiTriage, summary: summary ?? t.aiTriage.summary, reason: hr.reason || t.aiTriage.reason } };
}

// ── Views and filters ────────────────────────────────────────────────────────────────────────

export const TICKET_VIEWS = ["da_gestire", "miei", "non_assegnati", "in_attesa", "risolti", "tutti", "spam", "da_confermare"] as const;
export type TicketView = (typeof TICKET_VIEWS)[number];

export const TICKET_VIEW_LABELS: Record<TicketView, string> = {
  da_gestire: "Da gestire",
  miei: "Miei",
  non_assegnati: "Non assegnati",
  in_attesa: "In attesa del cliente",
  risolti: "Risolti",
  tutti: "Tutti",
  spam: "Spam",
  da_confermare: "Da confermare",
};

/** The view named in the URL; unknown ones (and «Da confermare» for operators) fall back to «Da gestire». */
export function parseTicketView(value: unknown, user: MailUser): TicketView {
  const v = TICKET_VIEWS.find((x) => x === value);
  if (!v || (v === "da_confermare" && user.role !== "admin")) return "da_gestire";
  return v;
}

export type TicketFilter = {
  view: TicketView;
  category?: TicketCategory;
  priority?: TicketPriority;
  /** A user id, or `"nessuno"` for unassigned. */
  assignee?: string;
  sla?: "ritardo" | "rischio";
  /** Code, subject, requester, or words of the messages. */
  q?: string;
};

const ACTIVE = inArray(ticket.status, [...ACTIVE_STATUSES]);
/** «Da rispondere»: active, the customer wrote last (or nobody answered yet). */
const NEEDS_REPLY = sql`(${ticket.lastCustomerAt} IS NOT NULL AND (${ticket.lastStaffAt} IS NULL OR ${ticket.lastCustomerAt} > ${ticket.lastStaffAt}))`;
const NOT_MERGED = sql`${ticket.mergedIntoId} IS NULL`;

function viewCondition(view: TicketView, userId: string, admin = true): SQL {
  switch (view) {
    case "da_gestire":
      return and(NOT_MERGED, or(eq(ticket.status, "nuovo"), and(ACTIVE, NEEDS_REPLY)))!;
    case "miei":
      return and(NOT_MERGED, ACTIVE, eq(ticket.assigneeId, userId))!;
    case "non_assegnati":
      return and(NOT_MERGED, ACTIVE, sql`${ticket.assigneeId} IS NULL`)!;
    case "in_attesa":
      return and(NOT_MERGED, eq(ticket.status, "in_attesa_cliente"))!;
    case "risolti":
      return and(NOT_MERGED, eq(ticket.status, "risolto"))!;
    case "tutti":
      return inArray(ticket.status, ["nuovo", "in_lavorazione", "in_attesa_cliente", "risolto", "chiuso"]);
    case "spam":
      // a never-confirmed web request is «da confermare» for staff even when it is spam: administrators only
      return admin ? eq(ticket.status, "spam") : and(eq(ticket.status, "spam"), sql`NOT (${ticket.channel} = 'web' AND ${ticket.confirmedAt} IS NULL)`)!;
    case "da_confermare":
      return eq(ticket.status, "da_confermare");
  }
}

/** A safe FTS5 expression for what a person typed: every word a prefix, all required. */
export function searchMatch(text: string): string | null {
  const words = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 2).slice(0, 8);
  return words.length ? words.map((w) => `"${w}"*`).join(" AND ") : null;
}

function textCondition(raw: string): SQL | undefined {
  const q = raw.trim().slice(0, 100);
  if (!q) return undefined;
  const conds: SQL[] = [];
  const number = parseTicketCode(q) ?? (/^\d{4,9}$/.test(q) ? Number(q) : null);
  if (number !== null) conds.push(eq(ticket.number, number));
  const pattern = `%${escapeLike(q)}%`;
  conds.push(
    sql`${ticket.subject} LIKE ${pattern} ESCAPE '\\'`,
    sql`${ticket.requesterName} LIKE ${pattern} ESCAPE '\\'`,
    sql`${ticket.requesterEmail} LIKE ${pattern} ESCAPE '\\'`,
    sql`${ticket.requesterCompany} LIKE ${pattern} ESCAPE '\\'`,
  );
  const match = searchMatch(q);
  if (match) {
    conds.push(
      sql`${ticket.id} IN (SELECT m.ticketId FROM ticket_message m WHERE m.rowid IN (SELECT rowid FROM ticket_message_fts WHERE ticket_message_fts MATCH ${match}))`,
    );
  }
  return or(...conds);
}

function filterConditions(f: TicketFilter, userId: string, admin: boolean): SQL[] {
  const out: SQL[] = [viewCondition(f.view, userId, admin)];
  if (f.category) out.push(eq(ticket.category, f.category));
  if (f.priority !== undefined) out.push(eq(ticket.priority, f.priority));
  if (f.assignee === "nessuno") out.push(sql`${ticket.assigneeId} IS NULL`);
  else if (f.assignee) out.push(eq(ticket.assigneeId, f.assignee));
  if (f.sla) out.push(ACTIVE);
  const text = textCondition(f.q ?? "");
  if (text) out.push(text);
  return out;
}

/** The deadline that matters now: first reply until it is given (also while waiting), then resolution; none while waiting. */
const DUE = sql`CASE WHEN ${ticket.status} NOT IN ('nuovo','in_lavorazione','in_attesa_cliente') THEN NULL WHEN ${ticket.firstResponseAt} IS NULL AND ${ticket.firstResponseDueAt} IS NOT NULL THEN ${ticket.firstResponseDueAt} WHEN ${ticket.status} = 'in_attesa_cliente' THEN NULL ELSE ${ticket.resolutionDueAt} END`;

function orderFor(view: TicketView): SQL[] {
  if (view === "risolti" || view === "spam" || view === "da_confermare") return [desc(ticket.updatedAt)];
  return [sql`(${DUE}) IS NULL`, sql`${DUE}`, desc(ticket.priority), desc(ticket.updatedAt)];
}

// ── List ─────────────────────────────────────────────────────────────────────────────────────

export type TicketListRow = {
  id: string;
  number: number;
  code: string;
  subject: string;
  aiSummary: string | null;
  status: TicketStatus;
  category: TicketCategory;
  priority: TicketPriority;
  blocking: boolean;
  requesterName: string;
  requesterEmail: string;
  customer: { id: string; name: string } | null;
  assignee: { id: string; name: string } | null;
  needsReply: boolean;
  sla: Pick<SlaInfo, "state" | "kind" | "remainingMs"> & { dueAt: Date | null };
  mergedIntoId: string | null;
  lastCustomerAt: Date | null;
  updatedAt: Date;
  createdAt: Date;
};

type RawListRow = {
  t: TicketRow;
  customerName: string | null;
  customerCompany: string | null;
  customerKind: string | null;
  assigneeName: string | null;
};

function selectRows(db: Db, where: SQL | undefined, order: SQL[], limit?: number, offset?: number): RawListRow[] {
  const q = db
    .select({
      t: ticket,
      customerName: customer.name,
      customerCompany: customer.companyName,
      customerKind: customer.kind,
      assigneeName: userTable.name,
    })
    .from(ticket)
    .leftJoin(customer, eq(customer.id, ticket.customerId))
    .leftJoin(userTable, eq(userTable.id, ticket.assigneeId))
    .where(where)
    .orderBy(...order)
    .$dynamic();
  return (limit === undefined ? q : q.limit(limit).offset(offset ?? 0)).all() as RawListRow[];
}

function toListRow(r: RawListRow, now: Date, settings: ReturnType<typeof getSettings>["tickets"], locale: Locale): TicketListRow {
  const t = r.t;
  const info = slaInfo(t, now, settings);
  const active = (ACTIVE_STATUSES as readonly string[]).includes(t.status);
  return {
    id: t.id,
    number: t.number,
    code: ticketCode(t.number),
    subject: t.subject,
    aiSummary: summaryFor(t, locale),
    status: t.status,
    category: t.category,
    priority: t.priority as TicketPriority,
    blocking: t.blocking,
    requesterName: t.requesterName,
    requesterEmail: t.requesterEmail,
    customer: t.customerId ? { id: t.customerId, name: r.customerKind === "azienda" && r.customerCompany ? r.customerCompany : (r.customerName ?? tFor(errors, locale)("customer")) } : null,
    assignee: t.assigneeId ? { id: t.assigneeId, name: r.assigneeName ?? tFor(errors, locale)("operator") } : null,
    needsReply: active && !!t.lastCustomerAt && (!t.lastStaffAt || t.lastCustomerAt.getTime() > t.lastStaffAt.getTime()),
    sla: { state: info.state, kind: info.kind, remainingMs: info.remainingMs, dueAt: info.dueAt },
    mergedIntoId: t.mergedIntoId,
    lastCustomerAt: t.lastCustomerAt,
    updatedAt: t.updatedAt,
    createdAt: t.createdAt,
  };
}

function viewCounts(db: Db, user: MailUser): Record<TicketView, number> {
  const out = {} as Record<TicketView, number>;
  for (const v of TICKET_VIEWS) {
    if (v === "da_confermare" && user.role !== "admin") {
      out[v] = 0;
      continue;
    }
    out[v] = Number(db.select({ n: sql<number>`count(*)` }).from(ticket).where(viewCondition(v, user.id, user.role === "admin")).get()?.n ?? 0);
  }
  return out;
}

export type TicketList = { rows: TicketListRow[]; total: number; page: number; pageSize: number; counts: Record<TicketView, number> };

/**
 * One page of the queue for a view with its filters, plus the counter of every view (for the tabs).
 * Order: nearest SLA deadline, then priority, then last update. The «da confermare» view is for
 * administrators only. The SLA filter is computed in memory over the candidates (at most 2 000).
 */
export function listTickets(db: Db, user: MailUser, filter: TicketFilter, page = 1, opts: Opts = {}): TicketList {
  assertTicketStaff(db, user);
  if (filter.view === "da_confermare" && user.role !== "admin") throw userError(ticketErrors, "adminView");
  const now = opts.now ?? new Date();
  const settings = getSettings(db).tickets;
  const where = and(...filterConditions(filter, user.id, user.role === "admin"));
  const order = orderFor(filter.view);
  const counts = viewCounts(db, user);
  const locale = viewerLocale(db, user.id);
  const wanted = Math.max(1, Math.floor(page) || 1);

  if (filter.sla) {
    const all = selectRows(db, where, order, SLA_SCAN_MAX)
      .map((r) => toListRow(r, now, settings, locale))
      .filter((r) => (filter.sla === "ritardo" ? r.sla.state === "scaduto" : r.sla.state === "a_rischio"));
    const start = (wanted - 1) * PAGE_SIZE;
    return { rows: all.slice(start, start + PAGE_SIZE), total: all.length, page: wanted, pageSize: PAGE_SIZE, counts };
  }
  const total = Number(db.select({ n: sql<number>`count(*)` }).from(ticket).where(where).get()?.n ?? 0);
  const rows = selectRows(db, where, order, PAGE_SIZE, (wanted - 1) * PAGE_SIZE).map((r) => toListRow(r, now, settings, locale));
  return { rows, total, page: wanted, pageSize: PAGE_SIZE, counts };
}

/** Only the counters of the tabs (cheap): used by the auto refresh. */
export function ticketViewCounts(db: Db, user: MailUser): Record<TicketView, number> {
  assertTicketStaff(db, user);
  return viewCounts(db, user);
}

// ── Detail ───────────────────────────────────────────────────────────────────────────────────

export type ReplyState = {
  draftId: string;
  status: "programmata" | "in_invio" | "inviata" | "errore";
  sendAt: Date | null;
  sentAt: Date | null;
  error: string | null;
};

export type DetailMessage = Omit<TicketMessageRow, "attachments" | "mailDraftId"> & {
  attachments: TicketUpload[];
  /** Staff replies only: the state of the draft behind it. */
  reply: ReplyState | null;
};

export type DetailEvent = Pick<TicketEventRow, "id" | "type" | "actor" | "data" | "createdAt"> & { userName: string | null };

export type TicketLite = { id: string; number: number; code: string; subject: string; status: TicketStatus; updatedAt: Date };

export type TicketDetail = {
  ticket: TicketRow;
  /** A never-confirmed web request seen by an administrator: no portal token, only spam / not-spam actions. */
  restricted: boolean;
  code: string;
  messages: DetailMessage[];
  events: DetailEvent[];
  customer: { id: string; name: string; email: string | null } | null;
  job: { id: string; code: string; title: string } | null;
  /** Projects the ticket may be linked to (those of the customer). */
  customerJobs: { id: string; code: string; title: string }[];
  assignee: { id: string; name: string } | null;
  /** The requester's other tickets. */
  others: TicketLite[];
  duplicateOf: TicketLite | null;
  mergedInto: TicketLite | null;
  previous: TicketLite | null;
  sla: SlaInfo;
  /** Latest email of the customer still in Posta, for «Apri nella Posta». */
  mailMessageId: string | null;
  supportAccountId: string | null;
  assignees: { id: string; name: string }[];
};

function lite(t: TicketRow): TicketLite {
  return { id: t.id, number: t.number, code: ticketCode(t.number), subject: t.subject, status: t.status, updatedAt: t.updatedAt };
}

/** Users who may work on the support mailbox: administrators and those with access, not banned. */
export function ticketAssignees(db: Db, user: MailUser): { id: string; name: string }[] {
  assertTicketStaff(db, user);
  return assigneeList(db);
}

function assigneeList(db: Db): { id: string; name: string }[] {
  const accountId = getSettings(db).tickets.accountId;
  const withAccess = new Set(
    accountId ? db.select({ id: mailAccountAccess.userId }).from(mailAccountAccess).where(eq(mailAccountAccess.accountId, accountId)).all().map((r) => r.id) : [],
  );
  return db
    .select({ id: userTable.id, name: userTable.name, role: userTable.role, banned: userTable.banned, isService: userTable.isService })
    .from(userTable)
    .orderBy(asc(userTable.name))
    .all()
    .filter((u) => !u.banned && !u.isService && (u.role === "admin" || withAccess.has(u.id)))
    .map(({ id, name }) => ({ id, name }));
}

const SHOWN_REPLY: ReplyState["status"][] = ["programmata", "in_invio", "inviata", "errore"];

/**
 * The ticket with everything the detail page shows. Staff replies are listed with the state of their
 * draft; those whose draft went back to editing or was discarded are left out. Not found or merged
 * ids give `UserError`; a merged ticket is returned as it is (the page points to the target).
 */
export function getTicketDetail(db: Db, user: MailUser, idOrCode: string, opts: Opts = {}): TicketDetail {
  assertTicketStaff(db, user);
  const now = opts.now ?? new Date();
  const t = load(db, idOrCode);
  // double opt-in: the content of an unconfirmed request is not shown to anybody (it looks like a missing one)
  if (t.status === "da_confermare") throw userError(errors, "notFound");
  // the same for a never-confirmed web request marked as spam: operators do not see it; administrators
  // see it without the portal link and with only the spam / not-spam actions (`restricted`)
  const restricted = isNeverConfirmed(t);
  if (restricted && user.role !== "admin") throw userError(errors, "notFound");
  const settings = getSettings(db).tickets;

  const rows = db
    .select({ m: ticketMessage, d: mailDraft })
    .from(ticketMessage)
    .leftJoin(mailDraft, eq(mailDraft.id, ticketMessage.mailDraftId))
    .where(eq(ticketMessage.ticketId, t.id))
    .orderBy(asc(ticketMessage.createdAt), asc(ticketMessage.id))
    .all();
  const messages: DetailMessage[] = [];
  for (const { m, d } of rows) {
    const { mailDraftId, attachments, ...rest } = m;
    let reply: ReplyState | null = null;
    if (m.kind === "staff" && mailDraftId) {
      const status = d?.status as ReplyState["status"] | undefined;
      if (!d || !status || !SHOWN_REPLY.includes(status)) continue;
      reply = { draftId: mailDraftId, status, sendAt: d.sendAt, sentAt: d.sentAt, error: status === "errore" ? d.error : null };
    }
    messages.push({ ...rest, attachments, reply });
  }

  const events = db
    .select({ e: ticketEvent, userName: userTable.name })
    .from(ticketEvent)
    .leftJoin(userTable, eq(userTable.id, ticketEvent.userId))
    .where(eq(ticketEvent.ticketId, t.id))
    .orderBy(asc(ticketEvent.createdAt), asc(ticketEvent.id))
    .all()
    .map(({ e, userName }) => ({ id: e.id, type: e.type, actor: e.actor, data: e.data, createdAt: e.createdAt, userName }));

  const c = t.customerId ? db.select().from(customer).where(eq(customer.id, t.customerId)).get() : undefined;
  const j = t.jobId ? db.select({ id: job.id, code: job.code, title: job.title }).from(job).where(eq(job.id, t.jobId)).get() : undefined;
  const customerJobs = c
    ? db.select({ id: job.id, code: job.code, title: job.title }).from(job).where(eq(job.customerId, c.id)).orderBy(desc(job.createdAt)).limit(50).all()
    : [];
  const byId = (id: string | null) => (id ? db.select().from(ticket).where(eq(ticket.id, id)).get() : undefined);
  const others = db
    .select()
    .from(ticket)
    .where(and(eq(ticket.requesterEmail, t.requesterEmail), ne(ticket.id, t.id), NOT_MERGED, ne(ticket.status, "da_confermare"), ne(ticket.status, "spam")))
    .orderBy(desc(ticket.createdAt))
    .limit(8)
    .all();
  const dup = byId(t.possibleDuplicateOfId);
  const merged = byId(t.mergedIntoId);
  const prev = byId(t.previousTicketId);
  const lastMail = [...rows].reverse().find((r) => r.m.kind === "cliente" && r.m.mailMessageId)?.m.mailMessageId ?? null;

  const locale = viewerLocale(db, user.id);

  return {
    ticket: analysisFor(restricted ? { ...t, publicToken: "" } : t, locale),
    restricted,
    code: ticketCode(t.number),
    messages,
    events,
    customer: c ? { id: c.id, name: c.kind === "azienda" && c.companyName ? c.companyName : c.name, email: c.email ?? null } : null,
    job: j ?? null,
    customerJobs,
    assignee: t.assigneeId ? { id: t.assigneeId, name: nameOf(db, t.assigneeId, locale) } : null,
    others: others.map(lite),
    duplicateOf: dup && !dup.mergedIntoId && dup.status !== "chiuso" ? lite(dup) : null,
    mergedInto: merged ? lite(resolveMerged(db, t)) : null,
    previous: prev ? lite(prev) : null,
    sla: slaInfo(t, now, settings),
    mailMessageId: lastMail,
    supportAccountId: settings.accountId,
    assignees: assigneeList(db),
  };
}

// ── Field changes ────────────────────────────────────────────────────────────────────────────

export type FieldsPatch = StaffTicketPatch & { status?: TicketStatus };
export type ChangeResult = { ticket: TicketRow; notices: TicketNotice[] };

function assertWorkable(t: TicketRow, user: MailUser): void {
  if (t.mergedIntoId) throw userError(ticketErrors, "merged");
  assertConfirmed(t, user);
}

/** Operators must not learn that an unconfirmed request exists; administrators are told why they cannot work on it. */
function unconfirmedError(user: MailUser): UserError {
  return user.role === "admin" ? userError(ticketErrors, "awaitingConfirmation") : userError(errors, "notFound");
}

/** A web request the customer has not confirmed yet is not for staff: no opening, no changes. */
function assertConfirmed(t: Pick<TicketRow, "status" | "channel" | "confirmedAt">, user: MailUser): void {
  if (t.status === "da_confermare" || isNeverConfirmed(t)) throw unconfirmedError(user);
}

/**
 * Changes fields of a ticket as staff. Status, priority, category and assignment go through the
 * rules of the core (locks, SLA, events); the rest is written here with its own event. The
 * customer may be changed (match becomes `staff`); a project must belong to the ticket's customer.
 * A merged ticket cannot be edited. Returns the notices to send after the commit.
 */
export function updateTicketFields(db: Db, user: MailUser, idOrCode: string, patch: FieldsPatch, opts: Opts = {}): ChangeResult {
  assertTicketStaff(db, user);
  const now = opts.now ?? new Date();
  const { status: rawStatus, ...rawFields } = patch as Record<string, unknown>;
  const fields = staffTicketPatchSchema.parse(rawFields);
  const status = rawStatus === undefined ? undefined : ticketStatusSchema.parse(rawStatus);
  const actor = staffActor(user);
  const notices: TicketNotice[] = [];

  const updated = run(db, (tx) => {
    const t0 = load(tx, idOrCode);
    assertWorkable(t0, user);
    const id = t0.id;
    const direct: Partial<typeof ticket.$inferInsert> = {};

    // customer first: the project is checked against the customer the ticket will have
    let customerId = t0.customerId;
    if (fields.customerId !== undefined && fields.customerId !== t0.customerId) {
      if (fields.customerId !== null && !tx.select({ id: customer.id }).from(customer).where(eq(customer.id, fields.customerId)).get()) {
        throw userError(ticketErrors, "customerMissing");
      }
      customerId = fields.customerId;
      direct.customerId = customerId;
      direct.customerMatch = customerId ? "staff" : null;
      if (t0.jobId && fields.jobId === undefined) direct.jobId = null;
      recordEvent(tx, id, "cliente", actor, { from: t0.customerId, to: customerId }, { now });
    }
    if (fields.jobId !== undefined || direct.jobId === null) {
      const jobId = fields.jobId === undefined ? null : fields.jobId;
      if (jobId !== null) {
        const row = tx.select({ customerId: job.customerId }).from(job).where(eq(job.id, jobId)).get();
        if (!row) throw userError(ticketErrors, "projectMissing");
        if (!customerId || row.customerId !== customerId) throw userError(ticketErrors, "wrongCustomer");
      }
      if (jobId !== t0.jobId) {
        direct.jobId = jobId;
        recordEvent(tx, id, "progetto", actor, { from: t0.jobId, to: jobId }, { now });
      }
    }
    if (fields.subject !== undefined && fields.subject !== t0.subject) {
      direct.subject = fields.subject;
      recordEvent(tx, id, "oggetto", actor, { from: t0.subject, to: fields.subject }, { now });
    }
    if (fields.tags !== undefined && JSON.stringify(fields.tags) !== JSON.stringify(t0.tags)) {
      direct.tags = fields.tags;
      recordEvent(tx, id, "tag", actor, { from: t0.tags.join(", "), to: fields.tags.join(", ") }, { now });
    }
    if (fields.domain !== undefined) direct.domain = fields.domain;
    if (fields.requesterName !== undefined) direct.requesterName = fields.requesterName;
    if (fields.requesterPhone !== undefined) direct.requesterPhone = fields.requesterPhone;
    if (fields.requesterCompany !== undefined) direct.requesterCompany = fields.requesterCompany;
    if (Object.keys(direct).length > 0) tx.update(ticket).set({ ...direct, updatedAt: now }).where(eq(ticket.id, id)).run();

    if (fields.priority !== undefined) setPriority(tx, id, fields.priority as TicketPriority, actor, { now });
    if (fields.category !== undefined) setCategory(tx, id, fields.category, actor, { now });
    if (fields.assigneeId !== undefined && fields.assigneeId !== t0.assigneeId) {
      assignTicket(tx, id, fields.assigneeId, actor, { now });
      if (fields.assigneeId && fields.assigneeId !== user.id) notices.push({ kind: "assegnato", ticketId: id, byUserId: user.id });
    }
    if (status !== undefined) setStatus(tx, id, status, actor, { now });
    return load(tx, id);
  });
  return { ticket: updated, notices };
}

/** `setStatus` for the desk (one status, with the staff rules). */
export function changeTicketStatus(db: Db, user: MailUser, idOrCode: string, status: TicketStatus, opts: Opts = {}): TicketRow {
  return updateTicketFields(db, user, idOrCode, { status }, opts).ticket;
}

// ── Notes ────────────────────────────────────────────────────────────────────────────────────

/** An internal note: shown to staff only, never to the customer. */
export function addNote(db: Db, user: MailUser, idOrCode: string, body: string, opts: Opts = {}): TicketMessageRow {
  assertTicketStaff(db, user);
  const now = opts.now ?? new Date();
  const parsed = ticketNoteSchema.parse({ body });
  return run(db, (tx) => {
    const t = load(tx, idOrCode);
    assertWorkable(t, user);
    const row = tx
      .insert(ticketMessage)
      .values({
        id: randomUUID(),
        ticketId: t.id,
        kind: "nota",
        source: "crm",
        authorUserId: user.id,
        authorName: nameOf(tx, user.id),
        body: parsed.body,
        attachments: [],
        createdAt: now,
      })
      .returning()
      .get();
    tx.update(ticket).set({ updatedAt: now }).where(eq(ticket.id, t.id)).run();
    return row;
  });
}

// ── Merge ────────────────────────────────────────────────────────────────────────────────────

const OPEN_DRAFTS = ["bozza", "da_approvare", "errore", "generazione"] as const;
const SENT_DRAFTS = ["programmata", "in_invio", "inviata"] as const;

const normEmail = (e: string) => e.trim().toLowerCase();

export type MergePreview = {
  code: string;
  subject: string;
  status: TicketStatus;
  requesterName: string;
  requesterEmail: string;
  messageCount: number;
  /** Same requester address as the ticket it would be merged with. */
  sameRequester: boolean;
};

/** What the merge dialog shows for the target: requester, subject, messages; `sameRequester` gates the button. */
export function mergePreview(db: Db, user: MailUser, sourceId: string, targetIdOrCode: string): MergePreview {
  assertTicketStaff(db, user);
  const source = load(db, sourceId);
  const target = load(db, targetIdOrCode);
  // the source gets the same checks as in `mergeTickets`: what the staff cannot open does not exist for them
  if (source.mergedIntoId) throw userError(errors, "notFound");
  assertConfirmed(source, user);
  assertConfirmed(target, user);
  const n = db.select({ n: sql<number>`count(*)` }).from(ticketMessage).where(eq(ticketMessage.ticketId, target.id)).get();
  return {
    code: ticketCode(target.number),
    subject: target.subject,
    status: target.status,
    requesterName: target.requesterName,
    requesterEmail: target.requesterEmail,
    messageCount: Number(n?.n ?? 0),
    sameRequester: normEmail(source.requesterEmail) === normEmail(target.requesterEmail),
  };
}

/** Ids of the tickets being merged right now (the production runs one process). */
const MERGING = new Set<string>();


/**
 * Every check a merge needs, run before the files move and again inside the transaction (two merges
 * or a status change may have happened in between).
 */
function assertMergeable(db: Db, user: MailUser, source: TicketRow, target: TicketRow): void {
  if (source.id === target.id) throw userError(ticketErrors, "mergeSelf");
  if (source.mergedIntoId) throw userError(ticketErrors, "alreadyMerged");
  if (target.mergedIntoId) throw userError(ticketErrors, "targetMerged");
  for (const t of [source, target]) {
    if (t.status === "da_confermare" || isNeverConfirmed(t)) throw unconfirmedError(user);
    if (t.status === "spam") {
      throw userError(ticketErrors, "mergeOnlySpam");
    }
  }
  if (normEmail(source.requesterEmail) !== normEmail(target.requesterEmail)) throw userError(ticketErrors, "mergeOtherRequester");
  if (target.status === "chiuso") throw userError(ticketErrors, "targetClosed");
  // a reply being sent (or scheduled) would count as an «open» draft of the target for `mail_draft_ticket_open_uq`
  const pending = db
    .select({ id: mailDraft.id })
    .from(mailDraft)
    .where(and(eq(mailDraft.ticketId, source.id), inArray(mailDraft.status, ["programmata", "in_invio"])))
    .get();
  if (pending) throw userError(ticketErrors, "mergeWaitSend");
}

/** The unique index on open drafts per ticket is the last guard: its violation reads as a plain message. */
function isOpenDraftConflict(e: unknown): boolean {
  for (let x: unknown = e, i = 0; x instanceof Error && i < 4; x = (x as { cause?: unknown }).cause, i++) {
    if (/UNIQUE constraint failed: mail_draft\.ticketId|mail_draft_ticket_open_uq/.test(x.message)) return true;
  }
  return false;
}

/**
 * Merges `sourceId` into `targetId`: messages, uploaded files and sent/scheduled replies move to the
 * target; the source becomes `chiuso` with `mergedIntoId` and its open drafts are discarded (only
 * after a successful merge); both get an `unito` event. Refused: into itself, tickets of different
 * requesters (the portal would show one customer the other's conversation), a source already merged,
 * a target that was merged elsewhere (no chains), spam / unconfirmed / closed tickets. The files move
 * first and go back if the database transaction fails.
 */
export async function mergeTickets(db: Db, user: MailUser, sourceId: string, targetId: string, opts: Opts = {}): Promise<{ target: TicketRow }> {
  assertTicketStaff(db, user);
  const now = opts.now ?? new Date();
  const source = load(db, sourceId);
  const target = load(db, targetId);
  assertMergeable(db, user, source, target);
  // two merges touching the same ticket would interleave their file moves (one process: a set is enough)
  if (MERGING.has(source.id) || MERGING.has(target.id)) throw userError(ticketErrors, "mergeBusy");
  MERGING.add(source.id);
  MERGING.add(target.id);
  try {
    return await mergeLocked(db, user, source, target, now);
  } finally {
    MERGING.delete(source.id);
    MERGING.delete(target.id);
  }
}

async function mergeLocked(db: Db, user: MailUser, source: TicketRow, target: TicketRow, now: Date): Promise<{ target: TicketRow }> {
  const uploadIds = db
    .select({ attachments: ticketMessage.attachments })
    .from(ticketMessage)
    .where(eq(ticketMessage.ticketId, source.id))
    .all()
    .flatMap((r) => r.attachments.map((a) => a.id))
    .filter(isUploadId);

  // files first: `moveTicketUploads` throws (and puts back what it moved) when one cannot move
  let moved: string[];
  try {
    moved = await moveTicketUploads(source.id, target.id, uploadIds);
  } catch (e) {
    console.error("[assistenza:unisci] spostamento allegati non riuscito", e instanceof Error ? e.message : e);
    throw userError(ticketErrors, "attachmentsNotMoved");
  }
  try {
    run(db, (tx) => {
      const s = load(tx, source.id);
      const t = load(tx, target.id);
      assertMergeable(tx, user, s, t);
      tx.update(ticketMessage).set({ ticketId: t.id }).where(eq(ticketMessage.ticketId, s.id)).run();
      tx.update(mailDraft).set({ ticketId: t.id }).where(and(eq(mailDraft.ticketId, s.id), inArray(mailDraft.status, [...SENT_DRAFTS]))).run();
      // tickets merged into the source before now point at the target (no chains)
      tx.update(ticket).set({ mergedIntoId: t.id }).where(eq(ticket.mergedIntoId, s.id)).run();
      tx.update(ticket).set({ possibleDuplicateOfId: t.id }).where(and(eq(ticket.possibleDuplicateOfId, s.id), ne(ticket.id, t.id))).run();
      tx.update(ticket).set({ possibleDuplicateOfId: null }).where(and(eq(ticket.id, t.id), eq(ticket.possibleDuplicateOfId, s.id))).run();

      const latest = (a: Date | null, b: Date | null) => (a && b ? (a.getTime() >= b.getTime() ? a : b) : (a ?? b));
      const patch: Partial<typeof ticket.$inferInsert> = {
        lastCustomerAt: latest(t.lastCustomerAt, s.lastCustomerAt),
        lastStaffAt: latest(t.lastStaffAt, s.lastStaffAt),
        firstResponseAt: t.firstResponseAt ?? s.firstResponseAt,
        updatedAt: now,
      };
      if (!t.customerId && s.customerId) Object.assign(patch, { customerId: s.customerId, customerMatch: s.customerMatch });
      tx.update(ticket).set(patch).where(eq(ticket.id, t.id)).run();

      setStatus(tx, s.id, "chiuso", staffActor(user), { now });
      tx.update(ticket).set({ mergedIntoId: t.id, possibleDuplicateOfId: null, updatedAt: now }).where(eq(ticket.id, s.id)).run();
      recordEvent(tx, s.id, "unito", staffActor(user), { to: t.id, note: ticketCode(t.number) }, { now });
      recordEvent(tx, t.id, "unito", staffActor(user), { from: s.id, note: ticketCode(s.number) }, { now });
    });
  } catch (e) {
    // the database is the truth: put the files back where it still expects them
    if (moved.length) await moveTicketUploads(target.id, source.id, moved).catch((err) => console.error("[assistenza:unisci] ripristino allegati non riuscito", err));
    if (isOpenDraftConflict(e)) throw userError(ticketErrors, "mergeWaitSend");
    throw e;
  }

  // drafts still being written have nowhere to go (sent and scheduled ones moved): discard them now that the merge is done
  const open = db
    .select({ id: mailDraft.id })
    .from(mailDraft)
    .where(and(eq(mailDraft.ticketId, source.id), inArray(mailDraft.status, [...OPEN_DRAFTS])))
    .all();
  for (const d of open) {
    try {
      await discardDraft(db, user, d.id, { now });
    } catch (e) {
      console.error("[assistenza:unisci] bozza non scartata", e instanceof Error ? e.message : e);
    }
  }
  return { target: load(db, target.id) };
}

// ── Spam and blocks ──────────────────────────────────────────────────────────────────────────

/** Mailbox providers whose whole domain must never be blocked. */
export const PUBLIC_MAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "outlook.it", "hotmail.com", "hotmail.it", "live.com", "live.it", "msn.com",
  "yahoo.com", "yahoo.it", "icloud.com", "me.com", "libero.it", "virgilio.it", "tiscali.it", "alice.it", "tin.it", "email.it",
  "aruba.it", "pec.it", "fastwebnet.it", "proton.me", "protonmail.com", "gmx.com", "gmx.net", "aol.com", "mail.com",
]);

function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1).toLowerCase();
}

/** A merged ticket stays closed: spam and «non spam» would make it active again without its target. */
function assertMergedFree(db: Db, t: Pick<TicketRow, "mergedIntoId">): void {
  if (!t.mergedIntoId) return;
  const target = db.select({ number: ticket.number }).from(ticket).where(eq(ticket.id, t.mergedIntoId)).get();
  throw target ? userError(ticketErrors, "mergedInto", { code: ticketCode(target.number) }) : userError(ticketErrors, "mergedElsewhere");
}

export type SpamOptions = { block?: TicketBlockKind };

/**
 * Marks a ticket as spam (reversible with `notSpam`). `block` also blocks the sender: `email` (any
 * staff member) or `dominio` (administrators only; never a public mail provider nor the domain of a
 * mailbox of the CRM). Future web requests from a blocked sender get the usual silent success, and
 * mail from it is ignored.
 */
export function markSpam(db: Db, user: MailUser, idOrCode: string, options: SpamOptions = {}, opts: Opts = {}): TicketRow {
  assertTicketStaff(db, user);
  const now = opts.now ?? new Date();
  const block = options.block;
  if (block !== undefined && !TICKET_BLOCK_KINDS.includes(block)) throw userError(ticketErrors, "invalidBlock");
  return run(db, (tx) => {
    const t = load(tx, idOrCode);
    assertMergedFree(tx, t);
    if ((t.status === "da_confermare" || isNeverConfirmed(t)) && user.role !== "admin") throw userError(errors, "notFound");
    if (block === "dominio") {
      if (user.role !== "admin") throw userError(ticketErrors, "adminBlock");
      const domain = emailDomain(t.requesterEmail);
      const own = tx.select({ email: mailAccount.email }).from(mailAccount).all().some((a) => emailDomain(a.email) === domain);
      if (PUBLIC_MAIL_DOMAINS.has(domain) || own) throw userError(ticketErrors, "domainBlock");
    }
    if (block === "email") {
      const own = tx.select({ id: mailAccount.id }).from(mailAccount).where(sql`lower(${mailAccount.email}) = ${t.requesterEmail}`).get();
      if (own) throw userError(ticketErrors, "ownAddress");
    }
    const done = t.status === "spam" ? t : setStatus(tx, t.id, "spam", staffActor(user), { now });
    if (block) {
      tx.insert(ticketBlock)
        .values({
          id: randomUUID(),
          kind: block,
          value: block === "email" ? t.requesterEmail : emailDomain(t.requesterEmail),
          // i18n: data (stored note of the block)
          note: `Da ${ticketCode(t.number)}`,
          createdById: user.id,
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
    }
    return done;
  });
}

/** Back from spam: the ticket becomes `nuovo` again (the block, if any, stays: remove it in the settings). */
export function notSpam(db: Db, user: MailUser, idOrCode: string, opts: Opts = {}): TicketRow {
  assertTicketStaff(db, user);
  const t = load(db, idOrCode);
  assertMergedFree(db, t);
  if (t.status !== "spam") throw userError(ticketErrors, "notSpam");
  if (isNeverConfirmed(t)) {
    // a request the customer never confirmed is not for operators; and it would be deleted by the cleanup
    if (user.role !== "admin") throw userError(errors, "notFound");
    if (isUnconfirmedExpired(t, opts.now ?? new Date())) {
      throw userError(ticketErrors, "neverConfirmedExpired");
    }
  }
  return setStatus(db, t.id, "nuovo", staffActor(user), opts);
}

// ── Bulk ─────────────────────────────────────────────────────────────────────────────────────

export type BulkAction =
  | { kind: "assegna"; userId: string | null }
  | { kind: "stato"; status: TicketStatus }
  | { kind: "spam" };

export type BulkResult = { done: string[]; failed: { id: string; error: string }[]; notices: TicketNotice[] };

/** One action on many tickets, each checked and applied on its own: a failure does not stop the others. */
export function bulkUpdate(db: Db, user: MailUser, ids: string[], action: BulkAction, opts: Opts = {}): BulkResult {
  assertTicketStaff(db, user);
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw userError(ticketErrors, "selectTicket");
  if (unique.length > BULK_MAX) throw userError(errors, "bulkMax", { max: BULK_MAX });
  const out: BulkResult = { done: [], failed: [], notices: [] };
  const locale = viewerLocale(db, user.id);
  for (const id of unique) {
    try {
      if (action.kind === "spam") markSpam(db, user, id, {}, opts);
      else if (action.kind === "stato") {
        const t = load(db, id);
        assertWorkable(t, user);
        changeTicketStatus(db, user, id, action.status, opts);
      } else out.notices.push(...updateTicketFields(db, user, id, { assigneeId: action.userId }, opts).notices);
      out.done.push(id);
    } catch (e) {
      const error = e instanceof UserError ? (e.ref ? renderRef(e.ref, locale) : e.message) : tFor(errors, locale)("failed");
      out.failed.push({ id, error });
      if (!(e instanceof UserError) && !(e instanceof Error && e.name === "ZodError")) console.error("[assistenza:bulk]", e);
    }
  }
  return out;
}

// ── Counters, Oggi, customer, search ─────────────────────────────────────────────────────────

/** The navigation badge: unassigned new tickets plus my active tickets waiting for a reply. */
export function badgeCount(db: Db, user: MailUser): number {
  assertTicketStaff(db, user);
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(ticket)
    .where(
      and(
        NOT_MERGED,
        or(
          and(eq(ticket.status, "nuovo"), sql`${ticket.assigneeId} IS NULL`),
          and(ACTIVE, eq(ticket.assigneeId, user.id), NEEDS_REPLY),
        ),
      ),
    )
    .get();
  return Number(row?.n ?? 0);
}

export type TodayTickets = {
  /** Mine, waiting for my reply. */
  mine: TicketListRow[];
  /** Active, SLA at risk or overdue (mine or unassigned). */
  atRisk: TicketListRow[];
  /** New and unassigned. */
  unassigned: TicketListRow[];
  counts: { mine: number; atRisk: number; unassigned: number };
};

const TODAY_SHOWN = 4;

/** What «Oggi» shows. */
export function todayTickets(db: Db, user: MailUser, opts: Opts = {}): TodayTickets {
  assertTicketStaff(db, user);
  const now = opts.now ?? new Date();
  const settings = getSettings(db).tickets;
  const locale = viewerLocale(db, user.id);
  const rows = (where: SQL, limit: number) => selectRows(db, and(NOT_MERGED, where), orderFor("da_gestire"), limit).map((r) => toListRow(r, now, settings, locale));

  const mine = rows(and(ACTIVE, eq(ticket.assigneeId, user.id), NEEDS_REPLY)!, 100);
  const unassigned = rows(and(eq(ticket.status, "nuovo"), sql`${ticket.assigneeId} IS NULL`)!, 100);
  const atRisk = rows(and(inArray(ticket.status, ["nuovo", "in_lavorazione", "in_attesa_cliente"]), or(eq(ticket.assigneeId, user.id), sql`${ticket.assigneeId} IS NULL`))!, SLA_SCAN_MAX).filter(
    (r) => r.sla.state === "scaduto" || r.sla.state === "a_rischio",
  );
  return {
    mine: mine.slice(0, TODAY_SHOWN),
    atRisk: atRisk.slice(0, TODAY_SHOWN),
    unassigned: unassigned.slice(0, TODAY_SHOWN),
    counts: { mine: mine.length, atRisk: atRisk.length, unassigned: unassigned.length },
  };
}

export type CustomerTicket = { id: string; number: number; code: string; subject: string; status: TicketStatus; priority: TicketPriority; updatedAt: Date };

/** The latest 10 tickets of a customer (customer page). */
export function customerTickets(db: Db, user: MailUser, customerId: string): CustomerTicket[] {
  assertTicketStaff(db, user);
  return db
    .select()
    .from(ticket)
    .where(and(eq(ticket.customerId, customerId), NOT_MERGED, ne(ticket.status, "da_confermare"), ne(ticket.status, "spam")))
    .orderBy(desc(ticket.updatedAt))
    .limit(10)
    .all()
    .map((t) => ({ id: t.id, number: t.number, code: ticketCode(t.number), subject: t.subject, status: t.status, priority: t.priority as TicketPriority, updatedAt: t.updatedAt }));
}

export type TicketSearchHit = { id: string; number: number; code: string; subject: string; status: TicketStatus; requester: string };

/** Global search: by code or subject (and requester). */
export function searchTickets(db: Db, user: MailUser, rawQ: string, limit = 5): TicketSearchHit[] {
  assertTicketStaff(db, user);
  const q = rawQ.trim().slice(0, 100);
  if (q.length < 2) return [];
  const pattern = `%${escapeLike(q)}%`;
  const number = parseTicketCode(q) ?? (/^\d{4,9}$/.test(q) ? Number(q) : null);
  const where = or(
    number !== null ? eq(ticket.number, number) : undefined,
    sql`${ticket.subject} LIKE ${pattern} ESCAPE '\\'`,
    sql`${ticket.requesterName} LIKE ${pattern} ESCAPE '\\'`,
    sql`${ticket.requesterEmail} LIKE ${pattern} ESCAPE '\\'`,
  );
  return db
    .select()
    .from(ticket)
    .where(and(where, NOT_MERGED, ne(ticket.status, "da_confermare"), ne(ticket.status, "spam")))
    .orderBy(desc(ticket.updatedAt))
    .limit(limit)
    .all()
    .map((t) => ({ id: t.id, number: t.number, code: ticketCode(t.number), subject: t.subject, status: t.status, requester: t.requesterName }));
}

// ── Task ─────────────────────────────────────────────────────────────────────────────────────

/**
 * «Crea attività»: a to-do for the user, titled with the ticket code and subject, linked to the
 * ticket's project when it is open (a task of a closed project is refused by the tasks module, so
 * then it is a free reminder).
 */
export function createTicketTask(db: Db, user: MailUser, idOrCode: string, deps: Deps): Task {
  assertTicketStaff(db, user);
  const t = load(db, idOrCode);
  assertConfirmed(t, user);
  const title = `${ticketCode(t.number)} · ${t.subject}`.slice(0, 200);
  const withJob = { title, jobId: t.jobId, assigneeId: user.id };
  try {
    return addTask(db, withJob, user.id, deps);
  } catch (e) {
    if (t.jobId && e instanceof UserError) return addTask(db, { title, assigneeId: user.id }, user.id, deps);
    throw e;
  }
}

// ── Canned responses (read by staff, written by administrators) ──────────────────────────────

export type CannedRow = typeof ticketCanned.$inferSelect;

/** In display order. Every staff member reads them (the composer inserts them). */
export function listCanned(db: Db, user: MailUser): CannedRow[] {
  assertTicketStaff(db, user);
  return db.select().from(ticketCanned).orderBy(asc(ticketCanned.sortOrder), asc(ticketCanned.createdAt)).all();
}

export function createCanned(db: Db, user: MailUser, input: unknown, opts: Opts = {}): CannedRow {
  assertMailAdmin(user);
  const data: CannedResponseInput = cannedResponseSchema.parse(input);
  const now = opts.now ?? new Date();
  const last = db.select({ n: sql<number>`coalesce(max(${ticketCanned.sortOrder}), -1)` }).from(ticketCanned).get();
  return db
    .insert(ticketCanned)
    .values({ id: randomUUID(), ...data, sortOrder: Number(last?.n ?? -1) + 1, createdAt: now, updatedAt: now })
    .returning()
    .get();
}

export function updateCanned(db: Db, user: MailUser, id: string, input: unknown, opts: Opts = {}): CannedRow {
  assertMailAdmin(user);
  const data = cannedResponseSchema.parse(input);
  const row = db.update(ticketCanned).set({ ...data, updatedAt: opts.now ?? new Date() }).where(eq(ticketCanned.id, id)).returning().get();
  if (!row) throw userError(ticketErrors, "replyMissing");
  return row;
}

export function deleteCanned(db: Db, user: MailUser, id: string): void {
  assertMailAdmin(user);
  db.delete(ticketCanned).where(eq(ticketCanned.id, id)).run();
}

/** `ids` is the whole list in the new order; unknown ids are an error, missing ones go last. */
export function reorderCanned(db: Db, user: MailUser, ids: string[]): void {
  assertMailAdmin(user);
  const known = new Set(db.select({ id: ticketCanned.id }).from(ticketCanned).all().map((r) => r.id));
  if (new Set(ids).size !== ids.length || ids.some((i) => !known.has(i))) throw userError(ticketErrors, "invalidList");
  run(db, (tx) => {
    ids.forEach((id, i) => tx.update(ticketCanned).set({ sortOrder: i }).where(eq(ticketCanned.id, id)).run());
    const rest = [...known].filter((id) => !ids.includes(id));
    rest.forEach((id, i) => tx.update(ticketCanned).set({ sortOrder: ids.length + i }).where(eq(ticketCanned.id, id)).run());
  });
}

// ── Blocked senders (administrators) ─────────────────────────────────────────────────────────

export type BlockRow = typeof ticketBlock.$inferSelect;

export function listBlocks(db: Db, user: MailUser): BlockRow[] {
  assertMailAdmin(user);
  return db.select().from(ticketBlock).orderBy(desc(ticketBlock.createdAt)).all();
}

export function addBlock(db: Db, user: MailUser, input: unknown, opts: Opts = {}): BlockRow {
  assertMailAdmin(user);
  const data = blockSchema.parse(input);
  if (data.kind === "dominio" && PUBLIC_MAIL_DOMAINS.has(data.value)) throw userError(ticketErrors, "domainAddresses");
  const row = db
    .insert(ticketBlock)
    .values({ id: randomUUID(), ...data, createdById: user.id, createdAt: opts.now ?? new Date() })
    .onConflictDoNothing()
    .returning()
    .get();
  if (!row) throw userError(ticketErrors, "alreadyBlocked");
  return row;
}

export function removeBlock(db: Db, user: MailUser, id: string): void {
  assertMailAdmin(user);
  db.delete(ticketBlock).where(eq(ticketBlock.id, id)).run();
}

// ── Uploads (download route) ─────────────────────────────────────────────────────────────────

/**
 * The upload `fileId` of ticket `ticketId`, only when it is listed in one of that ticket's messages
 * (so a file id of another ticket, or a stray file on disk, is never served). Null when unknown.
 */
export function findTicketUpload(db: Db, user: MailUser, ticketId: string, fileId: string): TicketUpload | null {
  assertTicketStaff(db, user);
  if (!isUploadId(ticketId) || !isUploadId(fileId)) return null;
  const rows = db
    .select({ attachments: ticketMessage.attachments })
    .from(ticketMessage)
    .where(eq(ticketMessage.ticketId, ticketId))
    .all();
  for (const r of rows) {
    const hit = r.attachments.find((a) => a.id.toLowerCase() === fileId.toLowerCase());
    if (hit) return hit;
  }
  return null;
}
