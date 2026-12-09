/**
 * The assistant of the «Assistenza» module (docs/assistenza/DESIGN.md «Intelligenza»): triage of a
 * new ticket (category, priority, summary, sentiment, spam, missing information), the AI reply draft
 * and the «similar tickets» search. SERVER ONLY.
 *
 * The same rules as the Posta apply: no key, a mailbox with `aiEnabled = false` or a spent budget
 * means no call (the ticket is `saltato` and is picked up again once the assistant is available);
 * nothing the assistant writes ever leaves by itself: a draft waits for a person's approval.
 * Customer text only enters a prompt as data (see `prompts/ticket-triage.ts`).
 */
import { and, asc, eq, gt, inArray, isNull, like, lt, lte, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, mailAccount, mailDraft, setting, ticket, ticketMessage } from "@/db/schema";
import type { DraftTone } from "@/domain/mail/types";
import { romeDateKey, romeTime } from "@/domain/rome-time";
import { ftsQuery } from "@/domain/tickets/match";
import { ticketCode } from "@/domain/tickets/code";
import { ACTIVE_STATUSES, type TicketCategory, type TicketPriority, type TicketStatus, type TicketTriage } from "@/domain/tickets/types";
import errors from "@/i18n/messages/ticketsrv-errors";
import { tFor } from "@/i18n/translate";
import { ref } from "@/i18n/ref";
import { userError, UserError } from "@/server/errors";
import { assertAccountAccess, mailboxNeedsHr, type MailUser } from "@/server/mail/access";
import { getDraft, type DraftView } from "@/server/mail/drafts";
import { publishMailEvent } from "@/server/mail/events";
import { getSettings } from "@/server/settings";
import { SYSTEM_USER } from "@/server/ai/auto-draft";
import { customerSummary } from "@/server/ai/context";
import { llmOf, type AiDeps } from "@/server/ai/deps";
import { newMeter, runDraftModel } from "@/server/ai/draft-generate";
import { kbForAccount } from "@/server/ai/kb";
import { LlmError, ZERO_USAGE, type LlmPort } from "@/server/ai/openrouter";
import { buildTicketDraftRequest, type TicketDraftConversationMessage } from "@/server/ai/prompts/ticket-draft";
import { buildTicketTriageRequest, parseTicketTriage } from "@/server/ai/prompts/ticket-triage";
import { skillsForAccount } from "@/server/ai/skills";
import { budgetState, recordRun } from "@/server/ai/usage";
import {
  assertTicketStaff,
  findTicket,
  notifyTicket,
  recordEvent,
  setCategory,
  setPriority,
  setStatus,
  type TicketRow,
} from "./core";
import { findOpenReplyDraft, openReplyDraft, ticketReplyFooter } from "./replies";

export const TICKET_AI_MAX_ATTEMPTS = 3;
const CLAIM_MS = 5 * 60_000;
const BACKOFF_MS = [60_000, 5 * 60_000];
const CONCURRENCY = 2;
const PER_TICK = 20;
/** How far back tickets skipped for lack of a key or budget are picked up again. */
export const TICKET_REQUEUE_MS = 7 * 24 * 3600_000;
const SPAM_CONFIDENCE = 0.9;
const DRAFT_TIMEOUT_MS = 60_000;
const TAGS_MAX = 8;
const TAG_MAX = 30;
export const BUDGET_SPENT = tFor(errors, "it")("budgetSpent");

export type TicketAiOutcome = "fatto" | "saltato" | "riprova" | "errore" | "occupato";

type Account = typeof mailAccount.$inferSelect;
const ACTIVE = [...ACTIVE_STATUSES] as TicketStatus[];

function supportAccount(db: Db): Account | null {
  const id = getSettings(db).tickets.accountId;
  return id ? (db.select().from(mailAccount).where(eq(mailAccount.id, id)).get() ?? null) : null;
}

// ── Context ──────────────────────────────────────────────────────────────────────────────────

/** The requester as a few lines for a prompt: the CRM customer behind them, or the domain they named. */
function requesterContext(db: Db, t: TicketRow, now: Date): string | null {
  const known = customerSummary(db, t.requesterEmail, now);
  const parts: string[] = [];
  if (known) parts.push(known);
  else if (t.customerId) {
    const c = db.select({ name: customer.name, companyName: customer.companyName }).from(customer).where(eq(customer.id, t.customerId)).get();
    if (c) parts.push(`Cliente riconosciuto dal CRM: ${c.name}${c.companyName ? ` (${c.companyName})` : ""}`);
  }
  if (t.domain) parts.push(`Sito o dominio indicato dal cliente: ${t.domain}`);
  return parts.length ? parts.join("\n") : null;
}

