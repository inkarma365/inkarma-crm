import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { apiAction, apiKey, customer, job, jobAssignee, mailMessage, user, type API_ACTION_KINDS, type API_ACTION_STATUSES, type StorageId } from "@/db/schema";
import { isTerminal, type Status } from "@/domain/status";
import type { Locale } from "@/i18n/locales";
import messages from "@/i18n/messages/approvals";
import { tFor } from "@/i18n/translate";
import type { Deps } from "@/server/deps";
import { UserError, userError } from "@/server/errors";
import { createShare, parseRecipientEmails } from "@/server/files/shares";
import { isCleanPath } from "@/server/files/shares-access";
import { getDriver, normalizeDrivePath } from "@/server/files/storage";
import { manualStatusError, changeStatusManually, sendQuote, validateQuote } from "@/server/quote";
import { sendReceiptEmail } from "@/server/receipt-email";
import { ApiError, conflict, notFound, quotaExceeded, unprocessable } from "./errors";
import { consumeQuota } from "./quota";
import type { ApiPrincipal } from "./auth";

/*
 * The human approval queue (docs/api/DESIGN.md §7). An agent only ever PROPOSES: proposing writes
 * one `api_action` row and notifies the people who may decide, it never sends a message, creates a
 * share, a link or a token. A person approves (or rejects) in /approvazioni: approving re-checks the
 * state of the world, then calls the existing service functions with that person as the actor.
 *
 * Nothing stored in `result` or shown to the API is a token, a public URL or a WhatsApp URL.
 */

export type ApiActionKind = (typeof API_ACTION_KINDS)[number];
export type ApiActionStatus = (typeof API_ACTION_STATUSES)[number];
export type ActionRow = typeof apiAction.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;
/** A pending request older than this is `expired` (the worker) and can no longer be approved. */
export const ACTION_EXPIRY_MS = 7 * DAY_MS;
/** How long a customer's contact change by a service account keeps the warning on (spec §7). */
export const CONTACT_WARNING_MS = 7 * DAY_MS;
export const SHARE_MAX_DAYS = 30;
export const SHARE_MAX_RECIPIENTS = 5;
export const SHARE_MAX_PATHS = 20;

const KIND_KEYS = {
  "quote.send": "kind.quoteSend",
  "receipt.send": "kind.receiptSend",
  "status.notify": "kind.statusNotify",
  "share.create": "kind.shareCreate",
} as const satisfies Record<ApiActionKind, string>;

export const kindLabel = (kind: ApiActionKind, locale: Locale = "it") => tFor(messages, locale)(KIND_KEYS[kind]);

/** The Italian texts stored in `api_action.error`. */
const stored = tFor(messages, "it");

// ── payloads (stored as JSON, validated at proposal) ─────────────────────────────────────────

/** What the agent asks, per kind. The snapshot fields (`expected…`, `customer…`) are set at proposal. */
export type ProposalInputs = {
  "quote.send": { jobId: string; amountCents: number; description: string; attachPdf?: boolean };
  "receipt.send": { jobId: string };
  "status.notify": { jobId: string; status: Status };
  "share.create": {
    storage: StorageId;
    paths: string[];
    title: string;
    message?: string | null;
    expiresAt: Date;
    recipients: string[];
    customerId?: string | null;
  };
};

type ContactSnapshot = { customerEmail: string | null; customerPhone: string | null };
export type QuotePayload = ContactSnapshot & { jobId: string; amountCents: number; description: string; attachPdf: boolean; expectedVersion: number };
export type ReceiptPayload = ContactSnapshot & { jobId: string };
export type StatusPayload = ContactSnapshot & { jobId: string; to: Status; expectedFrom: Status };
export type SharePayload = {
  storage: StorageId;
  paths: string[];
  title: string;
  message: string | null;
  /** ISO 8601 instant. */
  expiresAt: string;
  customerId: string | null;
  /** How each recipient was known when the agent asked (see `recipientSource`). */
  recipientSources: Record<string, RecipientSource>;
};

/** Why an address is "known": it is a customer's email, or only the sender of a received email (anyone can plant that). */
export type RecipientSource = "customer" | "sender";

// ── people ───────────────────────────────────────────────────────────────────────────────────

type Person = { id: string; role: string | null };

/** A real, active person (never a service account, never a deactivated user), or null. */
function loadPerson(db: Db, userId: string): Person | null {
  const u = db.select({ id: user.id, role: user.role, isService: user.isService, banned: user.banned }).from(user).where(eq(user.id, userId)).get();
  if (!u || u.isService || u.banned) return null;
  return { id: u.id, role: u.role };
}

