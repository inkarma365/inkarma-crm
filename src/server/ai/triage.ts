/**
 * Triage of one incoming message (DESIGN «Smistamento»): the CRM rules were applied by the sync;
 * certain cases are decided from the headers; the rest goes to the mailbox's triage model. Then the
 * effects: move spam, notify, prepare a draft.
 */
import { and, desc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailDraft, mailFeedback, mailFolder, mailMessage, mailRule, user as userTable } from "@/db/schema";
import { normalizeEmail } from "@/domain/mail/addresses";
import { SPAM_CERTAIN_SCORE } from "@/domain/mail/heuristics";
import { matchRules } from "@/domain/mail/rules";
import type { Category, NotifyLevel, Priority, Triage, TriageSource } from "@/domain/mail/types";
import { romeDateKey } from "@/domain/rome-time";
import { isLocale, type Locale } from "@/i18n/locales";
import ai from "@/i18n/messages/mailsrv-ai";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import push from "@/i18n/messages/mailsrv-push";
import reasons, { renderMailReason } from "@/i18n/messages/mailsrv-reasons";
import { tFor } from "@/i18n/translate";
import { UserError, userError } from "@/server/errors";
import { canAccessAccount, mailboxNeedsHr, mailNotifyUserIds, type MailUser } from "@/server/mail/access";
import { publishMailEvent } from "@/server/mail/events";
import { pushToUser } from "@/server/notify";
import { sendPush, type PushMessage } from "@/server/push";
import { getSettings } from "@/server/settings";
import { maybeAutoDraft, ruleSubject, SYSTEM_USER } from "./auto-draft";
import { customerSummary, ownAddresses, promptMessage, triageSignals, type MessageRow } from "./context";
import { llmOf, type AiDeps } from "./deps";
import { LlmError, ZERO_USAGE, type LlmErrorKind, type LlmPort } from "./openrouter";
import { buildTriageRequest, parseTriage, TRIAGE_CORRECTIONS_MAX } from "./prompts/triage";
import { budgetState, recordRun } from "./usage";

export const TRIAGE_MAX_ATTEMPTS = 3;
const CLAIM_MS = 5 * 60_000;
const BACKOFF_MS = [60_000, 5 * 60_000];
/**
 * Failures of OpenRouter itself, not of this email: they use no attempt, the message waits (and
 * with it the whole queue, since every message hits the same wall) until the service is back.
 */
const OUTAGE_PAUSE_MS: Partial<Record<LlmErrorKind, number>> = {
  chiave: 30 * 60_000,
  credito: 30 * 60_000,
  limite: 5 * 60_000,
  rete: 5 * 60_000,
  server: 5 * 60_000,
  timeout: 5 * 60_000,
};
/** Mail older than this when OpenRouter comes back is no longer worth a triage. */
const OUTAGE_KEEP_MS = 3 * 24 * 60 * 60_000;
/** Older messages (first synchronisation, a long stop) are triaged without notifying. */
const NOTIFY_MAX_AGE_MS = 24 * 60 * 60_000;
const SPAM_MOVE_CONFIDENCE = 0.9;
const AUTOMATIC_SENDER = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster|notifications?|notifiche)([+@_.-])/i;

export type TriageOutcome = "fatto" | "saltato" | "riprova" | "errore" | "occupato";

type Account = typeof mailAccount.$inferSelect;

// ── Deciding ─────────────────────────────────────────────────────────────────────────────────