/** First message of the customer. */
function firstCustomerText(db: Db, ticketId: string): string {
  return (
    db
      .select({ body: ticketMessage.body })
      .from(ticketMessage)
      .where(and(eq(ticketMessage.ticketId, ticketId), eq(ticketMessage.kind, "cliente")))
      .orderBy(asc(ticketMessage.createdAt))
      .limit(1)
      .get()?.body ?? ""
  );
}

// ── Triage: saving and effects ───────────────────────────────────────────────────────────────

const flat = (p: number, c: string) => `${c}/${p}`;

/**
 * Stores the analysis and applies it through the core's functions as the `ai` actor (a locked
 * category or priority stays as it is). Returns what the caller must follow up on.
 */
function applyTriage(db: Db, ticketId: string, triage: TicketTriage, now: Date): { spam: boolean; urgent: boolean } {
  return db.transaction((tx) => {
    const d = tx as unknown as Db;
    const before = d.select().from(ticket).where(eq(ticket.id, ticketId)).get()!;
    const tags = [...new Set([...before.tags, ...triage.tags.map((t) => t.slice(0, TAG_MAX))])].slice(0, TAGS_MAX);
    d.update(ticket)
      .set({ aiSummary: triage.summary, sentiment: triage.sentiment, language: triage.language, aiTriage: triage, tags, aiStatus: "fatto", aiRetryAt: null })
      .where(eq(ticket.id, ticketId))
      .run();

    const ai = { kind: "ai" as const };
    if (triage.category !== before.category) setCategory(d, ticketId, triage.category, ai, { now });
    // the customer saying «il sito è fermo» keeps the priority at Alta at least
    const wanted = Math.max(triage.priority, before.blocking ? 2 : 0) as TicketPriority;
    if (wanted !== before.priority) setPriority(d, ticketId, wanted, ai, { now });

    const spam = triage.isSpam && triage.spamConfidence >= SPAM_CONFIDENCE;
    if (spam) setStatus(d, ticketId, "spam", ai, { now });

    const after = d.select().from(ticket).where(eq(ticket.id, ticketId)).get()!;
    // i18n: data (event log)
    recordEvent(
      d,
      ticketId,
      "ai",
      { kind: "ai" },
      { from: flat(before.priority, before.category), to: flat(after.priority, after.category), note: spam ? "Segnata come spam" : triage.reason },
      { now },
    );
    return { spam: after.status === "spam", urgent: after.priority === 3 && before.priority < 3 && after.status !== "spam" };
  });
}

// ── Triage: one ticket ───────────────────────────────────────────────────────────────────────

/** Atomically takes a ticket that waits, or whose claim expired. */
function claim(db: Db, ticketId: string, now: Date): boolean {
  const free = or(
    and(eq(ticket.aiStatus, "da_fare"), or(isNull(ticket.aiRetryAt), lte(ticket.aiRetryAt, now))),
    and(eq(ticket.aiStatus, "in_corso"), or(isNull(ticket.aiRetryAt), lt(ticket.aiRetryAt, now))),
  );
  const res = db
    .update(ticket)
    .set({ aiStatus: "in_corso", aiRetryAt: new Date(now.getTime() + CLAIM_MS), aiAttempts: sql`${ticket.aiAttempts} + 1` })
    .where(and(eq(ticket.id, ticketId), inArray(ticket.status, ACTIVE), free))
    .run();
  return Number(res.changes) === 1;
}

function finish(db: Db, ticketId: string, status: "saltato" | "errore" | "da_fare", retryAt: Date | null = null): void {
  db.update(ticket)
    .set({ aiStatus: status, aiRetryAt: retryAt })
    .where(and(eq(ticket.id, ticketId), eq(ticket.aiStatus, "in_corso")))
    .run();
}

