/**
 * Email → ticket (docs/assistenza/DESIGN.md «Ingresso via email»). Run by the worker over the INBOX of
 * the support mailbox: every message is examined once (`ticket_mail_link`), then either added to the
 * ticket it belongs to, or it opens a new ticket, or it is ignored with a reason. SERVER ONLY.
 *
 * What the sync stores about a message is all this module knows: `isAutomated` (Auto-Submitted and
 * similar headers), `isBulk`, `spamScore`, `auth`, the Posta category and the sender. Automatic mail is
 * also recognised by the sender's address (`no-reply`, `mailer-daemon`, …).
 */
import { and, asc, desc, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailDraft, mailFolder, mailMessage, ticket, ticketMailLink, ticketMessage } from "@/db/schema";
import { isEmailAddress, normalizeEmail } from "@/domain/mail/addresses";
import { SPAM_CERTAIN_SCORE } from "@/domain/mail/heuristics";
import { stripQuotedText } from "@/domain/mail/text";
import { ancestorIds } from "@/domain/mail/thread";
import { ticketBaseSubject, ticketCode } from "@/domain/tickets/code";
import { matchTicket, type MatchTicket, type TicketMatch } from "@/domain/tickets/match";
import { ackUnsafe } from "@/domain/mail/heuristics";
import { isAutomatedAddress } from "@/domain/tickets/text";
import type { SendPush } from "@/server/push";
import { isBlocked } from "./antibot";
import { addCustomerMessage, activationNotices, createTicket, notifyTicket, resolveMerged, ticketConfig, type TicketNotice, type TicketRow } from "./core";

export type IntakeDeps = { now: () => Date; sendPush?: SendPush };
export type IntakeOpts = { limit?: number };

const DEFAULT_LIMIT = 50;
/** A claim `in_corso` older than this belongs to a process that died. */
export const INTAKE_CLAIM_MS = 10 * 60_000;
/** Mail whose Posta triage is not over yet is taken after this long anyway. */
const TRIAGE_GRACE_MS = 3 * 60_000;
/** Without `intakeSince` only replies to existing tickets are looked for, and only this far back. */
const LINK_ONLY_DAYS = 14;
const BODY_MAX = 50_000;
const NO_TEXT = "(messaggio senza testo: aprilo nella Posta)";
/** Posta categories that never open a ticket. */
const IGNORED_CATEGORIES = new Set(["spam", "phishing", "newsletter", "promozione", "notifica"]);

type Message = typeof mailMessage.$inferSelect;

// ── Deciding ─────────────────────────────────────────────────────────────────────────────────

// i18n: data (stored in `ticket_mail_link.reason`)
/** Senders that must never be answered or turned into a ticket, whatever the subject says. */
function senderReason(db: Db, m: Message, own: Set<string>): string | null {
  const from = normalizeEmail(m.fromAddress);
  if (!from || !isEmailAddress(from)) return "mittente non valido";
  if (own.has(from)) return "mittente: una casella del CRM";
  if (isAutomatedAddress(from)) return "mittente automatico";
  if (isBlocked(db, from)) return "mittente bloccato";
  if (m.isAutomated) return "automatico";
  if (m.isBulk) return "invio massivo";
  if (m.spamScore !== null && m.spamScore >= SPAM_CERTAIN_SCORE) return "spam certo per il server";
  return null;
}

// i18n: data (stored in `ticket_mail_link.reason`)
/** Extra reasons that only stop a NEW ticket (a reply to an existing one is still welcome). */
function newTicketReason(m: Message): string | null {
  if (m.category && IGNORED_CATEGORIES.has(m.category)) return `categoria della Posta: ${m.category}`;
  return null;
}

// ── Matching ─────────────────────────────────────────────────────────────────────────────────

/**
 * Addresses seen in the ticket's conversation besides the requester: senders and Cc of the messages
 * that did NOT come from a stranger (a `foreignSender` message never makes its sender a participant).
 */
function participantsOf(db: Db, ticketId: string): string[] {
  const rows = db
    .select({ from: mailMessage.fromAddress, cc: mailMessage.cc })
    .from(ticketMessage)
    .innerJoin(mailMessage, eq(mailMessage.id, ticketMessage.mailMessageId))
    .where(and(eq(ticketMessage.ticketId, ticketId), eq(ticketMessage.foreignSender, false)))
    .all();
  const out = new Set<string>();
  for (const r of rows) {
    out.add(normalizeEmail(r.from));
    for (const c of r.cc) out.add(normalizeEmail(c.address));
  }
  return [...out].filter(Boolean);
}

function toMatch(db: Db, t: TicketRow): MatchTicket {
  const r = resolveMerged(db, t);
  return { id: r.id, number: r.number, requesterEmail: r.requesterEmail, participants: participantsOf(db, r.id) };
}