/** Certain cases that need no model: spam for the server, or a system notice with no human text. */
export function heuristicTriage(m: MessageRow): Triage | null {
  const base = {
    needsReply: false,
    isPhishing: false,
    keyPoints: [],
    deadline: null,
    language: "it",
    confidence: 1,
  };
  if (m.spamScore !== null && m.spamScore >= SPAM_CERTAIN_SCORE) {
    return {
      ...base,
      category: "spam",
      priority: 0,
      isSpam: true,
      summary: tFor(reasons, "it")("spamSummary"),
      suggestedAction: "segnala_spam",
      reason: `Punteggio antispam ${m.spamScore.toLocaleString("it-IT")}`,
      reasonRef: { ns: "mailsrv-reasons", key: "spamScore", params: { score: m.spamScore.toLocaleString("it-IT") } },
    };
  }
  const noText = m.bodyState !== "nessuno" && (m.bodyText ?? "").replace(/https?:\/\/\S+/g, "").trim().length < 20;
  if (noText && !m.isBulk && AUTOMATIC_SENDER.test(m.fromAddress)) {
    return {
      ...base,
      category: "notifica",
      priority: 1,
      isSpam: false,
      summary: m.subject.slice(0, 200) || tFor(reasons, "it")("automaticSummary"),
      suggestedAction: "leggi",
      reason: "Notifica automatica senza testo",
      reasonRef: { ns: "mailsrv-reasons", key: "automatic" },
    };
  }
  return null;
}

/** The Croatian texts of a certain case; a subject used as summary stays as it was written. */
function heuristicHr(m: MessageRow, triage: Triage): NonNullable<Triage["i18n"]> {
  const t = tFor(reasons, "hr");
  const summary = triage.category === "spam" ? t("spamSummary") : m.subject.slice(0, 200) || t("automaticSummary");
  return { hr: { summary, keyPoints: [], reason: renderMailReason(triage.reasonRef, triage.reason, "hr") } };
}

/** The request for one message. */
export function triageRequestFor(db: Db, account: Account, m: MessageRow, model: string, now: Date) {
  const own = ownAddresses(db);
  const address = normalizeEmail(m.fromAddress);
  const written =
    !!address &&
    (!!db
      .select({ id: mailMessage.id })
      .from(mailMessage)
      .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
      .where(
        and(
          eq(mailMessage.accountId, account.id),
          eq(mailFolder.specialUse, "sent"),
          sql`instr(lower(${mailMessage.to}), ${JSON.stringify(address)}) > 0`,
        ),
      )
      .get() ||
      !!db
        .select({ id: mailDraft.id })
        .from(mailDraft)
        .where(
          and(
            eq(mailDraft.accountId, account.id),
            eq(mailDraft.status, "inviata"),
            sql`instr(lower(${mailDraft.to}), ${JSON.stringify(address)}) > 0`,
          ),
        )
        .get());
  const corrections = db
    .select()
    .from(mailFeedback)
    .where(eq(mailFeedback.accountId, account.id))
    .orderBy(desc(mailFeedback.createdAt))
    .limit(TRIAGE_CORRECTIONS_MAX)
    .all()
    .map((f) => ({ fromAddress: f.fromAddress, subject: f.subject, ...f.after }));
  return buildTriageRequest({
    model,
    companyName: getSettings(db).company.name,
    mailbox: account,
    customer: customerSummary(db, m.fromAddress, now),
    alreadyWrittenTo: written,
    signals: triageSignals(m, own),
    corrections,
    email: promptMessage(m, own),
    today: romeDateKey(now),
    withHr: mailboxNeedsHr(db, account.id),
  });
}

/** One call to the triage model, recorded in `ai_run`. Throws when there is no usable answer. */
export async function runTriageModel(
  db: Db,
  llm: LlmPort,
  account: Account,
  m: MessageRow,
  { model, kind, userId, now }: { model: string; kind: "smistamento" | "prova"; userId: string | null; now: () => Date },
): Promise<{ triage: Triage; model: string; costUsd: number; durationMs: number }> {
  const started = now().getTime();
  const base = { kind, accountId: account.id, messageId: m.id, userId };
  let answered = { model, usage: ZERO_USAGE };
  try {
    const request = triageRequestFor(db, account, m, model, now());
    const response = await llm.chat(request);
    answered = response;
    const triage = parseTriage(response.content, { withHr: !!(request.response_format?.json_schema.schema as { properties?: Record<string, unknown> })?.properties?.summaryHr });
    if (!triage) throw userError(ai, "triage.unreadable");
    const durationMs = now().getTime() - started;
    recordRun(db, { ...base, model: response.model, status: "ok", usage: response.usage, durationMs, now: now() });
    return { triage, model: response.model, costUsd: response.usage.costUsd, durationMs };
  } catch (e) {
    recordRun(db, {
      ...base,
      model: answered.model,
      status: "errore",
      usage: answered.usage,
      durationMs: now().getTime() - started,
      // i18n: data (stored in `ai_run.error`)
      error: e instanceof UserError ? e.message : "Errore imprevisto",
      now: now(),
    });
    throw e;
  }
}