async function runTriageModel(db: Db, llm: LlmPort, account: Account, t: TicketRow, model: string, deps: AiDeps): Promise<TicketTriage> {
  const started = deps.now().getTime();
  const base = { kind: "smistamento" as const, accountId: account.id, userId: null };
  let answered = { model, usage: ZERO_USAGE };
  try {
    const previous = db
      .select({ id: ticket.id })
      .from(ticket)
      .where(and(eq(ticket.requesterEmail, t.requesterEmail), ne(ticket.id, t.id)))
      .all().length;
    const withHr = mailboxNeedsHr(db, account.id);
    const request = buildTicketTriageRequest({
      model,
      withHr,
      companyName: getSettings(db).company.name,
      mailbox: account,
      customerCategory: t.channel === "web" ? t.category : null,
      blocking: t.blocking,
      customer: requesterContext(db, t, deps.now()),
      previousTickets: previous,
      subject: t.subject,
      body: firstCustomerText(db, t.id),
      today: romeDateKey(deps.now()),
    });
    const response = await llm.chat(request);
    answered = response;
    const triage = parseTicketTriage(response.content, withHr);
    if (!triage) throw userError(errors, "unreadable");
    recordRun(db, { ...base, model: response.model, status: "ok", usage: response.usage, durationMs: deps.now().getTime() - started, now: deps.now() });
    return triage;
  } catch (e) {
    recordRun(db, {
      ...base,
      model: answered.model,
      status: "errore",
      usage: answered.usage,
      durationMs: deps.now().getTime() - started,
      // i18n: data (stored in `ai_run.error`)
      error: e instanceof UserError ? e.message : "Errore imprevisto",
      now: deps.now(),
    });
    throw e;
  }
}

/**
 * Triages one waiting ticket and applies the effects (then the automatic draft, once). Never throws
 * for a failure of the model: it is retried with a backoff, then marked `errore`.
 */
export async function triageTicket(db: Db, ticketId: string, deps: AiDeps): Promise<TicketAiOutcome> {
  const now = deps.now();
  if (!claim(db, ticketId, now)) return "occupato";
  const t = db.select().from(ticket).where(eq(ticket.id, ticketId)).get()!;
  if (t.aiAttempts > TICKET_AI_MAX_ATTEMPTS) {
    finish(db, ticketId, "errore");
    return "errore";
  }
  const account = supportAccount(db);
  const settings = getSettings(db);
  try {
    const llm = account?.aiEnabled && settings.tickets.aiTriage ? llmOf(deps) : null;
    if (!account || !llm || budgetState(db, settings, now).exceeded) {
      finish(db, ticketId, "saltato");
      return "saltato";
    }
    const model = account.triageModel ?? settings.ai.defaultTriageModel;
    const triage = await runTriageModel(db, llm, account, t, model, deps);
    const result = applyTriage(db, ticketId, triage, deps.now());
    if (result.urgent) await notifyTicket(db, { kind: "urgente", ticketId }, { sendPush: deps.sendPush });
    if (!result.spam) await maybeAutoDraft(db, ticketId, deps);
    return "fatto";
  } catch (e) {
    console.error("[tickets:ai]", e instanceof Error ? e.message : "errore");
    if (t.aiAttempts >= TICKET_AI_MAX_ATTEMPTS) {
      finish(db, ticketId, "errore");
      return "errore";
    }
    finish(db, ticketId, "da_fare", new Date(deps.now().getTime() + BACKOFF_MS[t.aiAttempts - 1]));
    return "riprova";
  }
}

/**
 * Tickets the queue had to skip because the assistant was unavailable (no key, budget spent, off for
 * the mailbox) go back in the queue once it is available again: recent active tickets, never analysed.
 */
export function requeueSkippedTickets(db: Db, deps: AiDeps): number {
  const now = deps.now();
  const settings = getSettings(db);
  const account = supportAccount(db);
  if (!account?.aiEnabled || !settings.tickets.aiTriage || !llmOf(deps) || budgetState(db, settings, now).exceeded) return 0;
  const res = db
    .update(ticket)
    .set({ aiStatus: "da_fare", aiAttempts: 0, aiRetryAt: null })
    .where(
      and(
        eq(ticket.aiStatus, "saltato"),
        gt(ticket.aiAttempts, 0),
        isNull(ticket.aiTriage),
        inArray(ticket.status, ACTIVE),
        gt(ticket.createdAt, new Date(now.getTime() - TICKET_REQUEUE_MS)),
      ),
    )
    .run();
  return Number(res.changes);
}

