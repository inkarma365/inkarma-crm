/**
 * Writing a draft with the assistant (docs/posta/DESIGN.md «Flusso»). This module only ever puts a
 * `mail_draft` row in `generazione` and then `da_approvare` (or back to what it was): approval and
 * sending belong to a person and to `server/mail/drafts.ts`.
 */
import { and, desc, eq, inArray, lt, notInArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailDraft, mailFolder, mailMessage, aiSkill } from "@/db/schema";
import { formatMailAddressList, normalizeEmail } from "@/domain/mail/addresses";
import { truncateUtf8 } from "@/domain/mail/text";
import type { DraftKind, DraftOut, DraftTone } from "@/domain/mail/types";
import { draftGenerateSchema, MAIL_LIMITS, type DraftGenerateInput } from "@/domain/mail/validation";
import { romeDateKey } from "@/domain/rome-time";
import type { Locale } from "@/i18n/locales";
import ai from "@/i18n/messages/mailsrv-ai";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { tFor } from "@/i18n/translate";
import { UserError, userError, userMessage } from "@/server/errors";
import { assertAccountAccess, canAccessAccount, canManageMail, mailboxNeedsHr, type MailUser } from "@/server/mail/access";
import { createDraft, findDraft, writeMeta, type DraftRow } from "@/server/mail/drafts";
import { publishMailEvent } from "@/server/mail/events";
import { getSettings } from "@/server/settings";
import { customerSummary, ownAddresses, promptMessage, type MessageRow } from "./context";
import { llmOf, type AiDeps } from "./deps";
import { jsonStringFieldStream } from "./json-stream";
import { kbForAccount } from "./kb";
import { llmError, ZERO_USAGE, type ChatMessage, type ChatRequest, type ChatResponse, type ChatUsage, type LlmPort } from "./openrouter";
import { buildDraftRequest, DRAFT_MESSAGES_MAX, parseDraft, SKILL_TOOLS } from "./prompts/draft";
import { clip } from "./prompts/shared";
import { skillsForAccount, type Skill } from "./skills";
import { budgetState, recordRun } from "./usage";

export const MAX_TOOL_ROUNDS = 4;
export const MAX_GENERATIONS_PER_USER = 2;
const GENERATION_TIMEOUT_MS = 5 * 60_000;
/** A `generazione` row older than this was left behind by a stopped process. */
export const STALE_GENERATION_MS = 10 * 60_000;
const SKILL_FILE_MAX = 100_000;

// Italian texts, for logs, stored diagnostics and comparisons; what is thrown carries the same key.
const italian = tFor(ai, "it");
export const AI_OFF = italian("off");
export const AI_OFF_FOR_ACCOUNT = italian("offForAccount");
export const BUDGET_WARNING = italian("budgetExceeded");

export type DraftDone = {
  draftId: string;
  version: number;
  subject: string;
  body: string;
  notes: string[];
  /** Only when someone with access to the mailbox reads Croatian: the same notes, or null. */
  aiNotesHr?: string[] | null;
  model: string;
  costUsd: number;
};

export type DraftEvent =
  | { type: "step"; step: string; draftId?: string }
  | { type: "delta"; text: string }
  | ({ type: "done" } & DraftDone)
  | { type: "error"; message: string };

type Account = typeof mailAccount.$inferSelect;
export type DraftSkills = { always: Skill[]; onDemand: Skill[] };

// ── Context ──────────────────────────────────────────────────────────────────────────────────

/** Other messages of the thread (not spam, trash or drafts), oldest first. */
function conversationOf(db: Db, target: MessageRow): MessageRow[] {
  const rows = db
    .select({ message: mailMessage })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .where(
      and(
        eq(mailMessage.accountId, target.accountId),
        eq(mailMessage.threadId, target.threadId),
        eq(mailMessage.draft, false),
        notInArray(mailFolder.specialUse, ["junk", "trash", "drafts"]),
      ),
    )
    .orderBy(desc(mailMessage.receivedAt))
    .limit(30)
    .all()
    .map((r) => r.message);
  // the same message in two folders counts once
  const seen = new Set([target.id, ...(target.messageId ? [target.messageId] : [])]);
  return rows
    .filter((m) => {
      if (seen.has(m.id) || (m.messageId && seen.has(m.messageId))) return false;
      seen.add(m.messageId ?? m.id);
      return true;
    })
    .slice(0, DRAFT_MESSAGES_MAX - 1)
    .reverse();
}