// ── Saving and effects ───────────────────────────────────────────────────────────────────────

/** The rules decide before the model, a person's correction before both. */
function save(db: Db, messageId: string, triage: Triage, source: "ai" | "euristica", now: Date) {
  const m = db.select().from(mailMessage).where(eq(mailMessage.id, messageId)).get();
  if (!m) return null;
  const rules = db.select().from(mailRule).all();
  const before = matchRules(rules, ruleSubject(m, null)).actions;
  let category: Category = before.setCategory ?? triage.category;
  // rules about a category can only match now
  const after = matchRules(rules, ruleSubject(m, category)).actions;
  category = after.setCategory ?? category;
  let priority: Priority = after.setPriority ?? triage.priority;
  let triageSource: TriageSource = after.setCategory || after.setPriority !== undefined ? "regola" : source;
  let needsReply = triage.needsReply;
  if (m.triageSource === "utente") {
    category = m.category ?? category;
    priority = m.priority ?? priority;
    triageSource = "utente";
    // «Riprova» after a correction: the model fills the summary, it does not reopen the question
    if (m.triagedAt) needsReply = m.needsReply;
  }
  db.update(mailMessage)
    .set({
      category,
      priority,
      needsReply,
      summary: triage.summary,
      triage,
      triageStatus: "fatto",
      triageSource,
      triagedAt: now,
      triageRetryAt: null,
    })
    .where(eq(mailMessage.id, messageId))
    .run();
  publishMailEvent({ type: "message:update", accountId: m.accountId, ids: [messageId] });
  const row = { ...m, category, priority, triageSource };
  // what only the category made match: the sync could not apply these moves and flags
  const categoryRules = rules.filter((r) => r.conditions.category);
  const late = matchRules(categoryRules, ruleSubject(m, category)).actions;
  const lateActions = { moveTo: late.moveTo, markRead: late.markRead && !m.seen ? true : undefined };
  return { row, actions: after, lateActions };
}

async function defaultMoveToJunk(db: Db, messageId: string, junkFolderId: string): Promise<boolean> {
  const { moveTo } = await import("@/server/mail/actions");
  const result = await moveTo(db, SYSTEM_USER, [messageId], junkFolderId);
  return result.ok.includes(messageId);
}

async function defaultApplyRuleActions(
  db: Db,
  messageId: string,
  { moveTo: target, markRead: read }: { moveTo?: string; markRead?: boolean },
): Promise<boolean> {
  const mail = await import("@/server/mail/actions");
  if (read) await mail.markRead(db, SYSTEM_USER, [messageId], true);
  if (!target) return false;
  const result = await mail.moveTo(db, SYSTEM_USER, [messageId], target);
  return result.ok.includes(messageId);
}

/** Late rule actions, only for mail still in the inbox. Never throws. */
async function applyLateRuleActions(
  db: Db,
  m: MessageRow,
  actions: { moveTo?: string; markRead?: boolean },
  deps: AiDeps,
): Promise<boolean> {
  if (!actions.moveTo && !actions.markRead) return false;
  const folder = db.select({ specialUse: mailFolder.specialUse }).from(mailFolder).where(eq(mailFolder.id, m.folderId)).get();
  if (folder?.specialUse !== "inbox") return false;
  try {
    return await (deps.applyRuleActions ? deps.applyRuleActions(m.id, actions) : defaultApplyRuleActions(db, m.id, actions));
  } catch (e) {
    console.error("[ai:smistamento] azioni della regola non applicate:", e instanceof Error ? e.message : "errore");
    return false;
  }
}