/** One pass over the queue, oldest ticket first, two at a time. Returns how many were taken. */
export async function runTicketAiTick(db: Db, deps: AiDeps): Promise<number> {
  const now = deps.now();
  requeueSkippedTickets(db, deps);
  // the retries (at most two model calls) run beside the triage queue, which they must not hold back
  const retries = retryAutoDrafts(db, deps).catch((e) => {
    console.error("[tickets:ai]", e instanceof Error ? e.message : "errore");
    return 0;
  });
  const due = db
    .select({ id: ticket.id })
    .from(ticket)
    .where(
      and(
        inArray(ticket.status, ACTIVE),
        or(
          and(eq(ticket.aiStatus, "da_fare"), or(isNull(ticket.aiRetryAt), lte(ticket.aiRetryAt, now))),
          and(eq(ticket.aiStatus, "in_corso"), or(isNull(ticket.aiRetryAt), lt(ticket.aiRetryAt, now))),
        ),
      ),
    )
    .orderBy(asc(ticket.createdAt))
    .limit(PER_TICK)
    .all();
  const pending = due.values();
  let taken = 0;
  async function next() {
    for (const { id } of pending) {
      try {
        if ((await triageTicket(db, id, deps)) !== "occupato") taken++;
      } catch (e) {
        console.error("[tickets:ai]", e instanceof Error ? e.message : "errore");
      }
    }
  }
  await Promise.all([retries, ...Array.from({ length: Math.min(CONCURRENCY, due.length) }, next)]);
  return taken;
}

/** «Riprova» / «Rianalizza»: the ticket goes back in the queue (the worker does it at its next pass). */
export function retriageTicket(db: Db, user: MailUser, ticketId: string): void {
  assertTicketStaff(db, user);
  const t = findTicket(db, ticketId);
  if (!t) throw userError(errors, "notFound");
  const account = supportAccount(db);
  if (!account?.aiEnabled) throw userError(errors, "aiOffForAccount");
  db.update(ticket)
    .set({ aiStatus: "da_fare", aiAttempts: 0, aiRetryAt: null })
    .where(and(eq(ticket.id, t.id), ne(ticket.aiStatus, "in_corso")))
    .run();
}

// ── Reply draft ──────────────────────────────────────────────────────────────────────────────

const WRITABLE = ["bozza", "da_approvare"] as const;

/** The conversation as the model reads it: customer messages and replies that were approved, oldest first. */
function conversationOf(db: Db, t: TicketRow, account: Account): TicketDraftConversationMessage[] {
  const rows = db
    .select({ message: ticketMessage, draftStatus: mailDraft.status })
    .from(ticketMessage)
    .leftJoin(mailDraft, eq(mailDraft.id, ticketMessage.mailDraftId))
    .where(and(eq(ticketMessage.ticketId, t.id), inArray(ticketMessage.kind, ["cliente", "staff"])))
    .orderBy(sql`${ticketMessage.createdAt} DESC`)
    .limit(30)
    .all()
    .filter((r) => r.message.kind === "cliente" || r.draftStatus === null || ["programmata", "in_invio", "inviata"].includes(r.draftStatus))
    .slice(0, 8)
    .reverse();
  return rows.map(({ message: m }) => ({
    kind: m.kind === "staff" ? "staff" : "cliente",
    authorName: m.authorName || (m.kind === "staff" ? account.displayName : t.requesterName),
    address: m.kind === "staff" ? account.email : t.requesterEmail,
    date: `${romeDateKey(m.createdAt)} ${romeTime(m.createdAt)}`,
    body: m.body,
  }));
}

type WriteOpts = { instructions: string; tone: DraftTone; automatic: boolean };

/**
 * Writes the reply draft of a ticket with the assistant: takes (or opens) the one open draft, asks
 * the model with the Posta's knowledge base and skills, saves the text as `da_approvare` with the
 * portal footer at the bottom. On any failure the draft is as it was (or gone, when this call made it).
 */
