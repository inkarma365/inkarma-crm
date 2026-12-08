/**
 * Staff replies of the «Assistenza» module (docs/assistenza/DESIGN.md «Risposte dello staff»). A reply
 * to the customer is an ordinary Posta draft of the support mailbox with `mail_draft.ticketId` set:
 * approved with `approveDraft`, sent by the Posta's worker, never by this module. SERVER ONLY.
 *
 * - `openReplyDraft`: the one open draft of a ticket (gets it or creates it, with the portal footer).
 * - `sendTicketReply`: approval + the `ticket_message` row + assignment + the status chosen by the
 *   sender. `lastStaffAt`/`firstResponseAt` wait for the actual send (`reconcileTicketDrafts`).
 * - `cancelTicketReply` / `retryTicketReply`: the Posta's undo and retry, checked against the ticket.
 * - `reconcileTicketDrafts`: worker; idempotent; also covers a draft approved from the Posta.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, like, lt, notInArray, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailDraft, mailMessage, setting, ticket, ticketMessage, user as userTable } from "@/db/schema";
import type { Address, DraftStatus } from "@/domain/mail/types";
import { ticketCode, ticketPortalUrl, ticketSubject } from "@/domain/tickets/code";
import { canTransition, isActive, transitionPatch } from "@/domain/tickets/status";
import { slaDueDates } from "@/domain/tickets/sla";
import type { Locale } from "@/i18n/locales";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import errors from "@/i18n/messages/ticketsrv-errors";
import { tFor } from "@/i18n/translate";
import { userError } from "@/server/errors";
import { publicBaseUrl } from "@/server/deps";
import type { MailUser } from "@/server/mail/access";
import {
  approveDraft,
  cancelSend,
  createDraft,
  getDraft,
  retrySend,
  type DraftRow,
  type DraftView,
} from "@/server/mail/drafts";
import { getSettings } from "@/server/settings";
import {
  assertTicketStaff,
  assignTicket,
  findTicket,
  recordEvent,
  setStatus,
  ticketConfig,
  type TicketRow,
} from "./core";

export type ReplyOpts = { now?: Date; baseUrl?: string };
export type ReplyAfter = "attesa" | "lavorazione" | "risolto";

/** Drafts that count as «the open reply» of a ticket (everything the Posta calls open). */
const OPEN_STATUSES = ["generazione", "bozza", "da_approvare", "errore", "programmata", "in_invio"] as const satisfies readonly DraftStatus[];
/** Drafts whose reply is part of the conversation (approved or sent). */
const APPROVED_STATUSES = ["programmata", "in_invio", "inviata"] as const satisfies readonly DraftStatus[];

const AFTER_STATUS = { attesa: "in_attesa_cliente", lavorazione: "in_lavorazione", risolto: "risolto" } as const;

// ── Footer ───────────────────────────────────────────────────────────────────────────────────

/** The fixed block at the bottom of every reply: code and link to the portal. */
export function ticketReplyFooter(t: Pick<TicketRow, "number" | "publicToken">, baseUrl: string = publicBaseUrl()): string {
  return `—\nRichiesta ${ticketCode(t.number)} · può seguirla e risponderci qui: ${ticketPortalUrl(baseUrl, t.publicToken)}`;
}

const FOOTER_RE = /(?:\n|^)—\nRichiesta T-\d{4,9} · [^\n]*\s*$/;

/** The body without the fixed footer (what the conversation shows). */
export function stripReplyFooter(body: string): string {
  return body.replace(FOOTER_RE, "").trim();
}

// ── Lookups ──────────────────────────────────────────────────────────────────────────────────

function mustFind(db: Db, idOrCode: string): TicketRow {
  const t = findTicket(db, idOrCode);
  if (!t) throw userError(errors, "notFound");
  return t;
}

function supportAccountId(db: Db): string {
  const { account } = ticketConfig(db);
  if (!account) throw userError(errors, "notConfigured");
  return account.id;
}

function canReplyTo(t: TicketRow): void {
  if (t.status === "da_confermare") throw userError(errors, "unconfirmed");
  if (t.status === "spam") throw userError(errors, "isSpam");
  if (t.mergedIntoId) throw userError(errors, "isMerged");
}

/** The open reply draft of a ticket (newest), if any. */
export function findOpenReplyDraft(db: Db, ticketId: string): DraftRow | null {
  return (
    db
      .select()
      .from(mailDraft)
      .where(and(eq(mailDraft.ticketId, ticketId), inArray(mailDraft.status, [...OPEN_STATUSES])))
      .orderBy(desc(mailDraft.createdAt))
      .get() ?? null
  );
}