/** The ticket this message belongs to (tag, References/In-Reply-To, Posta thread), following merges. */
export function findTicketFor(db: Db, m: Message): TicketMatch | null {
  const byNumber = new Map<number, MatchTicket>();
  const byMessageId = new Map<string, MatchTicket>();
  const byThreadId = new Map<string, MatchTicket>();
  const tagNumber = /\[T-(\d{4,9})\]/.exec(m.subject)?.[1];
  if (tagNumber) {
    const t = db.select().from(ticket).where(eq(ticket.number, Number(tagNumber))).get();
    if (t) byNumber.set(t.number, toMatch(db, t));
  }
  const ids = ancestorIds(m.inReplyTo, m.references);
  if (ids.length) {
    const linked = db
      .select({ t: ticket, emailMessageId: ticketMessage.emailMessageId })
      .from(ticketMessage)
      .innerJoin(ticket, eq(ticket.id, ticketMessage.ticketId))
      .where(inArray(ticketMessage.emailMessageId, ids))
      .all();
    for (const r of linked) if (r.emailMessageId && !byMessageId.has(r.emailMessageId)) byMessageId.set(r.emailMessageId, toMatch(db, r.t));
    const sent = db
      .select({ t: ticket, sentMessageId: mailDraft.sentMessageId })
      .from(mailDraft)
      .innerJoin(ticket, eq(ticket.id, mailDraft.ticketId))
      .where(inArray(mailDraft.sentMessageId, ids))
      .all();
    for (const r of sent) if (r.sentMessageId && !byMessageId.has(r.sentMessageId)) byMessageId.set(r.sentMessageId, toMatch(db, r.t));
  }
  const linkedInThread = db
    .select({ t: ticket })
    .from(ticketMessage)
    .innerJoin(mailMessage, eq(mailMessage.id, ticketMessage.mailMessageId))
    .innerJoin(ticket, eq(ticket.id, ticketMessage.ticketId))
    .where(and(eq(mailMessage.threadId, m.threadId), eq(mailMessage.accountId, m.accountId)))
    .orderBy(desc(ticketMessage.createdAt))
    .limit(1)
    .get();
  const sentInThread = linkedInThread
    ? null
    : db
        .select({ t: ticket })
        .from(mailDraft)
        .innerJoin(ticket, eq(ticket.id, mailDraft.ticketId))
        .where(and(eq(mailDraft.threadId, m.threadId), eq(mailDraft.accountId, m.accountId), inArray(mailDraft.status, ["programmata", "in_invio", "inviata"])))
        .orderBy(desc(mailDraft.createdAt))
        .limit(1)
        .get();
  const owner = linkedInThread?.t ?? sentInThread?.t;
  if (owner) byThreadId.set(m.threadId, toMatch(db, owner));
  return matchTicket(
    { subject: m.subject, inReplyTo: m.inReplyTo, references: m.references, threadId: m.threadId, senderEmail: m.fromAddress },
    { byNumber, byMessageId, byThreadId },
  );
}

// ── One message ──────────────────────────────────────────────────────────────────────────────

function bodyOf(m: Message): string {
  const text = m.bodyText?.replace(/\r\n?/g, "\n").trim();
  let body = text ? stripQuotedText(text) || text : NO_TEXT;
  const files = m.attachments.filter((a) => !a.inline).map((a) => a.filename);
  if (files.length) body += `\n\n[Allegati nell'email: ${files.join(", ")} — apri il messaggio nella Posta]`;
  return body.length > BODY_MAX ? body.slice(0, BODY_MAX) : body;
}

function requesterName(m: Message): string {
  return (m.fromName.trim() || normalizeEmail(m.fromAddress).split("@")[0]).slice(0, 100);
}

type Outcome = { outcome: "collegato" | "creato" | "ignorato"; ticketId: string | null; reason: string | null; notices: TicketNotice[] };

const ignored = (reason: string): Outcome => ({ outcome: "ignorato", ticketId: null, reason, notices: [] });