async function writeTicketDraft(db: Db, user: MailUser, t: TicketRow, o: WriteOpts, deps: AiDeps): Promise<DraftView> {
  const account = supportAccount(db);
  if (!account) throw userError(errors, "notConfigured");
  if (!account.aiEnabled) throw userError(errors, "aiOffForAccount");
  const llm = llmOf(deps);
  if (!llm) throw userError(errors, "aiOff");
  assertAccountAccess(db, user, account.id);

  const settings = getSettings(db);
  if (budgetState(db, settings, deps.now()).exceeded) throw userError(errors, "budgetSpent");
  const model = account.draftModel ?? settings.ai.defaultDraftModel;
  const existed = !!findOpenReplyDraft(db, t.id);
  const opened = openReplyDraft(db, user, t.id, { now: deps.now(), blank: o.automatic });
  const id = opened.id;
  if (o.automatic) db.update(mailDraft).set({ createdById: null }).where(and(eq(mailDraft.id, id), isNull(mailDraft.approvedById))).run();

  const claimed = db
    .update(mailDraft)
    .set({ status: "generazione", updatedAt: deps.now() })
    .where(and(eq(mailDraft.id, id), eq(mailDraft.version, opened.version), inArray(mailDraft.status, [...WRITABLE])))
    .run().changes;
  if (!Number(claimed)) {
    throw userError(errors, opened.status === "generazione" ? "draftBusy" : "draftLocked");
  }
  publishMailEvent({ type: "draft:update", accountId: account.id, ids: [id] });
  const stillMine = and(eq(mailDraft.id, id), eq(mailDraft.version, opened.version), eq(mailDraft.status, "generazione"));

  const meter = newMeter(model);
  const started = deps.now().getTime();
  const record = (status: "ok" | "errore", error: string | null) =>
    recordRun(db, {
      kind: "bozza",
      accountId: account.id,
      draftId: id,
      userId: o.automatic ? null : user.id,
      model: meter.model,
      status,
      usage: meter.usage,
      durationMs: deps.now().getTime() - started,
      error,
      now: deps.now(),
    });
  let recorded = false;
  const timeout = AbortSignal.timeout(DRAFT_TIMEOUT_MS);

  try {
    const kb = kbForAccount(db, account.id);
    const skills = skillsForAccount(db, account.id);
    const triage = t.aiTriage;
    const request = buildTicketDraftRequest({
      model,
      baseInstructions: settings.ai.baseInstructions,
      companyName: settings.company.name,
      mailbox: account,
      kb: kb.docs,
      skills,
      tone: o.tone,
      instructions: o.instructions,
      subject: t.subject,
      conversation: conversationOf(db, t, account),
      supportAddress: account.email,
      requesterEmail: t.requesterEmail,
      ticket: {
        code: ticketCode(t.number),
        category: t.category as TicketCategory,
        summary: t.aiSummary,
        sentiment: t.sentiment,
        missingInfo: triage?.missingInfo ?? [],
        customer: requesterContext(db, t, deps.now()),
      },
      today: romeDateKey(deps.now()),
    });
    const { out, skillsUsed } = await runDraftModel(llm, request, skills, { meter, signal: timeout });
    const runId = record("ok", null);
    recorded = true;
    const body = `${out.body.trim()}\n\n${ticketReplyFooter(t)}`;
    const saved = db
      .update(mailDraft)
      .set({
        status: "da_approvare",
        origin: "ai",
        body,
        instructions: o.instructions,
        tone: o.tone,
        aiNotes: out.notes,
        aiRunId: runId,
        model: meter.model,
        skillsUsed,
        kbHash: kb.hash,
        error: null,
        version: opened.version + 1,
        updatedAt: deps.now(),
      })
      .where(stillMine)
      .run().changes;
    if (!Number(saved)) throw userError(errors, "draftChanged");
    publishMailEvent({ type: "draft:update", accountId: account.id, ids: [id] });
    // i18n: data (event log)
    recordEvent(db, t.id, "ai", o.automatic ? { kind: "ai" } : { kind: "staff", userId: user.id }, { note: "Bozza di risposta" }, { now: deps.now() });
    return getDraft(db, user, id);
  } catch (e) {
    const failure = timeout.aborted ? Object.assign(new LlmError("timeout", errors.it.aiTimeout), { ref: ref(errors, "aiTimeout") }) : e;
    // i18n: data (stored in `ai_run.error`)
    if (!recorded) record("errore", failure instanceof UserError ? failure.message : "Errore imprevisto");
    if (existed) db.update(mailDraft).set({ status: opened.status }).where(stillMine).run();
    else db.delete(mailDraft).where(stillMine).run();
    publishMailEvent({ type: "draft:update", accountId: account.id, ids: [id] });
    throw failure;
  }
}