export type DraftSpec = {
  account: Account;
  kind: DraftKind;
  tone: DraftTone;
  instructions: string;
  model: string;
  target: MessageRow | null;
  /** First recipient, when there is no email being answered. */
  recipients: { name: string; address: string }[];
  current: { subject: string; body: string } | null;
  skills: DraftSkills;
};

/** The request for one draft, and the hash of the knowledge it carries. */
export function draftRequestFor(db: Db, spec: DraftSpec, now: Date): { request: ChatRequest; kbHash: string } {
  const settings = getSettings(db);
  const own = ownAddresses(db);
  const kb = kbForAccount(db, spec.account.id);
  const { target } = spec;
  // The customer is whoever the reply goes to: who we wrote to for our own message, else the
  // «Reply-To» before the «From» (as the draft's recipients). A forged «From» of a customer with the
  // attacker's «Reply-To» thus never pulls that customer's projects into a letter to the attacker.
  const other = target
    ? own.has(normalizeEmail(target.fromAddress))
      ? target.to[0]?.address
      : (target.replyTo[0]?.address ?? target.fromAddress)
    : spec.recipients[0]?.address;
  const request = buildDraftRequest({
    model: spec.model,
    baseInstructions: settings.ai.baseInstructions,
    companyName: settings.company.name,
    mailbox: spec.account,
    kb: kb.docs,
    skills: spec.skills,
    kind: spec.kind,
    tone: spec.tone,
    instructions: spec.instructions,
    customer: other ? customerSummary(db, other, now) : null,
    conversation: target ? conversationOf(db, target).map((m) => promptMessage(m, own)) : [],
    target: target ? promptMessage(target, own) : null,
    recipients: formatMailAddressList(spec.recipients),
    current: spec.current,
    today: romeDateKey(now),
    withHr: mailboxNeedsHr(db, spec.account.id),
  });
  return { request, kbHash: kb.hash };
}

// ── The model ────────────────────────────────────────────────────────────────────────────────

/** What was spent so far, also when the generation fails halfway. */
export type Meter = { model: string; usage: ChatUsage };

export const newMeter = (model: string): Meter => ({ model, usage: { ...ZERO_USAGE } });

/** What it returns is read by the model, not by a person: Italian like the prompt. */
function runTool(
  name: string,
  rawArguments: string,
  skills: DraftSkills,
  loaded: Set<string>,
  onStep: (s: string) => void,
  locale: Locale,
): string {
  let args: { name?: unknown; path?: unknown };
  try {
    args = JSON.parse(rawArguments || "{}") as typeof args;
  } catch {
    // i18n: data (tool result for the model)
    return "Argomenti non validi.";
  }
  const skill = [...skills.onDemand, ...skills.always].find((s) => s.name === args.name);
  // i18n: data (tool result for the model)
  if (!skill) return "Skill non trovata.";
  if (name === SKILL_TOOLS.load) {
    if (!loaded.has(skill.name)) onStep(tFor(ai, locale)("step.loadingSkill", { name: skill.name }));
    loaded.add(skill.name);
    const files = skill.files.map((f) => f.path).join(", ");
    return `${skill.body}\n\n${files ? `File della skill: ${files}` : "La skill non ha altri file."}`;
  }
  if (name === SKILL_TOOLS.read) {
    const file = skill.files.find((f) => f.path === args.path);
    // i18n: data (tool result for the model)
    if (!file) return "File non trovato.";
    loaded.add(skill.name);
    return clip(file.content, SKILL_FILE_MAX);
  }
  // i18n: data (tool result for the model)
  return "Strumento sconosciuto.";
}