const isJobKind = (kind: ApiActionKind) => kind !== "share.create";

/**
 * Who may decide: for the project's actions its assignees or an admin, for shares an admin. A
 * service account or a deactivated user never can.
 */
export function canApprove(db: Db, userId: string, a: Pick<ActionRow, "kind" | "targetType" | "targetId">): boolean {
  const p = loadPerson(db, userId);
  if (!p) return false;
  if (p.role === "admin") return true;
  if (!isJobKind(a.kind) || a.targetType !== "job") return false;
  return !!db.select({ u: jobAssignee.userId }).from(jobAssignee).where(and(eq(jobAssignee.jobId, a.targetId), eq(jobAssignee.userId, userId))).get();
}

/** The people to tell about a new request: admins, plus the project's assignees for a project's action. */
export function approverIds(db: Db, a: Pick<ActionRow, "kind" | "targetType" | "targetId">): string[] {
  const active = and(eq(user.isService, false), or(isNull(user.banned), eq(user.banned, false)));
  const admins = db.select({ id: user.id }).from(user).where(and(eq(user.role, "admin"), active)).all();
  const assignees =
    isJobKind(a.kind) && a.targetType === "job"
      ? db
          .select({ id: user.id })
          .from(jobAssignee)
          .innerJoin(user, eq(user.id, jobAssignee.userId))
          .where(and(eq(jobAssignee.jobId, a.targetId), active))
          .all()
      : [];
  return [...new Set([...admins, ...assignees].map((x) => x.id))];
}

/** SQL condition on `api_action` rows this person may decide: `undefined` = all, `null` = none. */
function eligibleCond(db: Db, userId: string): SQL | undefined | null {
  const p = loadPerson(db, userId);
  if (!p) return null;
  if (p.role === "admin") return undefined;
  return and(
    eq(apiAction.targetType, "job"),
    sql`${apiAction.kind} <> 'share.create'`,
    sql`exists (select 1 from ${jobAssignee} where ${jobAssignee.jobId} = ${apiAction.targetId} and ${jobAssignee.userId} = ${userId})`,
  );
}

// ── proposal ─────────────────────────────────────────────────────────────────────────────────

/**
 * One answer for "this address is not known to the CRM" and "this path does not exist": with
 * different messages a key that may only propose shares could probe the drive and the address book.
 */
const shareUnavailable = () => invalid("request", "A path or a recipient cannot be used for a share request");
const invalid = (field: string, message: string) => new ApiError(422, "validation_failed", "Invalid input", { fields: { [field]: message } });
const normEmail = (e: string | null | undefined) => e?.trim().toLowerCase() || null;
const normPhone = (p: string | null | undefined) => p?.trim() || null;

function loadJobWithCustomer(db: Db, jobId: string) {
  return db.select({ job, customer }).from(job).innerJoin(customer, eq(customer.id, job.customerId)).where(eq(job.id, jobId)).get();
}

/** Customers (of the given ids or owning one of the addresses) whose contact a service account changed in the last 7 days. */
function contactRecentlyChanged(db: Db, now: Date, ids: string[], emails: string[]): boolean {
  const since = new Date(now.getTime() - CONTACT_WARNING_MS);
  const match: SQL[] = [];
  if (ids.length) match.push(inArray(customer.id, ids));
  if (emails.length) match.push(inArray(sql`lower(${customer.email})`, emails));
  if (match.length === 0) return false;
  return !!db
    .select({ id: customer.id })
    .from(customer)
    .where(and(or(...match), gt(customer.contactChangedByServiceAt, since)))
    .get();
}

/**
 * Provenance of an address: a customer's email (with the customer), the sender of a message in a
 * synced mailbox only, or unknown. A sender can be planted by anyone who writes to us, so the
 * approval page flags it.
 */
export function recipientSource(db: Db, email: string): { source: RecipientSource; customerId: string | null; customerName: string | null } | null {
  const e = email.trim().toLowerCase();
  const c = db
    .select({ id: customer.id, name: customer.name, companyName: customer.companyName, kind: customer.kind })
    .from(customer)
    .where(sql`lower(${customer.email}) = ${e}`)
    .get();
  if (c) return { source: "customer", customerId: c.id, customerName: c.kind === "azienda" && c.companyName ? c.companyName : c.name };
  if (db.select({ id: mailMessage.id }).from(mailMessage).where(eq(mailMessage.fromAddress, e)).limit(1).get()) return { source: "sender", customerId: null, customerName: null };
  return null;
}