/** The writes for one message, in one transaction with the final `ticket_mail_link` update. */
function examine(db: Db, m: Message, ctx: { own: Set<string>; canCreate: boolean }, now: Date): Outcome {
  const notSender = senderReason(db, m, ctx.own);
  if (notSender) return ignored(notSender);

  // the same Message-ID downloaded again (e.g. a changed `uidValidity`): never twice
  if (m.messageId) {
    const seen = db
      .select({ ticketId: ticketMessage.ticketId })
      .from(ticketMessage)
      .where(eq(ticketMessage.emailMessageId, m.messageId))
      .limit(1)
      .get();
    if (seen) return { outcome: "collegato", ticketId: seen.ticketId, reason: "già registrato", notices: [] };
  }

  const found = findTicketFor(db, m);
  if (found) {
    const done = addCustomerMessage(
      db,
      found.ticket.id,
      {
        body: bodyOf(m),
        source: "email",
        authorName: found.foreignSender ? m.fromName.trim() || normalizeEmail(m.fromAddress) : undefined,
        mailMessageId: m.id,
        emailMessageId: m.messageId,
        foreignSender: found.foreignSender,
      },
      { now },
    );
    const notices: TicketNotice[] = done.createdNew ? activationNotices(done.ticket) : [{ kind: "messaggio", ticketId: done.ticket.id }];
    return {
      outcome: done.createdNew ? "creato" : "collegato",
      ticketId: done.ticket.id,
      reason: done.createdNew ? `continua ${ticketCode(found.ticket.number)}` : found.via,
      notices,
    };
  }

  if (!ctx.canCreate) return ignored("ingresso email disattivato");
  const why = newTicketReason(m);
  if (why) return ignored(why);

  const created = createTicket(
    db,
    {
      channel: "email",
      status: "nuovo",
      subject: (ticketBaseSubject(m.subject) || "(senza oggetto)").slice(0, 200),
      requesterName: requesterName(m),
      requesterEmail: normalizeEmail(m.fromAddress),
      body: bodyOf(m),
      mailMessageId: m.id,
      emailMessageId: m.messageId,
      // a sender that fails SPF/DMARC may be forged: never send it an acknowledgement
      skipAck: !!m.auth && ackUnsafe(m.auth),
    },
    { now },
  );
  return { outcome: "creato", ticketId: created.ticket.id, reason: null, notices: activationNotices(created.ticket) };
}

/** Takes the message for this process: a new link row, or a stale `in_corso` one. */
function claim(db: Db, id: string, now: Date): boolean {
  const inserted = db
    .insert(ticketMailLink)
    .values({ mailMessageId: id, outcome: "in_corso", processedAt: now })
    .onConflictDoNothing()
    .run().changes;
  if (Number(inserted) === 1) return true;
  const stale = db
    .update(ticketMailLink)
    .set({ processedAt: now })
    .where(and(eq(ticketMailLink.mailMessageId, id), eq(ticketMailLink.outcome, "in_corso"), lt(ticketMailLink.processedAt, new Date(now.getTime() - INTAKE_CLAIM_MS))))
    .run().changes;
  return Number(stale) === 1;
}

/**
 * One pass over the support mailbox's INBOX: messages received after `intakeSince`, not yet examined
 * (or whose claim went stale), once the Posta triage is over or three minutes have passed. At most
 * `limit` (50) per pass, oldest first. Returns how many messages were examined.
 */
export async function processSupportInbox(db: Db, deps: IntakeDeps, opts: IntakeOpts = {}): Promise<number> {
  const { settings, account, ready } = ticketConfig(db);
  if (!ready || !account) return 0;
  const now = deps.now();
  const canCreate = settings.emailIntake && !!settings.intakeSince;
  const since = settings.intakeSince ? new Date(settings.intakeSince) : new Date(now.getTime() - LINK_ONLY_DAYS * 86_400_000);
  if (Number.isNaN(since.getTime())) return 0;

  const rows = db
    .select({ m: mailMessage })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .leftJoin(ticketMailLink, eq(ticketMailLink.mailMessageId, mailMessage.id))
    .where(
      and(
        eq(mailMessage.accountId, account.id),
        eq(mailFolder.specialUse, "inbox"),
        eq(mailMessage.draft, false),
        gt(mailMessage.receivedAt, since),
        or(isNull(ticketMailLink.mailMessageId), and(eq(ticketMailLink.outcome, "in_corso"), lt(ticketMailLink.processedAt, new Date(now.getTime() - INTAKE_CLAIM_MS)))),
        or(inArray(mailMessage.triageStatus, ["fatto", "saltato", "errore"]), lt(mailMessage.receivedAt, new Date(now.getTime() - TRIAGE_GRACE_MS))),
      ),
    )
    .orderBy(asc(mailMessage.receivedAt))
    .limit(opts.limit ?? DEFAULT_LIMIT)
    .all();
  if (rows.length === 0) return 0;

  const own = new Set(db.select({ email: mailAccount.email }).from(mailAccount).all().map((a) => normalizeEmail(a.email)));
  let examined = 0;
  for (const { m } of rows) {
    if (!claim(db, m.id, now)) continue;
    examined++;
    try {
      const result = db.transaction((tx) => {
        const d = tx as unknown as Db;
        const out = examine(d, m, { own, canCreate }, now);
        d.update(ticketMailLink)
          .set({ outcome: out.outcome, ticketId: out.ticketId, reason: out.reason, processedAt: now })
          .where(eq(ticketMailLink.mailMessageId, m.id))
          .run();
        return out;
      });
      for (const notice of result.notices) await notifyTicket(db, notice, { sendPush: deps.sendPush });
    } catch (e) {
      // the claim stays `in_corso`: the message is taken again after `INTAKE_CLAIM_MS`
      console.error("[tickets:intake]", e instanceof Error ? e.message : "errore");
    }
  }
  return examined;
}