async function moveSpam(db: Db, account: Account, m: MessageRow, deps: AiDeps): Promise<boolean> {
  const folder = db.select().from(mailFolder).where(eq(mailFolder.id, m.folderId)).get();
  const junk = db
    .select({ id: mailFolder.id })
    .from(mailFolder)
    .where(and(eq(mailFolder.accountId, account.id), eq(mailFolder.specialUse, "junk")))
    .get();
  if (folder?.specialUse !== "inbox" || !junk) return false;
  try {
    return await (deps.moveToJunk ? deps.moveToJunk(m.id, junk.id) : defaultMoveToJunk(db, m.id, junk.id));
  } catch (e) {
    console.error("[ai:smistamento] spostamento in Spam non riuscito:", e instanceof Error ? e.message : "errore");
    return false;
  }
}

const NOTIFY_FROM: Record<NotifyLevel, number> = { nessuna: 4, urgenti: 3, importanti: 2, tutte: 0 };

/** Pushes to who follows the mailbox, unless the mail is already read or old. Never throws. */
async function notifyArrival(db: Db, account: Account, m: MessageRow, summary: string, deps: AiDeps, summaryHr?: string): Promise<void> {
  if (m.seen || deps.now().getTime() - m.receivedAt.getTime() >= NOTIFY_MAX_AGE_MS) return;
  try {
    await pushArrival(db, account, m, summary, deps, summaryHr);
  } catch (e) {
    console.error("[ai:smistamento] notifica non inviata:", e instanceof Error ? e.message : "errore");
  }
}

/** Without a triage only `tutte` notifies; a rule's `notify` wins (as the sync does). */
async function notifyUntriaged(db: Db, account: Account, m: MessageRow, deps: AiDeps): Promise<void> {
  const { actions } = matchRules(db.select().from(mailRule).all(), ruleSubject(m));
  if (actions.notify ?? account.notifyLevel === "tutte") await notifyArrival(db, account, m, "", deps);
}

async function pushArrival(db: Db, account: Account, m: MessageRow, summary: string, deps: AiDeps, summaryHr?: string): Promise<void> {
  const wanted = new Set(mailNotifyUserIds(db, account.id));
  if (!wanted.size) return;
  const users = db
    .select({ id: userTable.id, locale: userTable.locale })
    .from(userTable)
    .where(and(inArray(userTable.id, [...wanted]), eq(userTable.notifyPush, true)))
    .all();
  const messageFor = (locale: Locale): PushMessage => {
    const t = tFor(push, locale);
    return {
      title: m.fromName || m.fromAddress || t("newEmail"),
      body: (locale === "hr" && summaryHr) || summary || m.subject || t("noSubject"),
      url: `/posta?m=${m.id}`,
      tag: `mail:${m.threadId}`,
    };
  };
  await Promise.all(
    users.map((u) => pushToUser(db, u.id, messageFor(isLocale(u.locale) ? u.locale : "it"), deps.sendPush ?? sendPush)),
  );
}

async function effects(
  db: Db,
  account: Account,
  triage: Triage,
  saved: NonNullable<ReturnType<typeof save>>,
  deps: AiDeps,
  manual: boolean,
): Promise<void> {
  const { row, actions, lateActions } = saved;
  const byUser = row.triageSource === "utente";
  // the model may flag phishing while filing it under another category (a fake IBAN change as
  // «amministrazione»): that is unwanted too, unless a person said otherwise
  const unwanted = row.category === "spam" || row.category === "phishing" || (!byUser && (triage.isSpam || triage.isPhishing));
  if (account.spamAction === "sposta" && !byUser && triage.isSpam && triage.confidence >= SPAM_MOVE_CONFIDENCE) {
    if (await moveSpam(db, account, row, deps)) return;
  }
  // a rule filed it away (e.g. «Newsletter → cartella Notizie»): no push, no automatic draft
  if (await applyLateRuleActions(db, row, lateActions, deps)) return;
  if (lateActions.markRead) row.seen = true;
  const important = actions.notify ?? (row.priority ?? 0) >= NOTIFY_FROM[account.notifyLevel];
  if (!manual && important && !unwanted) await notifyArrival(db, account, row, triage.summary, deps, triage.i18n?.hr?.summary);
  if (!unwanted) await maybeAutoDraft(db, row.id, deps);
}