/** An address already known to the CRM: a customer's email or the sender of a message in a synced mailbox. */
export function isKnownAddress(db: Db, email: string): boolean {
  return recipientSource(db, email) !== null;
}

type Draft = { payload: Record<string, unknown>; recipients: string[]; targetType: string; targetId: string; customerIds: string[]; emails: string[] };

function proposeJobAction(db: Db, kind: Exclude<ApiActionKind, "share.create">, input: ProposalInputs["quote.send"] | ProposalInputs["receipt.send"] | ProposalInputs["status.notify"]): Draft {
  const row = loadJobWithCustomer(db, input.jobId);
  if (!row) throw notFound();
  if (isTerminal(row.job.status)) throw conflict("The project is closed: nothing can be sent for it");
  const email = normEmail(row.customer.email);
  const phone = normPhone(row.customer.phone);
  const snapshot: ContactSnapshot = { customerEmail: email, customerPhone: phone };
  const base = { targetType: "job", targetId: row.job.id, customerIds: [row.customer.id], emails: [] as string[], recipients: email ? [email] : [] };

  if (kind === "quote.send") {
    const q = input as ProposalInputs["quote.send"];
    let description: string;
    try {
      description = validateQuote(q.amountCents, q.description);
    } catch (e) {
      throw e instanceof UserError ? unprocessable(e.message) : e;
    }
    if (!email) throw unprocessable("The customer has no email address: the quote cannot be sent");
    const payload: QuotePayload = { ...snapshot, jobId: row.job.id, amountCents: q.amountCents, description, attachPdf: q.attachPdf === true, expectedVersion: row.job.quoteVersion };
    return { ...base, payload };
  }
  if (kind === "receipt.send") {
    if (!email) throw unprocessable("The customer has no email address: the project sheet cannot be sent");
    const payload: ReceiptPayload = { ...snapshot, jobId: row.job.id };
    return { ...base, payload };
  }
  const s = input as ProposalInputs["status.notify"];
  const blocked = manualStatusError(s.status, row.job.status);
  if (blocked) throw unprocessable("This status cannot be reached by a notification request: use the quote flow for proposta_inviata");
  if (s.status === row.job.status) throw conflict("The project is already in this status");
  if (!email && !phone) throw unprocessable("The customer has neither an email address nor a phone number");
  const payload: StatusPayload = { ...snapshot, jobId: row.job.id, to: s.status, expectedFrom: row.job.status };
  return { ...base, payload };
}

async function proposeShare(db: Db, input: ProposalInputs["share.create"], now: Date): Promise<Draft> {
  const title = input.title.trim();
  if (!title || title.length > 200) throw invalid("title", "Expected a title of 1 to 200 characters");
  const message = input.message?.trim() || null;
  if (message && message.length > 2000) throw invalid("message", "At most 2000 characters");

  const expires = input.expiresAt;
  if (!(expires instanceof Date) || Number.isNaN(expires.getTime()) || expires.getTime() <= now.getTime()) throw invalid("expiresAt", "The expiry must be in the future");
  if (expires.getTime() > now.getTime() + SHARE_MAX_DAYS * DAY_MS) throw invalid("expiresAt", `The expiry can be at most ${SHARE_MAX_DAYS} days away`);

  let recipients: string[];
  try {
    recipients = parseRecipientEmails(input.recipients, SHARE_MAX_RECIPIENTS);
  } catch (e) {
    throw invalid("recipients", e instanceof UserError ? "Invalid address or more than 5 recipients" : "Invalid recipients");
  }
  const recipientSources: Record<string, RecipientSource> = {};
  for (const r of recipients) {
    const known = recipientSource(db, r);
    if (known) recipientSources[r] = known.source;
    if (!known) throw shareUnavailable();
  }

  let paths: string[];
  try {
    paths = [...new Set(input.paths.map((p) => normalizeDrivePath(p)))];
  } catch {
    throw invalid("paths", "Invalid path");
  }
  if (paths.length === 0 || paths.length > SHARE_MAX_PATHS) throw invalid("paths", `Expected 1 to ${SHARE_MAX_PATHS} paths`);
  for (const p of paths) if (p === "" || !isCleanPath(p)) throw invalid("paths", "Invalid path");
  try {
    const driver = getDriver(input.storage);
    for (const p of paths) if (!(await driver.stat(p))) throw shareUnavailable();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (e instanceof UserError) throw unprocessable("The storage is not available");
    throw e;
  }

  const customerId = input.customerId || null;
  if (customerId && !db.select({ id: customer.id }).from(customer).where(eq(customer.id, customerId)).get()) throw invalid("customerId", "Customer not found");

  const payload: SharePayload = { storage: input.storage, paths, title, message, expiresAt: expires.toISOString(), customerId, recipientSources };
  return { payload, recipients, targetType: "files", targetId: input.storage, customerIds: customerId ? [customerId] : [], emails: recipients };
}