/**
 * Calls the model, answering its skill requests for at most `MAX_TOOL_ROUNDS` rounds. Every round is
 * streamed: the text of `body` is handed to `onDelta` as it is written.
 */
export async function runDraftModel(
  llm: LlmPort,
  request: ChatRequest,
  skills: DraftSkills,
  {
    meter,
    signal,
    onStep = () => {},
    onDelta = () => {},
    locale = "it",
  }: { meter: Meter; signal?: AbortSignal; onStep?: (step: string) => void; onDelta?: (text: string) => void; locale?: Locale },
): Promise<{ out: DraftOut; skillsUsed: string[] }> {
  const messages: ChatMessage[] = [...request.messages];
  const loaded = new Set<string>();
  for (let round = 0; ; round++) {
    const last = round >= MAX_TOOL_ROUNDS;
    const body = jsonStringFieldStream("body");
    let writing = false;
    let response: ChatResponse | null = null;
    const stream = llm.chatStream({
      ...request,
      messages: [...messages],
      ...(request.tools && last ? { tool_choice: "none" as const } : {}),
      signal,
    });
    for await (const delta of stream) {
      if (delta.type === "done") {
        response = delta.response;
        continue;
      }
      const text = body(delta.text);
      if (!text) continue;
      if (!writing) onStep(tFor(ai, locale)("step.writing"));
      writing = true;
      onDelta(text);
    }
    if (!response) throw llmError("risposta", "llm.noAnswer");
    meter.model = response.model;
    meter.usage = {
      promptTokens: meter.usage.promptTokens + response.usage.promptTokens,
      completionTokens: meter.usage.completionTokens + response.usage.completionTokens,
      cachedTokens: meter.usage.cachedTokens + response.usage.cachedTokens,
      costUsd: meter.usage.costUsd + response.usage.costUsd,
    };
    if (response.toolCalls.length && request.tools && !last) {
      messages.push({
        role: "assistant",
        content: response.content || null,
        tool_calls: response.toolCalls,
        ...(response.reasoningDetails ? { reasoning_details: response.reasoningDetails } : {}),
      });
      for (const call of response.toolCalls) {
        const content = runTool(call.function.name, call.function.arguments, skills, loaded, onStep, locale);
        messages.push({ role: "tool", tool_call_id: call.id, content });
      }
      continue;
    }
    const out = parseDraft(response.content, { withHr: !!(request.response_format?.json_schema.schema as { properties?: Record<string, unknown> })?.properties?.notesHr });
    if (!out) {
      throw llmError("risposta", response.finishReason === "length" ? "llm.truncated" : "llm.unreadableDraft");
    }
    return { out, skillsUsed: [...new Set([...skills.always.map((s) => s.name), ...loaded])] };
  }
}

// ── The draft row ────────────────────────────────────────────────────────────────────────────

const announce = (accountId: string, id: string) => publishMailEvent({ type: "draft:update", accountId, ids: [id] });

/** Statuses the assistant may start from. */
const WRITABLE = ["bozza", "da_approvare"] as const;

type Claim = { row: DraftRow; previous: DraftRow["status"] | null };

/** Puts the row in `generazione` (creating it first when needed). `previous` null = it is new. */
function claimDraft(
  db: Db,
  user: MailUser,
  existing: DraftRow | null,
  create: { accountId: string; kind: DraftKind; replyToMessageId: string | null },
  automatic: boolean,
  now: Date,
  origin: "ai" | "api",
): Claim {
  let row = existing;
  if (!row) {
    const created = createDraft(db, user, create, { now });
    db.update(mailDraft)
      .set({ status: "generazione", origin, ...(automatic ? { createdById: null } : {}) })
      .where(eq(mailDraft.id, created.id))
      .run();
    row = db.select().from(mailDraft).where(eq(mailDraft.id, created.id)).get()!;
    announce(row.accountId, row.id);
    return { row, previous: null };
  }
  if (row.status === "generazione") throw userError(ai, "draft.alreadyWriting");
  if (!(WRITABLE as readonly string[]).includes(row.status)) {
    throw userError(ai, "draft.notRewritable");
  }
  const claimed = db
    .update(mailDraft)
    .set({ status: "generazione", updatedAt: now })
    .where(and(eq(mailDraft.id, row.id), eq(mailDraft.version, row.version), inArray(mailDraft.status, [...WRITABLE])))
    .run().changes;
  if (!Number(claimed)) throw userError(mailErrors, "drafts.stale");
  announce(row.accountId, row.id);
  return { row, previous: row.status };
}

