/**
 * What people do with messages: read, star, archive, bin, move, spam, snooze, correct the triage.
 * The server (IMAP) first, then the database, then the events. Every function takes ids from any
 * of the user's mailboxes and reports what could not be done, message by message.
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailFeedback, mailFolder, mailMessage } from "@/db/schema";
import { PRIORITIES, CATEGORIES, SPECIAL_USES, type Category, type Priority, type SpecialUse, type TriageSnapshot } from "@/domain/mail/types";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import type { Locale } from "@/i18n/locales";
import { UserError, userError, userMessage } from "@/server/errors";
import { userLocale, type MailUser } from "./access";
import { publishMailEvent } from "./events";
import { withImap, type MailDeps } from "./imap/pool";
import { IMAP_FLAGS, type ImapPort } from "./imap/types";
import { requireMessage, requireMessageOnServer } from "./message-access";
import { relocate, updateFolderCounts } from "./sync";

/** `failed[].error` is already in the language of the user who asked. */
export type ActionResult = { ok: string[]; failed: { id: string; error: string }[] };

const MAX_IDS = 500;
const FAILED = userError(mailErrors, "actions.failed");
const ONLY_FROM_BIN = userError(mailErrors, "actions.onlyFromBin");

type Row = ReturnType<typeof requireMessage>;
type Folder = typeof mailFolder.$inferSelect;
type Tally = ActionResult;

/** The failure of one message. */
const failureOf = (e: unknown, locale: Locale): { error: string } => {
  const failure = e instanceof UserError ? e : FAILED;
  return { error: userMessage(failure, "mail:azioni", locale) };
};

/** Loads the messages the user may touch, grouped by mailbox; the rest goes into `failed`. */
function collect(db: Db, user: MailUser, ids: string[], onServer: boolean) {
  const unique = [...new Set(ids)];
  if (unique.length > MAX_IDS) throw userError(mailErrors, "actions.tooMany", { max: MAX_IDS });
  const tally: Tally = { ok: [], failed: [] };
  const accounts = new Map<string, Row[]>();
  const locale = userLocale(db, user.id);
  for (const id of unique) {
    try {
      const row = onServer ? requireMessageOnServer(db, user, id) : requireMessage(db, user, id);
      const list = accounts.get(row.message.accountId);
      if (list) list.push(row);
      else accounts.set(row.message.accountId, [row]);
    } catch (e) {
      tally.failed.push({ id, ...failureOf(e, locale) });
    }
  }
  return { tally, accounts };
}

const byFolder = (rows: Row[]) => {
  const folders = new Map<string, Row[]>();
  for (const r of rows) folders.set(r.folder.id, [...(folders.get(r.folder.id) ?? []), r]);
  return [...folders.values()];
};

function publishChanges(db: Db, accountId: string, updated: string[], removed: string[] = []): void {
  if (!updated.length && !removed.length) return;
  const folders = updateFolderCounts(db, accountId);
  if (updated.length) publishMailEvent({ type: "message:update", accountId, ids: updated });
  if (removed.length) publishMailEvent({ type: "message:remove", accountId, ids: removed });
  publishMailEvent({ type: "folder:counts", accountId, ids: folders });
}

/**
 * Runs `work` for every mailbox on its connection. `work` records successes in `done`; whatever
 * is left when it throws is reported as failed.
 */
async function perAccount(
  db: Db,
  user: MailUser,
  accounts: Map<string, Row[]>,
  tally: Tally,
  deps: Partial<MailDeps>,
  work: (
    port: ImapPort,
    rows: Row[],
    done: (ids: string[]) => void,
    accountId: string,
    fail: (ids: string[], failure: UserError) => void,
  ) => Promise<void>,
): Promise<void> {
  const locale = userLocale(db, user.id);
  for (const [accountId, rows] of accounts) {
    const pending = new Set(rows.map((r) => r.message.id));
    const done = (ids: string[]) => {
      for (const id of ids) if (pending.delete(id)) tally.ok.push(id);
    };
    try {
      const fail = (ids: string[], failure: UserError) => {
        for (const id of ids) if (pending.delete(id)) tally.failed.push({ id, ...failureOf(failure, locale) });
      };
      await withImap(db, accountId, (port) => work(port, rows, done, accountId, fail), deps);
      for (const id of pending) tally.failed.push({ id, ...failureOf(FAILED, locale) });
    } catch (e) {
      if (!(e instanceof UserError)) console.error(`[mail:azioni] ${accountId}:`, e instanceof Error ? e.message : "errore");
      for (const id of pending) tally.failed.push({ id, ...failureOf(e, locale) });
    }
  }
}