/**
 * Records a request for approval and tells the people who may decide. Validates everything, takes
 * one unit of the `approvals` quota (after validation, so a refused request costs nothing), writes
 * nothing else. Throws `ApiError`. Never sends anything and never creates a share, link or token.
 */
export async function proposeAction<K extends ApiActionKind>(
  db: Db,
  principal: Pick<ApiPrincipal, "apiKey" | "user" | "quotas">,
  kind: K,
  input: ProposalInputs[K],
  deps: Pick<Deps, "now" | "notify">,
): Promise<ActionRow> {
  const now = deps.now();
  const draft =
    kind === "share.create"
      ? await proposeShare(db, input as ProposalInputs["share.create"], now)
      : proposeJobAction(db, kind as Exclude<ApiActionKind, "share.create">, input as ProposalInputs["quote.send"]);

  if (!consumeQuota(db, principal.apiKey.id, "approvals", 1, principal.quotas.approvals, now)) throw quotaExceeded("approvals");

  const row = db
    .insert(apiAction)
    .values({
      id: crypto.randomUUID(),
      apiKeyId: principal.apiKey.id,
      userId: principal.user.id,
      kind,
      status: "pending",
      targetType: draft.targetType,
      targetId: draft.targetId,
      payload: draft.payload,
      recipients: draft.recipients,
      result: null,
      error: null,
      createdAt: now,
      decidedById: null,
      decidedAt: null,
      contactChangedWarning: contactRecentlyChanged(db, now, draft.customerIds, draft.emails),
    })
    .returning()
    .get();

  const userIds = approverIds(db, row);
  if (userIds.length > 0) {
    const code = row.targetType === "job" ? db.select({ code: job.code }).from(job).where(eq(job.id, row.targetId)).get()?.code : null;
    // fixed wording: nothing the agent wrote ends up in a push or an email
    await deps
      .notify({
        userIds,
        text: (locale) => {
          const t = tFor(messages, locale);
          const params = { kind: kindLabel(kind, locale), code: code ?? "", key: principal.apiKey.name };
          return { title: t("notify.title"), body: code ? t("notify.bodyProject", params) : t("notify.body", params) };
        },
        url: "/approvazioni",
        tag: "approvazioni",
      })
      .catch((e) => console.error("[approvals] notify failed", e instanceof Error ? e.message : e));
  }
  return row;
}

// ── decision ─────────────────────────────────────────────────────────────────────────────────

export const ACTION_NOT_FOUND = messages.it.error.notFound;
export const ACTION_NOT_ALLOWED = messages.it.error.notAllowed;
export const ACTION_ALREADY_DECIDED = messages.it.error.alreadyDecided;

export type ActionResult = Record<string, string | number | boolean | null>;
export type ApprovalOutcome = {
  status: "done" | "failed";
  error: string | null;
  result: ActionResult | null;
  /** For a status change: the wa.me link the approving person may open. Shown once, never stored. */
  whatsappUrl: string | null;
};

function sameContact(c: { email: string | null; phone: string | null }, snap: ContactSnapshot, withPhone: boolean): boolean {
  return normEmail(c.email) === snap.customerEmail && (!withPhone || normPhone(c.phone) === snap.customerPhone);
}

/** The project and its customer, re-checked at approval time. Throws a UserError (Italian) when it no longer holds. */
function recheckJob(db: Db, a: ActionRow, snap: ContactSnapshot, withPhone: boolean) {
  const jobId = (a.payload as { jobId: string }).jobId;
  const row = loadJobWithCustomer(db, jobId);
  if (!row) throw userError(messages, "error.projectGone");
  if (isTerminal(row.job.status)) throw userError(messages, "error.projectClosed");
  if (!sameContact(row.customer, snap, withPhone)) throw userError(messages, "error.customerChanged");
  return row;
}