/**
 * A draft of this ticket in the support mailbox, or «Bozza non trovata»: a draft of another ticket,
 * of another mailbox or one that does not exist all answer the same. Also checks the user's access.
 */
export function assertTicketDraft(db: Db, user: MailUser, ticketId: string, draftId: string): DraftRow {
  assertTicketStaff(db, user);
  const t = mustFind(db, ticketId);
  const row = db.select().from(mailDraft).where(eq(mailDraft.id, draftId)).get();
  if (!row || row.ticketId !== t.id || row.accountId !== getSettings(db).tickets.accountId) throw userError(mailErrors, "drafts.notFound");
  return row;
}

// ── Opening ──────────────────────────────────────────────────────────────────────────────────

/**
 * The open reply draft of the ticket, or a new one: from the support mailbox, to the requester,
 * `Re: [T-n] subject`, answering the customer's latest email still in the Posta (else a new
 * message), the body empty but for the portal footer. At most one open draft per ticket.
 * `blank` (the AI) leaves the body empty: the footer is added when the text is written.
 */
export function openReplyDraft(db: Db, user: MailUser, ticketId: string, opts: ReplyOpts & { blank?: boolean } = {}): DraftView {
  assertTicketStaff(db, user);
  const t = mustFind(db, ticketId);
  canReplyTo(t);
  const existing = findOpenReplyDraft(db, t.id);
  if (existing) return getDraft(db, user, existing.id);
  const accountId = supportAccountId(db);

  const last = db
    .select({ id: mailMessage.id })
    .from(ticketMessage)
    .innerJoin(mailMessage, eq(mailMessage.id, ticketMessage.mailMessageId))
    .where(and(eq(ticketMessage.ticketId, t.id), eq(ticketMessage.kind, "cliente"), eq(mailMessage.accountId, accountId)))
    .orderBy(desc(ticketMessage.createdAt))
    .limit(1)
    .get();
  const to: Address[] = [{ name: t.requesterName, address: t.requesterEmail }];
  const now = opts.now ?? new Date();
  try {
    return createReplyDraft(db, user, t, { accountId, last, to, now, opts });
  } catch (e) {
    // two concurrent requests: the partial unique index `mail_draft_ticket_open_uq` let one win
    if (isUniqueViolation(e)) {
      const winner = findOpenReplyDraft(db, t.id);
      if (winner) return getDraft(db, user, winner.id);
    }
    throw e;
  }
}

function isUniqueViolation(e: unknown): boolean {
  for (let c: unknown = e; c instanceof Error; c = (c as { cause?: unknown }).cause) {
    if (/UNIQUE constraint failed/i.test(c.message)) return true;
  }
  return false;
}

function createReplyDraft(
  db: Db,
  user: MailUser,
  t: TicketRow,
  a: { accountId: string; last: { id: string } | undefined; to: Address[]; now: Date; opts: ReplyOpts & { blank?: boolean } },
): DraftView {
  const { accountId, last, to, now, opts } = a;
  return db.transaction((tx) => {
    const d = tx as unknown as Db;
    // re-check inside the transaction (SQLite serializes writers)
    const again = findOpenReplyDraft(d, t.id);
    if (again) return getDraft(d, user, again.id);
    const created = createDraft(
      d,
      user,
      {
        accountId,
        kind: last ? "risposta" : "nuova",
        replyToMessageId: last?.id ?? null,
        to,
        cc: [],
        bcc: [],
        subject: ticketSubject(t.number, t.subject).slice(0, 998),
        body: opts.blank ? "" : `\n\n${ticketReplyFooter(t, opts.baseUrl)}`,
      },
      { now },
    );
    d.update(mailDraft).set({ ticketId: t.id }).where(eq(mailDraft.id, created.id)).run();
    return getDraft(d, user, created.id);
  });
}

// ── Sending ──────────────────────────────────────────────────────────────────────────────────

type ReplyMeta = { from: string; to: string };
const metaKey = (draftId: string) => `ticket_reply:${draftId}`;

// i18n: customer-facing (the author shown in the portal)
function authorNameOf(db: Db, userId: string | null): string {
  if (!userId) return "Assistenza";
  return db.select({ name: userTable.name }).from(userTable).where(eq(userTable.id, userId)).get()?.name ?? "Assistenza";
}

/** Inserts (or refreshes, after an undo and a new approval) the `staff` message of a draft. */
function upsertReplyMessage(db: Db, t: Pick<TicketRow, "id">, draft: DraftRow, userId: string | null, now: Date): void {
  const body = stripReplyFooter(draft.body);
  db.insert(ticketMessage)
    .values({
      id: randomUUID(),
      ticketId: t.id,
      kind: "staff",
      source: "crm",
      authorUserId: userId,
      authorName: authorNameOf(db, userId),
      body,
      mailDraftId: draft.id,
      createdAt: now,
    })
    .onConflictDoUpdate({ target: ticketMessage.mailDraftId, set: { body, authorUserId: userId, authorName: authorNameOf(db, userId), createdAt: now } })
    .run();
}