/** Matches the row only if nobody discarded or changed it while the model was writing. */
const stillClaimed = (row: DraftRow) =>
  and(eq(mailDraft.id, row.id), eq(mailDraft.version, row.version), eq(mailDraft.status, "generazione"));

/** After a failure: the old content was never touched, so only the status goes back. */
function release(db: Db, { row, previous }: Claim): void {
  if (previous === null) db.delete(mailDraft).where(stillClaimed(row)).run();
  else db.update(mailDraft).set({ status: previous }).where(stillClaimed(row)).run();
  announce(row.accountId, row.id);
}

/** Rows left in `generazione` by a process that stopped while writing. */
export function recoverStaleGenerations(db: Db, now: Date): void {
  const stale = db
    .select()
    .from(mailDraft)
    .where(and(eq(mailDraft.status, "generazione"), lt(mailDraft.updatedAt, new Date(now.getTime() - STALE_GENERATION_MS))))
    .all();
  for (const row of stale) {
    if (!row.body && row.createdById === null) db.delete(mailDraft).where(stillClaimed(row)).run();
    else db.update(mailDraft).set({ status: row.body ? "da_approvare" : "bozza", updatedAt: now }).where(stillClaimed(row)).run();
    announce(row.accountId, row.id);
  }
}

// ── Generation ───────────────────────────────────────────────────────────────────────────────

type Resolved = {
  draft: DraftRow | null;
  /** The email being answered or forwarded (null: a new one, or the original is gone). */
  target: MessageRow | null;
  account: Account;
};

/** What the request is about, checked against the user's mailboxes. Foreign ids are «not found». */
function resolve(db: Db, user: MailUser, req: ReturnType<typeof draftGenerateSchema.parse>): Resolved {
  const draft = req.draftId ? findDraft(db, user, req.draftId) : null;
  const kind = draft?.kind ?? req.kind;
  const messageId = draft ? draft.replyToMessageId : req.messageId;
  let target: MessageRow | null = null;
  if (messageId) {
    target = db.select().from(mailMessage).where(eq(mailMessage.id, messageId)).get() ?? null;
    if (!target || !canAccessAccount(db, user, target.accountId)) throw userError(mailErrors, "message.notFound");
  } else if (draft?.threadId && kind !== "nuova") {
    // the original was deleted or moved: the latest message of the conversation stands in
    target =
      db
        .select()
        .from(mailMessage)
        .where(and(eq(mailMessage.threadId, draft.threadId), eq(mailMessage.accountId, draft.accountId)))
        .orderBy(desc(mailMessage.receivedAt))
        .get() ?? null;
  }
  if (!draft && kind !== "nuova" && !target) throw userError(mailErrors, "message.notFound");
  const accountId = draft?.accountId ?? target?.accountId ?? req.accountId;
  if (!accountId) throw userError(mailErrors, "drafts.notFound");
  assertAccountAccess(db, user, accountId);
  const account = db.select().from(mailAccount).where(eq(mailAccount.id, accountId)).get()!;
  return { draft, target: kind === "nuova" ? null : target, account };
}

/** Throws `UserError` («… non trovata») when the request points at something the user may not see. */
export function checkGenerateAccess(db: Db, user: MailUser, input: DraftGenerateInput, deps?: AiDeps): void {
  const { target, account } = resolve(db, user, draftGenerateSchema.parse(input));
  if (!deps) return;
  // the same refusals `writeDraft` raises, so a caller learns of them before spending any quota
  assertAiAllowed(db, account, target);
  if (!llmOf(deps)) throw new UserError(AI_OFF);
}