async function execute(db: Db, a: ActionRow, human: Person, deps: Deps): Promise<{ result: ActionResult; error?: string; whatsappUrl?: string }> {
  if (a.kind === "quote.send") {
    const p = a.payload as QuotePayload;
    const row = recheckJob(db, a, p, false);
    if (row.job.quoteVersion !== p.expectedVersion) throw userError(messages, "error.quoteChanged");
    const r = await sendQuote(
      db,
      { jobId: p.jobId, amountCents: p.amountCents, description: p.description, byUserId: human.id, expectedVersion: p.expectedVersion, attachPdf: p.attachPdf },
      deps,
    );
    const result: ActionResult = { version: r.version, emailStatus: r.emailStatus };
    if (r.emailStatus === "errore") return { result, error: stored("error.quoteEmailFailed", { version: r.version }) };
    return { result };
  }
  if (a.kind === "receipt.send") {
    const p = a.payload as ReceiptPayload;
    recheckJob(db, a, p, false);
    await sendReceiptEmail(db, { jobId: p.jobId, byUserId: human.id }, deps);
    return { result: { emailStatus: "inviata" } };
  }
  if (a.kind === "status.notify") {
    const p = a.payload as StatusPayload;
    const row = recheckJob(db, a, p, true);
    if (row.job.status !== p.expectedFrom) throw userError(messages, "error.statusChanged");
    const r = await changeStatusManually(db, { jobId: p.jobId, to: p.to, expectedFrom: p.expectedFrom, byUserId: human.id, sendEmail: true }, deps);
    const result: ActionResult = { status: p.to, emailStatus: r.emailStatus };
    const whatsappUrl = r.whatsappUrl ?? undefined;
    if (r.emailStatus === "errore") return { result, whatsappUrl, error: stored("error.statusEmailFailed") };
    return { result, whatsappUrl };
  }
  // share.create
  const p = a.payload as SharePayload;
  for (const r of a.recipients) {
    if (!isKnownAddress(db, r)) throw userError(messages, "error.addressUnknown", { address: r });
  }
  const { share, recipients } = await createShare(
    db,
    {
      kind: "link",
      storage: p.storage,
      paths: p.paths,
      title: p.title,
      message: p.message,
      expiresAt: new Date(p.expiresAt),
      customerId: p.customerId,
      recipients: a.recipients,
      notifyOnDownload: true,
      proposedByActionId: a.id,
    },
    human.id,
    deps,
  );
  const failed = recipients.filter((r) => r.emailStatus === "errore").length;
  const result: ActionResult = { shareId: share.id, recipientsSent: recipients.length - failed, recipientsFailed: failed };
  if (failed > 0) return { result, error: stored("error.shareEmailsFailed", { failed, total: recipients.length }) };
  return { result };
}

/** The pending request, decided now by a person: one conditional UPDATE, so two clicks never both win. */
function decide(db: Db, id: string, human: Person, to: "approved" | "rejected", now: Date): ActionRow {
  const a = db.select().from(apiAction).where(eq(apiAction.id, id)).get();
  if (!a) throw userError(messages, "error.notFound");
  if (!canApprove(db, human.id, a)) throw userError(messages, "error.notAllowed");
  const r = db
    .update(apiAction)
    .set({ status: to, decidedById: human.id, decidedAt: now })
    .where(and(eq(apiAction.id, id), eq(apiAction.status, "pending"), gt(apiAction.createdAt, new Date(now.getTime() - ACTION_EXPIRY_MS))))
    .run();
  if (Number(r.changes) === 0) throw userError(messages, "error.alreadyDecided");
  return { ...a, status: to, decidedById: human.id, decidedAt: now };
}

/**
 * Approves: pending → approved atomically, re-checks the project / quote version / customer
 * contact / files, then runs the existing service with the approving person as the actor and records
 * `done` or `failed` (Italian error) with a result that holds no token and no URL. A mismatch is a
 * `failed` request and nothing is sent. Throws a UserError only when the person may not decide or the
 * request is no longer pending.
 */