/**
 * «Invia»: approves the draft (the Posta's undo window applies), records the `staff` message
 * (idempotent on the draft), assigns the ticket to the sender when nobody has it and applies the
 * status chosen (`attesa` is the default of the desk). Returns the draft (`programmata`) and the ticket.
 */
export function sendTicketReply(
  db: Db,
  user: MailUser,
  input: { ticketId: string; draftId: string; version: number; after: ReplyAfter },
  opts: ReplyOpts = {},
): { draft: DraftView; ticket: TicketRow } {
  const now = opts.now ?? new Date();
  const row = assertTicketDraft(db, user, input.ticketId, input.draftId);
  const t0 = mustFind(db, input.ticketId);
  canReplyTo(t0);
  if (!(input.after in AFTER_STATUS)) throw userError(errors, "invalidAfter");
  if (!stripReplyFooter(row.body)) throw userError(errors, "replyEmpty");
  const actor = { kind: "staff" as const, userId: user.id };

  return db.transaction((tx) => {
    const d = tx as unknown as Db;
    const draft = approveDraft(d, user, input.draftId, input.version, { now });
    const approved = d.select().from(mailDraft).where(eq(mailDraft.id, input.draftId)).get()!;
    upsertReplyMessage(d, t0, approved, user.id, now);

    let t = mustFind(d, t0.id);
    if (!t.assigneeId) t = assignTicket(d, t.id, user.id, actor, { now });
    const target = AFTER_STATUS[input.after];
    const from = t.status;
    if (t.status !== target && canTransition(t.status, target, "staff")) t = setStatus(d, t.id, target, actor, { now });
    if (t.status !== from) {
      const meta: ReplyMeta = { from, to: t.status };
      d.insert(setting).values({ key: metaKey(input.draftId), value: meta }).onConflictDoUpdate({ target: setting.key, set: { value: meta } }).run();
    }
    return { draft, ticket: t };
  });
}

/** Puts a ticket back to the status it had before a reply that was then cancelled (best effort). */
function revertStatus(db: Db, t: TicketRow, to: TicketRow["status"], now: Date): void {
  const settings = getSettings(db).tickets;
  const patch: Partial<typeof ticket.$inferInsert> = transitionPatch(t, to, "staff", now, settings);
  if ((t.status === "risolto" || t.status === "chiuso") && isActive(to)) {
    patch.resolutionDueAt = slaDueDates(t.priority, now, settings).resolutionDueAt;
    patch.slaWarnedAt = null;
    patch.slaBreachedAt = null;
  }
  db.update(ticket).set(patch).where(eq(ticket.id, t.id)).run();
  recordEvent(db, t.id, "stato", { kind: "staff" }, { from: t.status, to, note: "invio annullato" }, { now });
}

/**
 * «Annulla invio» during the undo window: the draft goes back to the composer (`bozza`), its message
 * is hidden from the conversation until approved again, and the status the reply had set is undone
 * when nothing else changed it meanwhile.
 */
export function cancelTicketReply(db: Db, user: MailUser, ticketId: string, draftId: string, opts: ReplyOpts = {}): DraftView {
  const now = opts.now ?? new Date();
  assertTicketDraft(db, user, ticketId, draftId);
  return db.transaction((tx) => {
    const d = tx as unknown as Db;
    const draft = cancelSend(d, user, draftId, { now });
    const meta = d.select().from(setting).where(eq(setting.key, metaKey(draftId))).get()?.value as ReplyMeta | undefined;
    if (meta) {
      const t = mustFind(d, ticketId);
      if (t.status === meta.to) revertStatus(d, t, meta.from as TicketRow["status"], now);
      d.delete(setting).where(eq(setting.key, metaKey(draftId))).run();
    }
    return draft;
  });
}

/** «Riprova» after a failed send. */
export function retryTicketReply(db: Db, user: MailUser, ticketId: string, draftId: string, opts: ReplyOpts = {}): DraftView {
  assertTicketDraft(db, user, ticketId, draftId);
  return retrySend(db, user, draftId, { now: opts.now ?? new Date() });
}

// ── Status of a reply, for the timeline ──────────────────────────────────────────────────────

export type TicketReplyState = "programmata" | "in_invio" | "inviata" | "errore" | "nascosta";