/**
 * «Bozza AI» in the composer: replaces the text of the ticket's open draft (or opens one) with a
 * proposal. `instructions` are the free indications of the person, `tone` as in the Posta.
 * Throws a `UserError` with an Italian message on failure.
 */
export async function generateTicketDraft(
  db: Db,
  user: MailUser,
  ticketId: string,
  input: { instructions?: string; tone?: DraftTone },
  deps: AiDeps = { now: () => new Date() },
): Promise<DraftView> {
  assertTicketStaff(db, user);
  const t = findTicket(db, ticketId);
  if (!t) throw userError(errors, "notFound");
  if (t.status === "da_confermare" || t.status === "spam" || t.mergedIntoId) throw userError(errors, "cannotReply");
  return writeTicketDraft(db, user, t, { instructions: (input.instructions ?? "").trim().slice(0, 2000), tone: input.tone ?? "casella", automatic: false }, deps);
}

/** Whether the customer wrote last and nobody has answered yet. */
const waitsForReply = (t: TicketRow) => !!t.lastCustomerAt && (!t.lastStaffAt || t.lastCustomerAt.getTime() > t.lastStaffAt.getTime());

/** Attempts of the automatic draft (the first one included) and the waits before the 2nd and the 3rd. */
export const AUTO_DRAFT_MAX_ATTEMPTS = 3;
const AUTO_DRAFT_BACKOFF_MS = [2 * 60_000, 10 * 60_000];
/** A retry being tried holds its row for this long (a crashed pass is retried after it). */
const AUTO_DRAFT_LEASE_MS = 15 * 60_000;
const autoKey = (ticketId: string) => `ticket_autodraft:${ticketId}`;
type AutoRetry = { attempts: number; retryAt: number };

/** A failure worth another try: network, server, timeout, rate limit or an unreadable answer. Not a key, credit or model problem. */
function isTemporary(e: unknown): boolean {
  if (e instanceof LlmError) return ["limite", "timeout", "rete", "server", "risposta"].includes(e.kind);
  return !(e instanceof UserError);
}

/**
 * The automatic draft after the triage (`aiAutoDraft`): one per ticket (`aiDraftedAt` is taken
 * atomically before the call), only for an active ticket waiting for an answer and without an open
 * draft. It stays `da_approvare`: nothing approves it but a person. A temporary failure of the model
 * is tried again (`retryAutoDrafts`, three attempts in all, with a backoff). Never throws.
 */
async function maybeAutoDraft(db: Db, ticketId: string, deps: AiDeps): Promise<boolean> {
  try {
    const settings = getSettings(db);
    const t = db.select().from(ticket).where(eq(ticket.id, ticketId)).get();
    const account = supportAccount(db);
    if (!t || !settings.tickets.aiAutoDraft || !account?.aiEnabled || !llmOf(deps)) return false;
    if (t.aiDraftedAt || !ACTIVE.includes(t.status) || !waitsForReply(t) || findOpenReplyDraft(db, t.id)) return false;
    if (budgetState(db, settings, deps.now()).exceeded) return false;
    const took = db
      .update(ticket)
      .set({ aiDraftedAt: deps.now() })
      .where(and(eq(ticket.id, ticketId), isNull(ticket.aiDraftedAt)))
      .run().changes;
    if (!Number(took)) return false;
    try {
      await writeTicketDraft(db, SYSTEM_USER, t, { instructions: "", tone: "casella", automatic: true }, deps);
    } catch (e) {
      scheduleAutoRetry(db, ticketId, e, deps.now());
      throw e;
    }
    db.delete(setting).where(eq(setting.key, autoKey(ticketId))).run();
    return true;
  } catch (e) {
    console.error("[tickets:ai] bozza automatica non riuscita:", e instanceof Error ? e.message : "errore");
    return false;
  }
}