/** `aiEnabled` of the mailbox that writes and of the one the quoted email lives in. */
export function assertAiAllowed(db: Db, account: Account, target: MessageRow | null): void {
  const source =
    target && target.accountId !== account.id
      ? db.select({ aiEnabled: mailAccount.aiEnabled }).from(mailAccount).where(eq(mailAccount.id, target.accountId)).get()
      : account;
  if (!account.aiEnabled || !source?.aiEnabled) throw userError(ai, "offForAccount");
}

/** The mailbox's skills; with `skillIds`, only those, in full. Operators choose among the mailbox's own. */
function chooseSkills(db: Db, user: MailUser, accountId: string, skillIds: string[] | undefined): DraftSkills {
  const assigned = skillsForAccount(db, accountId);
  if (!skillIds) return assigned;
  const pool = canManageMail(user)
    ? db.select().from(aiSkill).where(eq(aiSkill.enabled, true)).all()
    : [...assigned.always, ...assigned.onDemand];
  return { always: pool.filter((s) => skillIds.includes(s.id)), onDemand: [] };
}

export type WriteOptions = {
  /** An automatic draft: nobody asked for it, nobody owns it. */
  automatic?: boolean;
  signal?: AbortSignal;
  /** Language of the progress steps (default Italian). */
  locale?: Locale;
  /** `api`: written for an external agent (default `ai`). */
  origin?: "ai" | "api";
};

/**
 * Writes one draft from a validated request: claims the row, calls the model, saves the result as
 * `da_approvare`. On any failure the draft is as it was before and the error is thrown.
 */
export async function writeDraft(
  db: Db,
  user: MailUser,
  input: DraftGenerateInput,
  deps: AiDeps,
  onEvent: (event: DraftEvent) => void,
  { automatic = false, signal, locale = "it", origin = "ai" }: WriteOptions = {},
): Promise<DraftDone> {
  const req = draftGenerateSchema.parse(input);
  const { draft, target, account } = resolve(db, user, req);
  assertAiAllowed(db, account, target);
  const llm = llmOf(deps);
  if (!llm) throw userError(ai, "off");

  const settings = getSettings(db);
  const kind = draft?.kind ?? req.kind;
  const model = req.model ?? account.draftModel ?? settings.ai.defaultDraftModel;
  const skills = chooseSkills(db, user, account.id, req.skillIds);
  const claim = claimDraft(
    db,
    user,
    draft,
    { accountId: account.id, kind, replyToMessageId: target?.id ?? null },
    automatic,
    deps.now(),
    origin,
  );
  const { row } = claim;
  const meter = newMeter(model);
  const started = deps.now().getTime();
  const timeout = AbortSignal.timeout(GENERATION_TIMEOUT_MS);
  const run = (status: "ok" | "errore", error: string | null) =>
    recordRun(db, {
      kind: req.revise ? "revisione" : "bozza",
      accountId: account.id,
      messageId: target?.id ?? null,
      draftId: row.id,
      userId: automatic ? null : user.id,
      model: meter.model,
      status,
      usage: meter.usage,
      durationMs: deps.now().getTime() - started,
      error,
      now: deps.now(),
    });
  let recorded = false;

  try {
    onEvent({ type: "step", step: tFor(ai, locale)("step.reading"), draftId: row.id });
    if (budgetState(db, settings, deps.now()).exceeded) onEvent({ type: "step", step: tFor(ai, locale)("budgetExceeded") });
    const { request, kbHash } = draftRequestFor(
      db,
      {
        account,
        kind,
        tone: req.tone,
        instructions: req.instructions,
        model,
        target,
        recipients: row.to,
        current: req.revise ? { subject: row.subject, body: row.body } : null,
        skills,
      },
      deps.now(),
    );
    const { out, skillsUsed } = await runDraftModel(llm, request, skills, {
      meter,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      onStep: (step) => onEvent({ type: "step", step }),
      onDelta: (text) => onEvent({ type: "delta", text }),
      locale,
    });
    const runId = run("ok", null);
    recorded = true;

    // on a new message the subject the person already typed stays, unless asked to rewrite
    const keepSubject = kind === "nuova" && !req.revise && row.subject;
    const subject = (keepSubject ? row.subject : (out.subject ?? row.subject)).slice(0, MAIL_LIMITS.subject);
    const body = truncateUtf8(out.body, MAIL_LIMITS.bodyBytes).text;
    const saved = db
      .update(mailDraft)
      .set({
        status: "da_approvare",
        origin,
        subject,
        body,
        instructions: req.instructions,
        tone: req.tone,
        aiNotes: out.notes,
        aiRunId: runId,
        model: meter.model,
        skillsUsed,
        kbHash,
        error: null,
        version: row.version + 1,
        updatedAt: deps.now(),
      })
      .where(stillClaimed(row))
      .run().changes;
    if (!Number(saved)) throw userError(ai, "draft.changedWhileWriting");
    writeMeta(db, row.id, { aiNotesHr: out.notesHr ?? null, aiNotesHrRunId: runId });
    announce(row.accountId, row.id);
    const done: DraftDone = {
      draftId: row.id,
      version: row.version + 1,
      subject,
      body,
      notes: out.notes,
      // lets the editor show them even if reloading the draft fails
      ...(mailboxNeedsHr(db, account.id) ? { aiNotesHr: out.notesHr ?? null } : {}),
      model: meter.model,
      costUsd: meter.usage.costUsd,
    };
    onEvent({ type: "done", ...done });
    return done;
  } catch (e) {
    const failure =
      timeout.aborted && !signal?.aborted ? llmError("timeout", "llm.tooSlow") : e;
    if (!recorded) run("errore", failure instanceof UserError ? failure.message : italian("draft.failed"));
    release(db, claim);
    throw failure;
  }
}