// ── The queue ────────────────────────────────────────────────────────────────────────────────

/** Atomically takes a message that is waiting, or whose claim expired. */
function claim(db: Db, messageId: string, now: Date, manual: boolean): boolean {
  const free = or(
    // by hand: whatever the status, as long as nobody is on it
    manual ? inArray(mailMessage.triageStatus, ["da_fare", "fatto", "saltato", "errore"]) : undefined,
    and(eq(mailMessage.triageStatus, "da_fare"), or(isNull(mailMessage.triageRetryAt), lte(mailMessage.triageRetryAt, now))),
    // no time on a claim: the row is a copy made while the original was being triaged
    and(eq(mailMessage.triageStatus, "in_corso"), or(isNull(mailMessage.triageRetryAt), lt(mailMessage.triageRetryAt, now))),
  );
  const res = db
    .update(mailMessage)
    .set({
      triageStatus: "in_corso",
      triageRetryAt: new Date(now.getTime() + CLAIM_MS),
      triageAttempts: manual ? 1 : sql`${mailMessage.triageAttempts} + 1`,
    })
    .where(and(eq(mailMessage.id, messageId), free))
    .run();
  return Number(res.changes) === 1;
}

function finish(db: Db, m: MessageRow, status: "saltato" | "errore" | "da_fare", retryAt: Date | null = null): void {
  db.update(mailMessage)
    .set({ triageStatus: status, triageRetryAt: retryAt })
    .where(and(eq(mailMessage.id, m.id), eq(mailMessage.triageStatus, "in_corso")))
    .run();
  publishMailEvent({ type: "message:update", accountId: m.accountId, ids: [m.id] });
}

/**
 * Triages one waiting message and applies the effects. `manual` («Riprova»): from any state, even
 * over budget, without notifying. Never throws for a failure of the model.
 */
export async function triageMessage(
  db: Db,
  messageId: string,
  deps: AiDeps,
  { manual = false }: { manual?: boolean } = {},
): Promise<TriageOutcome> {
  if (!claim(db, messageId, deps.now(), manual)) return "occupato";
  const m = db.select().from(mailMessage).where(eq(mailMessage.id, messageId)).get()!;
  if (m.triageAttempts > TRIAGE_MAX_ATTEMPTS) {
    finish(db, m, "errore");
    return "errore";
  }
  const account = db.select().from(mailAccount).where(eq(mailAccount.id, m.accountId)).get()!;
  try {
    let triage = account.aiEnabled ? heuristicTriage(m) : null;
    const source = triage ? "euristica" : "ai";
    if (triage && mailboxNeedsHr(db, account.id)) triage.i18n = heuristicHr(m, triage);
    if (!triage) {
      const llm = account.aiEnabled ? llmOf(deps) : null;
      const settings = getSettings(db);
      if (!llm || (!manual && budgetState(db, settings, deps.now()).exceeded)) {
        finish(db, m, "saltato");
        if (!manual) await notifyUntriaged(db, account, m, deps);
        return "saltato";
      }
      const model = account.triageModel ?? settings.ai.defaultTriageModel;
      triage = (await runTriageModel(db, llm, account, m, { model, kind: "smistamento", userId: null, now: deps.now })).triage;
    }
    const saved = save(db, messageId, triage, source, deps.now());
    if (saved) await effects(db, account, triage, saved, deps, manual);
    return "fatto";
  } catch (e) {
    console.error("[ai:smistamento]", e instanceof Error ? e.message : "errore");
    const pause = !manual && e instanceof LlmError ? OUTAGE_PAUSE_MS[e.kind] : undefined;
    if (pause && deps.now().getTime() - m.receivedAt.getTime() < OUTAGE_KEEP_MS) {
      db.update(mailMessage)
        .set({ triageStatus: "da_fare", triageRetryAt: new Date(deps.now().getTime() + pause), triageAttempts: Math.max(0, m.triageAttempts - 1) })
        .where(and(eq(mailMessage.id, m.id), eq(mailMessage.triageStatus, "in_corso")))
        .run();
      return "riprova";
    }
    if (m.triageAttempts >= TRIAGE_MAX_ATTEMPTS) {
      finish(db, m, "errore");
      if (!manual) await notifyUntriaged(db, account, m, deps);
      return "errore";
    }
    finish(db, m, "da_fare", new Date(deps.now().getTime() + BACKOFF_MS[m.triageAttempts - 1]));
    return "riprova";
  }
}

