/**
 * Drafts and their lifecycle (docs/posta/DESIGN.md «Bozze e invii»). SERVER ONLY: client components
 * may `import type` from here.
 *
 * Iron rule: `approveDraft` is the only way a draft becomes `programmata` (`retrySend` only restores
 * an approval already given). Every transition is `UPDATE … WHERE status/version`, so two processes
 * or two tabs cannot both win. Changing a draft always drops its approval.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { aiRun, mailAccount, mailDraft, mailMessage, setting, user as userTable } from "@/db/schema";
import { dedupeAddresses, isEmailAddress, normalizeEmail } from "@/domain/mail/addresses";
import { quoteForReply } from "@/domain/mail/outgoing";
import type { Address, DraftAttachment, DraftStatus, Category, Priority, MailboxColor } from "@/domain/mail/types";
import {
  draftCreateSchema,
  draftUpdateSchema,
  MAIL_LIMITS,
  type DraftCreateInput,
  type DraftUpdateInput,
} from "@/domain/mail/validation";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { tFor, type TextKey } from "@/i18n/translate";
import { userError } from "@/server/errors";
import { getSettings } from "@/server/settings";
import { accessibleAccountIds, assertAccountAccess, canAccessAccount, type MailUser } from "./access";
import { publishMailEvent } from "./events";
import { forwardSubject, replySubject } from "./send/compose";
import { deleteDraftUploads } from "./send/files";

// Italian reference texts, compared by callers; the thrown errors also carry a ref to the same keys.
const italian = tFor(mailErrors, "it");
export const DRAFT_NOT_FOUND = italian("drafts.notFound");
export const MESSAGE_NOT_FOUND = italian("message.notFound");
export const STALE_DRAFT = italian("drafts.stale");

export type DraftRow = typeof mailDraft.$inferSelect;
type MessageRow = typeof mailMessage.$inferSelect;

/** Statuses whose content may still change. */
export const EDITABLE_STATUSES = ["bozza", "da_approvare", "errore"] as const satisfies readonly DraftStatus[];
const OPEN_STATUSES = ["generazione", "da_approvare", "bozza", "programmata", "in_invio", "errore"] as const satisfies readonly DraftStatus[];
const MAX_SCHEDULE_MS = 366 * 86_400_000;

const NOT_EDITABLE: Partial<Record<DraftStatus, TextKey<(typeof mailErrors)["it"]>>> = {
  generazione: "drafts.notEditable.generazione",
  programmata: "drafts.notEditable.programmata",
  in_invio: "drafts.notEditable.in_invio",
  inviata: "drafts.notEditable.inviata",
  scartata: "drafts.notEditable.scartata",
};

export type DraftAttachmentView = Omit<DraftAttachment, "path">;

export type DraftOriginal = {
  id: string;
  accountId: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  snippet: string;
  summary: string | null;
  summaryHr?: string | null;
  /** Only from `getDraft` (null in lists). */
  bodyText: string | null;
  date: Date;
  receivedAt: Date;
  category: Category | null;
  priority: Priority | null;
};

export type DraftView = Omit<DraftRow, "attachments" | "error" | "kbHash" | "aiRunId"> & {
  aiNotesHr?: string[] | null;
  attachments: DraftAttachmentView[];
  /** Send error (status `errore`). */
  error: string | null;
  /** Something to know about a sent draft (e.g. not saved in the Sent folder). */
  warning: string | null;
  /** An AI draft whose text or recipients a person changed after the assistant wrote it. */
  editedByUser: boolean;
  retriedById: string | null;
  /** Cost of the last generation, US dollars. */
  costUsd: number | null;
  account: { id: string; name: string; email: string; displayName: string; color: MailboxColor; monogram: string; signature: string };
  /** null for a new message, a deleted original or one in a mailbox the user cannot see. */
  original: DraftOriginal | null;
  /** The quoted original appended when sending (only from `getDraft`, "" otherwise). */
  quote: string;
};

// ── Extra facts kept beside the draft (no column for them), in the key-value `setting` table ─────

type DraftMeta = { editedRunId?: string | null; retriedById?: string; retriedAt?: number; aiNotesHr?: string[] | null; aiNotesHrRunId?: string | null };

export const draftMetaKey = (draftId: string) => `mail_draft:${draftId}`;

function readMeta(db: Db, draftId: string): DraftMeta {
  const row = db.select().from(setting).where(eq(setting.key, draftMetaKey(draftId))).get();
  return (row?.value as DraftMeta | undefined) ?? {};
}