// ── Flags ────────────────────────────────────────────────────────────────────────────────────

async function setFlag(
  db: Db,
  user: MailUser,
  ids: string[],
  column: "seen" | "flagged",
  value: boolean,
  deps: Partial<MailDeps>,
): Promise<ActionResult> {
  const { tally, accounts } = collect(db, user, ids, true);
  const flag = column === "seen" ? IMAP_FLAGS.seen : IMAP_FLAGS.flagged;
  await perAccount(db, user, accounts, tally, deps, async (port, rows, done, accountId) => {
    const changed: string[] = [];
    try {
      for (const group of byFolder(rows)) {
        const { path } = group[0].folder;
        const uids = group.map((r) => r.message.uid);
        if (value) await port.addFlags(path, uids, [flag]);
        else await port.removeFlags(path, uids, [flag]);
        const groupIds = group.map((r) => r.message.id);
        db.update(mailMessage).set({ [column]: value }).where(inArray(mailMessage.id, groupIds)).run();
        changed.push(...groupIds);
        done(groupIds);
      }
    } finally {
      publishChanges(db, accountId, changed);
    }
  });
  return tally;
}

export function markRead(db: Db, user: MailUser, ids: string[], seen: boolean, deps: Partial<MailDeps> = {}) {
  return setFlag(db, user, ids, "seen", seen, deps);
}

export function setFlagged(db: Db, user: MailUser, ids: string[], flagged: boolean, deps: Partial<MailDeps> = {}) {
  return setFlag(db, user, ids, "flagged", flagged, deps);
}

// ── Moves ────────────────────────────────────────────────────────────────────────────────────

function folderOfUse(db: Db, accountId: string, use: SpecialUse): Folder | undefined {
  return db
    .select()
    .from(mailFolder)
    .where(and(eq(mailFolder.accountId, accountId), eq(mailFolder.specialUse, use)))
    .get();
}

/** The Archive folder, created on the server the first time it is needed. */
async function archiveFolder(db: Db, port: ImapPort, accountId: string): Promise<Folder> {
  const existing = folderOfUse(db, accountId, "archive");
  if (existing) return existing;
  if (!port.createFolder) throw userError(mailErrors, "actions.noArchive");
  await port.createFolder("Archive");
  const delimiter = folderOfUse(db, accountId, "inbox")?.delimiter ?? "/";
  // i18n: data (IMAP folder name created on the server)
  db.insert(mailFolder)
    .values({ id: randomUUID(), accountId, path: "Archive", name: "Archive", delimiter, specialUse: "archive" })
    .onConflictDoUpdate({ target: [mailFolder.accountId, mailFolder.path], set: { specialUse: "archive" } })
    .run();
  return folderOfUse(db, accountId, "archive")!;
}

/** Folder id, or a special use (`inbox`, `archive`, `trash`, `junk`…). */
async function destinationFolder(db: Db, port: ImapPort, accountId: string, target: string): Promise<Folder> {
  if (target === "archive") return archiveFolder(db, port, accountId);
  if ((SPECIAL_USES as readonly string[]).includes(target)) {
    const folder = folderOfUse(db, accountId, target as SpecialUse);
    if (!folder) throw userError(mailErrors, target === "trash" ? "actions.noTrash" : target === "junk" ? "actions.noJunk" : "actions.noFolder");
    return folder;
  }
  const folder = db
    .select()
    .from(mailFolder)
    .where(and(eq(mailFolder.id, target), eq(mailFolder.accountId, accountId)))
    .get();
  if (!folder) throw userError(mailErrors, "actions.noFolder");
  return folder;
}