/** «Riprova» in the reader: triages again now, as far as the user's mailboxes go. */
export async function retriage(
  db: Db,
  user: MailUser,
  messageId: string,
  deps: AiDeps = { now: () => new Date() },
): Promise<TriageOutcome> {
  const m = db.select().from(mailMessage).where(eq(mailMessage.id, messageId)).get();
  if (!m || !canAccessAccount(db, user, m.accountId)) throw userError(mailErrors, "message.notFound");
  const account = db.select({ aiEnabled: mailAccount.aiEnabled }).from(mailAccount).where(eq(mailAccount.id, m.accountId)).get();
  if (!account?.aiEnabled) throw userError(ai, "offForAccount");
  if (!llmOf(deps)) throw userError(ai, "off");
  const outcome = await triageMessage(db, messageId, deps, { manual: true });
  if (outcome === "occupato") throw userError(ai, "triage.busy");
  if (outcome !== "fatto") throw userError(ai, "triage.failed");
  return outcome;
}

// ── Rule suggestions ─────────────────────────────────────────────────────────────────────────

export type RuleSuggestion = { fromAddress: string; accountId: string; category: Category; count: number };

/** Senders corrected the same way at least twice, and not yet covered by a rule. */
export function ruleSuggestions(db: Db, user: MailUser): RuleSuggestion[] {
  const rows = db
    .select()
    .from(mailFeedback)
    .orderBy(desc(mailFeedback.createdAt))
    .limit(1000)
    .all()
    .filter((f) => canAccessAccount(db, user, f.accountId));
  // newest first: the latest correction of a sender says which category to propose
  const found = new Map<string, RuleSuggestion & { messages: Set<string> }>();
  for (const f of rows) {
    const category: Category | null = f.after.isSpam ? "spam" : f.after.category;
    const fromAddress = normalizeEmail(f.fromAddress);
    const key = `${f.accountId}\n${fromAddress}`;
    if (!category || !fromAddress) continue;
    const entry = found.get(key) ?? { accountId: f.accountId, fromAddress, category, count: 0, messages: new Set<string>() };
    if (entry.category === category) {
      entry.messages.add(f.messageId ?? f.id);
      entry.count = entry.messages.size;
    }
    found.set(key, entry);
  }
  const rules = db.select().from(mailRule).all();
  const covered = (s: RuleSuggestion) =>
    rules.some(
      (r) =>
        (r.accountId === null || r.accountId === s.accountId) &&
        ((r.conditions.fromAddress ?? r.conditions.fromContains)?.toLowerCase() === s.fromAddress ||
          r.conditions.fromDomain?.toLowerCase().replace(/^@/, "") === s.fromAddress.split("@")[1]),
    );
  return [...found.values()]
    .filter((s) => s.count >= 2)
    .map(({ accountId, fromAddress, category, count }) => ({ fromAddress, accountId, category, count }))
    .filter((s) => !covered(s));
}