export function writeMeta(db: Db, draftId: string, patch: DraftMeta): void {
  const value = { ...readMeta(db, draftId), ...patch };
  db.insert(setting)
    .values({ key: draftMetaKey(draftId), value })
    .onConflictDoUpdate({ target: setting.key, set: { value } })
    .run();
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────

/** The row, if the user may see its mailbox; the same error for a missing and a foreign draft. */
export function findDraft(db: Db, user: MailUser, id: string): DraftRow {
  const row = db.select().from(mailDraft).where(eq(mailDraft.id, id)).get();
  if (!row || !canAccessAccount(db, user, row.accountId)) throw userError(mailErrors, "drafts.notFound");
  return row;
}

export function assertEditable(row: DraftRow): void {
  const reason = NOT_EDITABLE[row.status];
  if (reason) throw userError(mailErrors, reason);
}

function originalSummary(m: MessageRow, withBody: boolean): DraftOriginal {
  return {
    id: m.id,
    accountId: m.accountId,
    fromName: m.fromName,
    fromAddress: m.fromAddress,
    subject: m.subject,
    snippet: m.snippet,
    summary: m.summary,
    summaryHr: m.triage?.i18n?.hr?.summary ?? null,
    bodyText: withBody ? m.bodyText : null,
    date: m.date,
    receivedAt: m.receivedAt,
    category: m.category,
    priority: m.priority,
  };
}

export function toViews(db: Db, user: MailUser, rows: DraftRow[], full: boolean): DraftView[] {
  if (rows.length === 0) return [];
  const allowed = new Set(accessibleAccountIds(db, user));
  const accounts = new Map(
    db
      .select()
      .from(mailAccount)
      .where(inArray(mailAccount.id, [...new Set(rows.map((r) => r.accountId))]))
      .all()
      .map((a) => [a.id, a]),
  );
  const messageIds = rows.map((r) => r.replyToMessageId).filter((id): id is string => !!id);
  const messages = new Map(
    messageIds.length
      ? db.select().from(mailMessage).where(inArray(mailMessage.id, messageIds)).all().map((m) => [m.id, m])
      : [],
  );
  const metas = new Map(
    db
      .select()
      .from(setting)
      .where(inArray(setting.key, rows.map((r) => draftMetaKey(r.id))))
      .all()
      .map((s) => [s.key, s.value as DraftMeta]),
  );
  const runIds = rows.map((r) => r.aiRunId).filter((id): id is string => !!id);
  const costs = new Map(
    runIds.length
      ? db.select({ id: aiRun.id, costUsd: aiRun.costUsd }).from(aiRun).where(inArray(aiRun.id, runIds)).all().map((r) => [r.id, r.costUsd])
      : [],
  );
  return rows.map((row) => {
    const { attachments, error, kbHash: _kb, aiRunId, ...rest } = row;
    void _kb;
    const a = accounts.get(row.accountId)!;
    const m = row.replyToMessageId ? messages.get(row.replyToMessageId) : undefined;
    const original = m && allowed.has(m.accountId) ? m : undefined;
    const meta = metas.get(draftMetaKey(row.id)) ?? {};
    return {
      ...rest,
      aiNotesHr: meta.aiNotesHrRunId === aiRunId ? meta.aiNotesHr : null,
      attachments: attachments.map(({ path: _path, ...att }) => {
        void _path;
        return att;
      }),
      error: row.status === "errore" ? error : null,
      warning: row.status === "inviata" ? error : null,
      editedByUser: row.origin === "ai" && "editedRunId" in meta && meta.editedRunId === aiRunId,
      retriedById: meta.retriedById ?? null,
      costUsd: aiRunId ? (costs.get(aiRunId) ?? null) : null,
      account: {
        id: a.id,
        name: a.name,
        email: a.email,
        displayName: a.displayName,
        color: a.color,
        monogram: a.monogram,
        signature: a.signature,
      },
      original: original ? originalSummary(original, full) : null,
      quote: full && original && row.kind !== "nuova" ? quoteForReply(original) : "",
    };
  });
}

function view(db: Db, user: MailUser, id: string): DraftView {
  return toViews(db, user, [findDraft(db, user, id)], true)[0];
}

export function getDraft(db: Db, user: MailUser, id: string): DraftView {
  return view(db, user, id);
}

/**
 * Drafts of the user's mailboxes; without `status`, every open one (not sent, not discarded).
 * Waiting for approval only: most important original first, then the oldest. Otherwise newest first.
 */
export function listDrafts(
  db: Db,
  user: MailUser,
  filter: { status?: DraftStatus | DraftStatus[]; accountId?: string } = {},
): DraftView[] {
  const allowed = accessibleAccountIds(db, user);
  const ids = filter.accountId ? allowed.filter((id) => id === filter.accountId) : allowed;
  const statuses = filter.status ? [filter.status].flat() : [...OPEN_STATUSES];
  if (ids.length === 0 || statuses.length === 0) return [];
  const queue = statuses.length === 1 && statuses[0] === "da_approvare";
  const rows = db
    .select({ draft: mailDraft })
    .from(mailDraft)
    .leftJoin(mailMessage, eq(mailMessage.id, mailDraft.replyToMessageId))
    .where(and(inArray(mailDraft.accountId, ids), inArray(mailDraft.status, statuses)))
    .orderBy(...(queue ? [sql`coalesce(${mailMessage.priority}, 0) desc`, asc(mailDraft.createdAt)] : [desc(mailDraft.createdAt)]))
    .limit(500)
    .all()
    .map((r) => r.draft);
  return toViews(db, user, rows, false);
}

// ── Writing ──────────────────────────────────────────────────────────────────────────────────

const announce = (accountId: string, id: string) => publishMailEvent({ type: "draft:update", accountId, ids: [id] });

/**
 * Applies `set` only if the row still has the expected version and one of the statuses, and bumps
 * the version. `extra` adds conditions. Returns false when somebody else got there first.
 */
export function transition(
  db: Db,
  row: Pick<DraftRow, "id" | "accountId" | "version">,
  statuses: readonly DraftStatus[],
  set: Partial<typeof mailDraft.$inferInsert>,
  now: Date,
  extra: ReturnType<typeof and> = undefined,
): boolean {
  const changed = db
    .update(mailDraft)
    .set({ ...set, version: row.version + 1, updatedAt: now })
    .where(and(eq(mailDraft.id, row.id), eq(mailDraft.version, row.version), inArray(mailDraft.status, [...statuses]), extra))
    .run().changes;
  if (Number(changed) !== 1) return false;
  announce(row.accountId, row.id);
  if (set.accountId && set.accountId !== row.accountId) announce(set.accountId, row.id);
  return true;
}

/** What a content change resets: the approval, and the failed attempt of an `errore` draft. */
export function unapproved(row: DraftRow): Partial<typeof mailDraft.$inferInsert> {
  return {
    approvedById: null,
    approvedAt: null,
    sendAt: null,
    ...(row.status === "errore" ? { status: "bozza" as const, error: null, sentMessageId: null } : {}),
  };
}

type Recipients = { to: Address[]; cc: Address[] };

/** The recipients `createDraft` fills in for a reply (not a forward) when the caller gives none. */
export function derivedReplyRecipients(db: Db, original: MessageRow, all: boolean): Recipients {
  const r = replyRecipients(db, original, all);
  return { to: r.to.slice(0, MAIL_LIMITS.recipients), cc: r.cc.slice(0, MAIL_LIMITS.recipients) };
}

/** Recipients of a reply: Reply-To or From; for a message we sent, the people it was sent to. */
function replyRecipients(db: Db, original: MessageRow, all: boolean): Recipients {
  const own = db.select({ email: mailAccount.email }).from(mailAccount).all().map((a) => normalizeEmail(a.email));
  const account = db.select({ email: mailAccount.email }).from(mailAccount).where(eq(mailAccount.id, original.accountId)).get();
  const mine = normalizeEmail(account?.email ?? "");
  const sender = original.replyTo.length
    ? original.replyTo
    : original.fromAddress
      ? [{ name: original.fromName, address: original.fromAddress }]
      : [];
  const sentByUs = normalizeEmail(original.fromAddress) === mine;
  const primary = dedupeAddresses(sentByUs ? original.to : sender, sentByUs ? [] : [mine]);
  const to = primary.length ? primary : dedupeAddresses(original.to);
  if (!all) return { to, cc: [] };
  const everyone = dedupeAddresses([...to, ...dedupeAddresses(original.to, own)]);
  const cc = dedupeAddresses(original.cc, [...own, ...everyone.map((a) => a.address)]);
  return { to: everyone, cc };
}

/**
 * A new draft. For replies and forwards the recipients, subject and (forward) attachments come from
 * the original; whatever `input` sets explicitly wins.
 */
export function createDraft(db: Db, user: MailUser, input: DraftCreateInput, opts: { now?: Date } = {}): DraftView {
  const data = draftCreateSchema.parse(input);
  assertAccountAccess(db, user, data.accountId);
  let original: MessageRow | undefined;
  if (data.kind !== "nuova") {
    original = data.replyToMessageId
      ? db.select().from(mailMessage).where(eq(mailMessage.id, data.replyToMessageId)).get()
      : undefined;
    if (!original || !canAccessAccount(db, user, original.accountId)) throw userError(mailErrors, "message.notFound");
  }

  let recipients: Recipients = { to: [], cc: [] };
  let subject = "";
  let attachments: DraftAttachment[] = [];
  if (original) {
    if (data.kind === "inoltro") {
      subject = forwardSubject(original.subject);
      const messageId = original.id;
      attachments = original.attachments
        .filter((a) => !a.inline)
        .map((a) => ({ id: randomUUID(), filename: a.filename, mime: a.mime, size: a.size, source: "inoltro", messageId, partId: a.partId }));
    } else {
      subject = replySubject(original.subject);
      recipients = replyRecipients(db, original, data.kind === "risposta_tutti");
    }
  }

  const id = randomUUID();
  const now = opts.now ?? new Date();
  db.insert(mailDraft)
    .values({
      id,
      accountId: data.accountId,
      kind: data.kind,
      replyToMessageId: original?.id ?? null,
      threadId: original?.threadId ?? null,
      to: input.to === undefined ? recipients.to.slice(0, MAIL_LIMITS.recipients) : data.to,
      cc: input.cc === undefined ? recipients.cc.slice(0, MAIL_LIMITS.recipients) : data.cc,
      bcc: data.bcc,
      subject: input.subject === undefined ? subject.slice(0, MAIL_LIMITS.subject) : data.subject,
      body: data.body,
      attachments,
      createdById: user.id,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  announce(data.accountId, id);
  return view(db, user, id);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Saves the editor's changes. `version` is the one the editor loaded. */
export function updateDraft(
  db: Db,
  user: MailUser,
  id: string,
  version: number,
  patch: Omit<DraftUpdateInput, "version">,
  opts: { now?: Date } = {},
): DraftView {
  const { version: expected, ...data } = draftUpdateSchema.parse({ ...patch, version });
  const row = findDraft(db, user, id);
  assertEditable(row);
  if (row.version !== expected) throw userError(mailErrors, "drafts.stale");
  if (data.accountId !== undefined) assertAccountAccess(db, user, data.accountId);

  const changed = Object.fromEntries(
    Object.entries(data).filter(([k, v]) => v !== undefined && !same(v, row[k as keyof DraftRow])),
  ) as typeof data;
  if (Object.keys(changed).length === 0) return view(db, user, id);

  const now = opts.now ?? new Date();
  if (!transition(db, row, EDITABLE_STATUSES, { ...unapproved(row), ...changed }, now)) throw userError(mailErrors, "drafts.stale");
  if (row.origin === "ai") writeMeta(db, id, { editedRunId: row.aiRunId });
  return view(db, user, id);
}

/** Throws the draft away; its uploaded files are deleted at once. */
export async function discardDraft(db: Db, user: MailUser, id: string, opts: { now?: Date } = {}): Promise<void> {
  const row = findDraft(db, user, id);
  if (row.status === "scartata") return;
  if (row.status !== "generazione") assertEditable(row);
  const set = {
    status: "scartata" as const,
    approvedById: null,
    approvedAt: null,
    sendAt: null,
    error: null,
    attachments: row.attachments.filter((a) => a.source !== "upload"),
  };
  if (!transition(db, row, [...EDITABLE_STATUSES, "generazione"], set, opts.now ?? new Date())) throw userError(mailErrors, "drafts.stale");
  await deleteDraftUploads(id);
}

/** Only a person with an account of the CRM may approve: never a system or assistant identity. */
export function assertPerson(db: Db, user: MailUser): void {
  const row = db.select({ banned: userTable.banned, isService: userTable.isService }).from(userTable).where(eq(userTable.id, user.id)).get();
  if (!row || row.banned || row.isService) throw userError(mailErrors, "drafts.notAllowed");
}

/** Mailboxes the content of a draft is taken from: where it is sent, plus the quoted/forwarded originals. */
export function draftSourceAccountIds(db: Db, row: DraftRow): string[] {
  const messageIds = [row.replyToMessageId, ...row.attachments.map((a) => a.messageId)].filter((v): v is string => !!v);
  const sources = messageIds.length
    ? db.select({ accountId: mailMessage.accountId }).from(mailMessage).where(inArray(mailMessage.id, messageIds)).all()
    : [];
  return [...new Set([row.accountId, ...sources.map((s) => s.accountId)])];
}

export const attachmentsLimitBytes = (db: Db) => getSettings(db).mail.maxAttachmentsMb * 1024 * 1024;

function assertSendable(db: Db, user: MailUser, row: DraftRow): void {
  for (const accountId of draftSourceAccountIds(db, row)) assertAccountAccess(db, user, accountId);
  const account = db.select({ enabled: mailAccount.enabled }).from(mailAccount).where(eq(mailAccount.id, row.accountId)).get();
  if (!account?.enabled) throw userError(mailErrors, "drafts.accountDisabledSend");
  const recipients = [...row.to, ...row.cc, ...row.bcc];
  if (recipients.length === 0) throw userError(mailErrors, "drafts.noRecipient");
  if (recipients.length > MAIL_LIMITS.recipients) throw userError(mailErrors, "drafts.tooManyRecipients", { max: MAIL_LIMITS.recipients });
  const wrong = recipients.find((a) => !isEmailAddress(a.address));
  if (wrong) throw userError(mailErrors, "drafts.invalidAddress", { address: wrong.address });
  if (!row.body.trim()) throw userError(mailErrors, "drafts.noBody");
  if (row.attachments.reduce((n, a) => n + a.size, 0) > attachmentsLimitBytes(db)) {
    throw userError(mailErrors, "drafts.attachmentsTooBig", { mb: getSettings(db).mail.maxAttachmentsMb });
  }
}

/**
 * «Approva e invia»: records who approved and schedules the send, after the undo window or at
 * `sendAt`. The worker does the sending.
 */
export function approveDraft(
  db: Db,
  user: MailUser,
  id: string,
  version: number,
  opts: { sendAt?: Date; now?: Date } = {},
): DraftView {
  const now = opts.now ?? new Date();
  const row = findDraft(db, user, id);
  assertPerson(db, user);
  if (row.status === "programmata") throw userError(mailErrors, "drafts.alreadyScheduled");
  assertEditable(row);
  if (row.version !== version) throw userError(mailErrors, "drafts.stale");
  assertSendable(db, user, row);

  let sendAt = new Date(now.getTime() + getSettings(db).mail.undoSeconds * 1000);
  if (opts.sendAt) {
    const at = opts.sendAt.getTime();
    // one minute of slack: the time was chosen in a browser, before the request
    if (!Number.isFinite(at) || at < now.getTime() - 60_000) throw userError(mailErrors, "drafts.pickFutureTime");
    if (at > now.getTime() + MAX_SCHEDULE_MS) throw userError(mailErrors, "drafts.pickWithinYear");
    sendAt = opts.sendAt;
  }
  const set = { status: "programmata" as const, approvedById: user.id, approvedAt: now, sendAt, error: null };
  if (!transition(db, row, EDITABLE_STATUSES, set, now)) throw userError(mailErrors, "drafts.stale");
  return view(db, user, id);
}

/**
 * «Annulla invio»: while the worker has not taken it (`programmata`), even past its time — a stopped
 * worker or a slow server must not make an approval impossible to withdraw. The worker's claim and
 * this update are both atomic on the status: exactly one of them wins. Back to `bozza`, approval gone.
 */
export function cancelSend(db: Db, user: MailUser, id: string, opts: { now?: Date } = {}): DraftView {
  const now = opts.now ?? new Date();
  const row = findDraft(db, user, id);
  const set = { status: "bozza" as const, approvedById: null, approvedAt: null, sendAt: null, sentMessageId: null };
  if (row.status !== "programmata" || !transition(db, row, ["programmata"], set, now)) {
    throw userError(
      mailErrors,
      ["in_invio", "inviata", "programmata"].includes(row.status) ? "drafts.tooLate" : "drafts.nothingToCancel",
    );
  }
  return view(db, user, id);
}

/** «Riprova» after a failed send: the same approved content, now. The original approver stays. */
export function retrySend(db: Db, user: MailUser, id: string, opts: { now?: Date } = {}): DraftView {
  const now = opts.now ?? new Date();
  const row = findDraft(db, user, id);
  assertPerson(db, user);
  if (row.status !== "errore") throw userError(mailErrors, "drafts.nothingToRetry");
  if (!row.approvedById) throw userError(mailErrors, "drafts.reapprove");
  assertSendable(db, user, row);
  const set = { status: "programmata" as const, sendAt: now, error: null };
  if (!transition(db, row, ["errore"], set, now, isNotNull(mailDraft.approvedById))) throw userError(mailErrors, "drafts.stale");
  writeMeta(db, id, { retriedById: user.id, retriedAt: now.getTime() });
  return view(db, user, id);
}