/** Moves the rows of one mailbox to `destination` (already there = done). */
async function moveRows(
  db: Db,
  port: ImapPort,
  accountId: string,
  rows: Row[],
  destination: Folder,
  done: (ids: string[]) => void,
): Promise<void> {
  const moved: string[] = [];
  const gone: string[] = [];
  let target = destination;
  if (target.uidValidity === null) {
    // never synchronized (just created): without this the moved rows could not be acted on yet
    const { uidValidity } = await port.status(target.path);
    db.update(mailFolder).set({ uidValidity }).where(eq(mailFolder.id, target.id)).run();
    target = { ...target, uidValidity };
  }
  try {
    for (const group of byFolder(rows)) {
      const source = group[0].folder;
      const ids = group.map((r) => r.message.id);
      if (source.id !== destination.id) {
        const uids = await port.move(source.path, group.map((r) => r.message.uid), destination.path);
        for (const r of group) {
          relocate(db, r.message.id, target, uids?.get(r.message.uid));
          const kept = db.select({ id: mailMessage.id }).from(mailMessage).where(eq(mailMessage.id, r.message.id)).get();
          (kept ? moved : gone).push(r.message.id);
        }
        // a snoozed message that leaves the inbox for the bin or the archive stops being snoozed
        if (destination.specialUse !== "inbox") {
          db.update(mailMessage).set({ snoozedUntil: null, wokeAt: null }).where(inArray(mailMessage.id, ids)).run();
        }
      }
      done(ids);
    }
  } finally {
    publishChanges(db, accountId, moved, gone);
  }
}

/**
 * Moves messages to a folder: a folder id of their mailbox, or a special use. `skip` leaves some
 * folders where they are (counted as done).
 */
async function move(
  db: Db,
  user: MailUser,
  ids: string[],
  target: string,
  deps: Partial<MailDeps>,
  skip: SpecialUse[] = [],
): Promise<ActionResult> {
  const { tally, accounts } = collect(db, user, ids, true);
  await perAccount(db, user, accounts, tally, deps, async (port, rows, done, accountId) => {
    done(rows.filter((r) => skip.includes(r.folder.specialUse)).map((r) => r.message.id));
    const wanted = rows.filter((r) => !skip.includes(r.folder.specialUse));
    if (!wanted.length) return;
    await moveRows(db, port, accountId, wanted, await destinationFolder(db, port, accountId, target), done);
  });
  return tally;
}

export function moveTo(db: Db, user: MailUser, ids: string[], target: string, deps: Partial<MailDeps> = {}) {
  return move(db, user, ids, target, deps);
}

/** Sent messages and drafts of a conversation stay where they are. */
export function archive(db: Db, user: MailUser, ids: string[], deps: Partial<MailDeps> = {}) {
  return move(db, user, ids, "archive", deps, ["sent", "drafts", "archive"]);
}

export function trash(db: Db, user: MailUser, ids: string[], deps: Partial<MailDeps> = {}) {
  return move(db, user, ids, "trash", deps, ["trash"]);
}

export async function deleteForever(db: Db, user: MailUser, ids: string[], deps: Partial<MailDeps> = {}): Promise<ActionResult> {
  const { tally, accounts } = collect(db, user, ids, true);
  await perAccount(db, user, accounts, tally, deps, async (port, rows, done, accountId, fail) => {
    const allowed = rows.filter((r) => r.folder.specialUse === "trash" || r.folder.specialUse === "junk");
    fail(rows.filter((r) => !allowed.includes(r)).map((r) => r.message.id), ONLY_FROM_BIN);
    const removed: string[] = [];
    try {
      for (const group of byFolder(allowed)) {
        await port.delete(group[0].folder.path, group.map((r) => r.message.uid));
        const groupIds = group.map((r) => r.message.id);
        db.delete(mailMessage).where(inArray(mailMessage.id, groupIds)).run();
        removed.push(...groupIds);
        done(groupIds);
      }
    } finally {
      publishChanges(db, accountId, [], removed);
    }
  });
  return tally;
}

// ── Triage corrections ───────────────────────────────────────────────────────────────────────

const snapshot = (m: Row["message"]): TriageSnapshot => ({
  category: m.category,
  priority: m.priority as Priority | null,
  isSpam: m.category === "spam" || m.category === "phishing",
});

/** Stores the person's judgement (the assistant learns from it) and applies it. */
function correct(db: Db, user: MailUser, row: Row, change: { category?: Category; priority?: Priority }, now: Date): void {
  const m = row.message;
  const category = change.category ?? m.category;
  const priority = change.priority ?? (m.priority as Priority | null);
  const spam = category === "spam" || category === "phishing";
  db.insert(mailFeedback)
    .values({
      id: randomUUID(),
      accountId: m.accountId,
      messageId: m.id,
      fromAddress: m.fromAddress,
      subject: m.subject,
      before: snapshot(m),
      after: { category, priority, isSpam: spam },
      userId: user.id,
      createdAt: now,
    })
    .run();
  db.update(mailMessage)
    .set({
      category,
      priority,
      triageSource: "utente",
      triagedAt: now,
      ...(spam ? { needsReply: false } : {}),
      // the assistant must not overwrite what a person decided
      ...(m.triageStatus === "da_fare" || m.triageStatus === "errore" ? { triageStatus: "saltato" as const } : {}),
    })
    .where(eq(mailMessage.id, m.id))
    .run();
}