export async function approveAction(db: Db, actionId: string, humanUser: { id: string }, deps: Deps): Promise<ApprovalOutcome> {
  const human = loadPerson(db, humanUser.id);
  if (!human) throw userError(messages, "error.notAllowed"); // a service account (or a deactivated user) never decides
  const approved = decide(db, actionId, human, "approved", deps.now());

  let outcome: ApprovalOutcome;
  try {
    const r = await execute(db, approved, human, deps);
    outcome = { status: r.error ? "failed" : "done", error: r.error ?? null, result: r.result, whatsappUrl: r.whatsappUrl ?? null };
  } catch (e) {
    if (!(e instanceof UserError)) console.error("[approvals] execution failed", e instanceof Error ? e.message : e);
    outcome = {
      status: "failed",
      error: e instanceof UserError ? e.message : stored("error.unexpected"),
      result: null,
      whatsappUrl: null,
    };
  }
  db.update(apiAction)
    .set({ status: outcome.status, result: outcome.result, error: outcome.error })
    .where(and(eq(apiAction.id, actionId), eq(apiAction.status, "approved")))
    .run();
  return outcome;
}

export function rejectAction(db: Db, actionId: string, humanUser: { id: string }, now: Date = new Date()): void {
  const human = loadPerson(db, humanUser.id);
  if (!human) throw userError(messages, "error.notAllowed");
  decide(db, actionId, human, "rejected", now);
}

// ── reading ──────────────────────────────────────────────────────────────────────────────────

export function getAction(db: Db, id: string): ActionRow | null {
  return db.select().from(apiAction).where(eq(apiAction.id, id)).get() ?? null;
}

export type ActionListFilter = {
  apiKeyId: string;
  status?: ApiActionStatus;
  after?: { createdAt: number; id: string };
  limit: number;
};

/** The key's own requests, newest first (keyset on createdAt, id). One extra row tells whether there is a next page. */
export function listActions(db: Db, f: ActionListFilter): { items: ActionRow[]; hasMore: boolean; last: ActionRow | null } {
  const conds: (SQL | undefined)[] = [eq(apiAction.apiKeyId, f.apiKeyId)];
  if (f.status) conds.push(eq(apiAction.status, f.status));
  if (f.after) {
    const t = new Date(f.after.createdAt);
    conds.push(or(lt(apiAction.createdAt, t), and(eq(apiAction.createdAt, t), lt(apiAction.id, f.after.id))));
  }
  const rows = db
    .select()
    .from(apiAction)
    .where(and(...conds))
    .orderBy(desc(apiAction.createdAt), desc(apiAction.id))
    .limit(f.limit + 1)
    .all();
  const items = rows.slice(0, f.limit);
  return { items, hasMore: rows.length > f.limit, last: items.at(-1) ?? null };
}

const RECENT_DAYS = 30;
const RECENT_MAX = 30;

/** What /approvazioni shows to a person: what they may decide now, and what was decided lately. */
export function listActionsFor(db: Db, userId: string, now: Date): { pending: ActionRow[]; recent: ActionRow[] } {
  const cond = eligibleCond(db, userId);
  if (cond === null) return { pending: [], recent: [] };
  const fresh = gt(apiAction.createdAt, new Date(now.getTime() - ACTION_EXPIRY_MS));
  const pending = db
    .select()
    .from(apiAction)
    .where(and(eq(apiAction.status, "pending"), fresh, cond))
    .orderBy(asc(apiAction.createdAt))
    .all();
  const recent = db
    .select()
    .from(apiAction)
    .where(and(sql`${apiAction.status} <> 'pending'`, gt(apiAction.createdAt, new Date(now.getTime() - RECENT_DAYS * DAY_MS)), cond))
    .orderBy(desc(apiAction.createdAt))
    .limit(RECENT_MAX)
    .all();
  return { pending, recent };
}

/** One request, if this person may see it (the same people who may decide it). */
export function getActionFor(db: Db, userId: string, id: string): ActionRow | null {
  const a = getAction(db, id);
  return a && canApprove(db, userId, a) ? a : null;
}

/** Requests waiting for this person: the number on the navigation item. */
export function pendingCountFor(db: Db, userId: string, now: Date): number {
  const cond = eligibleCond(db, userId);
  if (cond === null) return 0;
  const fresh = gt(apiAction.createdAt, new Date(now.getTime() - ACTION_EXPIRY_MS));
  return Number(db.select({ n: sql<number>`count(*)` }).from(apiAction).where(and(eq(apiAction.status, "pending"), fresh, cond)).get()?.n ?? 0);
}

/** Name of the key that proposed each request, by key id. */
export function keyNames(db: Db, ids: string[]): Map<string, string> {
  if (ids.length === 0) return new Map();
  return new Map(db.select({ id: apiKey.id, name: apiKey.name }).from(apiKey).where(inArray(apiKey.id, [...new Set(ids)])).all().map((k) => [k.id, k.name]));
}