/**
 * What the timeline shows for a `staff` message from the status of its draft: «Invio tra…» with
 * Annulla, «In invio», «Inviata», «Invio non riuscito» with Riprova, or nothing (`visible` false) when the
 * draft went back to the composer or was thrown away. A message whose draft is gone counts as sent.
 */
export function ticketReplyStatus(draftStatus: DraftStatus | null, locale: Locale = "it"): { state: TicketReplyState; label: string; visible: boolean } {
  const t = tFor(errors, locale);
  switch (draftStatus) {
    case "programmata":
      return { state: "programmata", label: t("reply.scheduled"), visible: true };
    case "in_invio":
      return { state: "in_invio", label: t("reply.sending"), visible: true };
    case "errore":
      return { state: "errore", label: t("reply.failed"), visible: true };
    case "inviata":
    case null:
      return { state: "inviata", label: t("reply.sent"), visible: true };
    default:
      return { state: "nascosta", label: "", visible: false };
  }
}

// ── Reconciliation (worker) ──────────────────────────────────────────────────────────────────

const BATCH = 100;

/**
 * Removes the `ticket_reply:<draftId>` rows whose draft is gone or in a final state (`inviata`,
 * `scartata`, ...). One cheap statement. Returns the number of rows removed.
 */
function cleanReplyMeta(db: Db): number {
  const live = db.select({ id: mailDraft.id }).from(mailDraft).where(inArray(mailDraft.status, [...OPEN_STATUSES]));
  const stale = db
    .select({ key: setting.key })
    .from(setting)
    .where(and(like(setting.key, "ticket_reply:%"), notInArray(sql`substr(${setting.key}, 14)`, live)))
    .all();
  if (!stale.length) return 0;
  db.delete(setting).where(inArray(setting.key, stale.map((r) => r.key))).run();
  return stale.length;
}

/**
 * Brings the tickets in line with their drafts, idempotently: an approved or sent draft without a
 * `ticket_message` (approved from the Posta's «Da approvare») gets one; a `inviata` draft sets
 * `lastStaffAt`, `firstResponseAt` (when empty) and the `email_inviata` event, once. Returns the
 * number of changes.
 */
export function reconcileTicketDrafts(db: Db, now: Date): number {
  let changes = 0;
  changes += cleanReplyMeta(db);

  const missing = db
    .select({ draft: mailDraft })
    .from(mailDraft)
    .innerJoin(ticket, eq(ticket.id, mailDraft.ticketId))
    .leftJoin(ticketMessage, eq(ticketMessage.mailDraftId, mailDraft.id))
    .where(and(inArray(mailDraft.status, [...APPROVED_STATUSES]), isNotNull(mailDraft.approvedById), isNull(ticketMessage.id)))
    .orderBy(asc(mailDraft.createdAt))
    .limit(BATCH)
    .all();
  for (const { draft } of missing) {
    upsertReplyMessage(db, { id: draft.ticketId! }, draft, draft.approvedById, draft.approvedAt ?? now);
    changes++;
  }

  const sent = db
    .select({ draft: mailDraft, ticket })
    .from(mailDraft)
    .innerJoin(ticket, eq(ticket.id, mailDraft.ticketId))
    .where(and(eq(mailDraft.status, "inviata"), isNotNull(mailDraft.sentAt), or(isNull(ticket.lastStaffAt), lt(ticket.lastStaffAt, mailDraft.sentAt))))
    .orderBy(asc(mailDraft.sentAt))
    .limit(BATCH)
    .all();
  for (const { draft, ticket: t } of sent) {
    const sentAt = draft.sentAt!;
    // an earlier draft of the same batch may already have moved the ticket past this one
    const fresh = db.select({ lastStaffAt: ticket.lastStaffAt, firstResponseAt: ticket.firstResponseAt }).from(ticket).where(eq(ticket.id, t.id)).get();
    if (fresh?.lastStaffAt && fresh.lastStaffAt.getTime() >= sentAt.getTime()) continue;
    db.transaction((tx) => {
      const d = tx as unknown as Db;
      d.update(ticket)
        .set({
          lastStaffAt: sentAt,
          firstResponseAt: fresh?.firstResponseAt ?? sentAt,
          // the first-response deadline is met: warning/breach flags must not hide the resolution's ones
          ...(fresh?.firstResponseAt ? {} : { slaWarnedAt: null, slaBreachedAt: null }),
          updatedAt: now,
        })
        .where(eq(ticket.id, t.id))
        .run();
      d.delete(setting).where(eq(setting.key, metaKey(draft.id))).run();
      recordEvent(d, t.id, "email_inviata", { kind: "staff", userId: draft.approvedById }, { note: "risposta", to: t.requesterEmail }, { now });
    });
    changes++;
  }
  return changes;
}