export async function setTriageOverride(
  db: Db,
  user: MailUser,
  ids: string[],
  change: { category?: Category; priority?: Priority },
  deps: Partial<MailDeps> = {},
): Promise<ActionResult> {
  if (change.category !== undefined && !CATEGORIES.includes(change.category)) throw userError(mailErrors, "actions.invalidCategory");
  if (change.priority !== undefined && !PRIORITIES.includes(change.priority)) throw userError(mailErrors, "actions.invalidPriority");
  const { tally, accounts } = collect(db, user, ids, false);
  const now = deps.now?.() ?? new Date();
  for (const [accountId, rows] of accounts) {
    for (const row of rows) {
      correct(db, user, row, change, now);
      tally.ok.push(row.message.id);
    }
    publishChanges(db, accountId, rows.map((r) => r.message.id));
  }
  return tally;
}

/** Marks as spam: remembered as a correction, then moved to the Spam folder (which trains the server). */
export async function markSpam(db: Db, user: MailUser, ids: string[], deps: Partial<MailDeps> = {}): Promise<ActionResult> {
  const { tally, accounts } = collect(db, user, ids, true);
  const now = deps.now?.() ?? new Date();
  await perAccount(db, user, accounts, tally, deps, async (port, rows, done, accountId) => {
    const received = rows.filter((r) => r.folder.specialUse !== "sent" && r.folder.specialUse !== "drafts");
    done(rows.filter((r) => !received.includes(r)).map((r) => r.message.id));
    if (!received.length) return;
    const junk = await destinationFolder(db, port, accountId, "junk");
    for (const row of received) correct(db, user, row, { category: "spam", priority: 0 }, now);
    publishChanges(db, accountId, received.map((r) => r.message.id));
    await moveRows(db, port, accountId, received, junk, done);
  });
  return tally;
}

/** «Non è spam»: remembered as a correction, then back to the inbox if it was in Spam. */
export async function markNotSpam(db: Db, user: MailUser, ids: string[], deps: Partial<MailDeps> = {}): Promise<ActionResult> {
  const { tally, accounts } = collect(db, user, ids, true);
  const now = deps.now?.() ?? new Date();
  await perAccount(db, user, accounts, tally, deps, async (port, rows, done, accountId) => {
    for (const row of rows) {
      const spam = row.message.category === "spam" || row.message.category === "phishing" || row.message.category === null;
      correct(db, user, row, spam ? { category: "altro", priority: 1 } : {}, now);
    }
    publishChanges(db, accountId, rows.map((r) => r.message.id));
    const junked = rows.filter((r) => r.folder.specialUse === "junk");
    done(rows.filter((r) => !junked.includes(r)).map((r) => r.message.id));
    if (junked.length) await moveRows(db, port, accountId, junked, await destinationFolder(db, port, accountId, "inbox"), done);
  });
  return tally;
}

// ── Snooze ───────────────────────────────────────────────────────────────────────────────────

/**
 * Hides the conversations of these messages until `until` (null = bring them back now). Kept in the
 * CRM only: the server is not touched.
 */
export async function snooze(
  db: Db,
  user: MailUser,
  ids: string[],
  until: Date | null,
  deps: Partial<MailDeps> = {},
): Promise<ActionResult> {
  const now = deps.now?.() ?? new Date();
  if (until && !(until.getTime() > now.getTime())) throw userError(mailErrors, "actions.pickFuture");
  const { tally, accounts } = collect(db, user, ids, false);
  for (const [accountId, rows] of accounts) {
    const threadIds = [...new Set(rows.map((r) => r.message.threadId))];
    const conversation = db
      .select({ id: mailMessage.id })
      .from(mailMessage)
      .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
      .where(and(eq(mailMessage.accountId, accountId), inArray(mailMessage.threadId, threadIds), ne(mailFolder.specialUse, "sent")))
      .all()
      .map((m) => m.id);
    const affected = [...new Set([...conversation, ...rows.map((r) => r.message.id)])];
    db.update(mailMessage).set({ snoozedUntil: until, wokeAt: null }).where(inArray(mailMessage.id, affected)).run();
    tally.ok.push(...rows.map((r) => r.message.id));
    publishChanges(db, accountId, affected);
  }
  return tally;
}