const running = globalThis as { __crmAiGenerations?: Map<string, number> };

/**
 * One of the user's `MAX_GENERATIONS_PER_USER` concurrent generation slots. Returns the function that
 * gives it back (call it in a `finally`), or null when the user already has them all running.
 * Shared by the web UI and the external API: a service account counts as one user.
 */
export function acquireGenerationSlot(userId: string): (() => void) | null {
  const counts = (running.__crmAiGenerations ??= new Map());
  if ((counts.get(userId) ?? 0) >= MAX_GENERATIONS_PER_USER) return null;
  counts.set(userId, (counts.get(userId) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (counts.get(userId) ?? 1) - 1;
    if (left > 0) counts.set(userId, left);
    else counts.delete(userId);
  };
}

/** The message for the user; unexpected errors are logged without any mail content. */
export function draftErrorMessage(e: unknown, locale: Locale = "it"): string {
  if (e instanceof UserError) return userMessage(e, "ai:bozza", locale);
  console.error("[ai:bozza]", e instanceof Error ? e.message : "errore");
  return tFor(ai, locale)("draft.failed");
}

/**
 * «Prepara bozza» / «Riscrivi»: reports progress through `onEvent` and never throws. At most two at
 * a time per user. Over budget it still writes, saying so. null = failed (an `error` event was sent).
 */
export async function generateDraft(
  db: Db,
  user: MailUser,
  req: DraftGenerateInput,
  deps: AiDeps,
  onEvent: (event: DraftEvent) => void,
  { signal, locale = "it" }: { signal?: AbortSignal; locale?: Locale } = {},
): Promise<DraftDone | null> {
  const release = acquireGenerationSlot(user.id);
  if (!release) {
    onEvent({ type: "error", message: tFor(ai, locale)("draft.tooMany") });
    return null;
  }
  try {
    return await writeDraft(db, user, req, deps, onEvent, { signal, locale });
  } catch (e) {
    onEvent({ type: "error", message: draftErrorMessage(e, locale) });
    return null;
  } finally {
    release();
  }
}