/** After a failed automatic draft: gives `aiDraftedAt` back and notes when to try again, up to the third attempt. */
function scheduleAutoRetry(db: Db, ticketId: string, e: unknown, now: Date): void {
  const key = autoKey(ticketId);
  const attempts = ((db.select().from(setting).where(eq(setting.key, key)).get()?.value as AutoRetry | undefined)?.attempts ?? 0) + 1;
  if (!isTemporary(e) || attempts >= AUTO_DRAFT_MAX_ATTEMPTS) {
    db.delete(setting).where(eq(setting.key, key)).run();
    return;
  }
  const value: AutoRetry = { attempts, retryAt: now.getTime() + AUTO_DRAFT_BACKOFF_MS[attempts - 1] };
  db.transaction((tx) => {
    const d = tx as unknown as Db;
    d.insert(setting).values({ key, value }).onConflictDoUpdate({ target: setting.key, set: { value } }).run();
    d.update(ticket).set({ aiDraftedAt: null }).where(eq(ticket.id, ticketId)).run();
  });
}

/** At most this many automatic drafts are tried again per pass of the worker (each one is a model call). */
export const AUTO_RETRY_PER_PASS = 2;

/** Tries again (at most `AUTO_RETRY_PER_PASS`) the automatic drafts that failed for a temporary reason, once their wait is over. Returns how many were tried. */
export async function retryAutoDrafts(db: Db, deps: AiDeps): Promise<number> {
  const now = deps.now();
  let tried = 0;
  const rows = db.select().from(setting).where(like(setting.key, "ticket_autodraft:%")).all();
  rows.sort((a, b) => (a.value as AutoRetry).retryAt - (b.value as AutoRetry).retryAt);
  for (const row of rows) {
    if (tried >= AUTO_RETRY_PER_PASS) break;
    const state = row.value as AutoRetry;
    if (state.retryAt > now.getTime()) continue;
    const id = row.key.slice("ticket_autodraft:".length);
    // claim the row atomically (a lease on retryAt, compared with the value read): the loser of two
    // concurrent passes skips it and never touches the row; only the claimer rewrites or deletes it
    const lease = now.getTime() + AUTO_DRAFT_LEASE_MS;
    const claimed = db
      .update(setting)
      .set({ value: { attempts: state.attempts, retryAt: lease } satisfies AutoRetry })
      .where(and(eq(setting.key, row.key), sql`json_extract(${setting.value}, '$.retryAt') = ${state.retryAt}`))
      .run().changes;
    if (!Number(claimed)) continue;
    tried++;
    const ok = await maybeAutoDraft(db, id, deps);
    // not tried at all (ticket answered, closed, setting off...): nothing left to wait for
    const after = db.select().from(setting).where(eq(setting.key, row.key)).get()?.value as AutoRetry | undefined;
    if (!ok && after && after.retryAt === lease) db.delete(setting).where(eq(setting.key, row.key)).run();
  }
  return tried;
}

// ── Similar tickets ──────────────────────────────────────────────────────────────────────────

export type SimilarTicket = { id: string; number: number; subject: string; status: TicketStatus; resolvedAt: Date | null };

/**
 * Up to `limit` resolved or closed tickets whose conversation looks like this one (full text over the
 * significant words of the subject and the first message). The caller checks the user's access.
 */
export function similarTickets(db: Db, ticketId: string, limit = 3): SimilarTicket[] {
  const t = db.select().from(ticket).where(eq(ticket.id, ticketId)).get();
  if (!t) return [];
  const match = ftsQuery(`${t.subject} ${firstCustomerText(db, t.id).slice(0, 2000)}`);
  if (!match) return [];
  const rows = db.all<{ id: string; number: number; subject: string; status: TicketStatus; resolvedAt: number | null }>(sql`
    SELECT t.id AS id, t.number AS number, t.subject AS subject, t.status AS status, t.resolvedAt AS resolvedAt
    FROM (SELECT rowid, rank FROM ticket_message_fts WHERE ticket_message_fts MATCH ${match} ORDER BY rank LIMIT 200) hit
    JOIN ticket_message m ON m.rowid = hit.rowid
    JOIN ticket t ON t.id = m.ticketId
    WHERE m.kind IN ('cliente', 'staff') AND t.id <> ${t.id} AND t.status IN ('risolto', 'chiuso') AND t.mergedIntoId IS NULL
    GROUP BY t.id
    ORDER BY min(hit.rank)
    LIMIT ${Math.max(1, Math.min(10, Math.trunc(limit)))}
  `);
  return rows.map((r) => ({ id: r.id, number: r.number, subject: r.subject, status: r.status, resolvedAt: r.resolvedAt === null ? null : new Date(r.resolvedAt) }));
}
