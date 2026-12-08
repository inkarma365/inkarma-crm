/**
 * Synchronization of a mailbox with its IMAP server (docs/posta/DESIGN.md «Sincronizzazione»):
 * folders, new messages (headers and the readable text only), flag changes, deletions, CRM rules,
 * triage queue, events. Idempotent: two processes are kept apart by a lease on the account row.
 *
 * Every batch of IMAP commands and the database writes that follow run inside `withImap`, so the
 * user's actions (./actions.ts) never interleave with them in the same process.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { convert } from "html-to-text";
import type { Db } from "@/db/client";
import { mailAccount, mailDraft, mailFeedback, mailFolder, mailMessage, mailRule, user as userTable } from "@/db/schema";
import { heuristicSignals, SPAM_CERTAIN_SCORE } from "@/domain/mail/heuristics";
import { htmlTooTangled, stripTags } from "@/domain/mail/html-shape";
import { matchRules, type MergedActions } from "@/domain/mail/rules";
import { BODY_TEXT_MAX_BYTES, makeSnippet, truncateUtf8 } from "@/domain/mail/text";
import {
  ancestorIds,
  normalizeSubject,
  pickThreadBySubject,
  pickThreadId,
  SUBJECT_THREAD_DAYS,
} from "@/domain/mail/thread";
import { SPECIAL_USE_ORDER, SPECIAL_USES, type SpecialUse, type SyncState } from "@/domain/mail/types";
import { UserError } from "@/server/errors";
import mailPush from "@/i18n/messages/mailsrv-push";
import { isLocale } from "@/i18n/locales";
import { tFor } from "@/i18n/translate";
import { pushToUser } from "@/server/notify";
import type { PushMessage } from "@/server/push";
import { getSettings } from "@/server/settings";
import { mailNotifyUserIds } from "./access";
import { publishMailEvent } from "./events";
import { mailDeps, withImap, type MailDeps } from "./imap/pool";
import { ImapError, IMAP_FLAGS, type ImapHeaderMessage, type ImapPort } from "./imap/types";
import { recordRuleHits } from "./rules-service";

const DAY_MS = 86_400_000;
const LEASE_MS = 2 * 60_000;
const BATCH = 50;
/** Without QRESYNC, expunged messages are looked for at least this often. */
const RECONCILE_EVERY_MS = 15 * 60_000;
const TEXT_FETCH_BYTES = 64 * 1024;
const HTML_FETCH_BYTES = 600 * 1024;
const MAX_PUSHES_PER_ROUND = 5;
const ALERT_AFTER_FAILURES = 3;
/** Folders whose messages are stored without text. */
const HEADERS_ONLY: readonly SpecialUse[] = ["junk", "trash", "drafts"];

export type SyncResult = {
  /** `occupata`: another process holds the lease. `spenta`: disabled or missing mailbox. */
  status: "ok" | "errore" | "occupata" | "spenta";
  added: number;
  updated: number;
  removed: number;
  /** Italian sentence, when `status` is `errore`. */
  error?: string;
};

export type SyncOptions = { onlyInbox?: boolean };

type Account = typeof mailAccount.$inferSelect;
type Folder = typeof mailFolder.$inferSelect;
type Rule = typeof mailRule.$inferSelect;
type MessageRow = typeof mailMessage.$inferSelect;

type SyncMemory = {
  owner: string;
  running: Map<string, { promise: Promise<SyncResult>; rerun: SyncOptions | null }>;
  reconciledAt: Map<string, number>;
  serverTotal: Map<string, number>;
  /** Rounds running now and the ones waiting for a slot (`MAX_ROUNDS`). */
  slots?: { active: number; waiting: (() => void)[] };
};
const g = globalThis as { __crmMailSync?: SyncMemory };
const memory = (): SyncMemory =>
  (g.__crmMailSync ??= {
    owner: `${process.pid}-${randomUUID().slice(0, 8)}`,
    running: new Map(),
    reconciledAt: new Map(),
    serverTotal: new Map(),
  });

type Round = {
  db: Db;
  deps: MailDeps;
  account: Account;
  rules: Rule[];
  backfillMs: number;
  /** First round of this mailbox: nothing is notified. */
  firstSync: boolean;
  added: Set<string>;
  updated: Set<string>;
  removed: Set<string>;
  pushes: { messageId: string; from: string; subject: string; url: string; tag: string }[];
};

// ── Lease ────────────────────────────────────────────────────────────────────────────────────

function takeLease(db: Db, accountId: string, now: Date): boolean {
  const res = db
    .update(mailAccount)
    .set({ syncLeaseUntil: new Date(now.getTime() + LEASE_MS), syncLeaseOwner: memory().owner })
    .where(
      and(
        eq(mailAccount.id, accountId),
        or(isNull(mailAccount.syncLeaseUntil), lt(mailAccount.syncLeaseUntil, now), eq(mailAccount.syncLeaseOwner, memory().owner)),
      ),
    )
    .run();
  return Number(res.changes) === 1;
}

function renewLease(r: Round): void {
  if (!takeLease(r.db, r.account.id, r.deps.now())) throw new LeaseLost();
}

function releaseLease(db: Db, accountId: string): void {
  db.update(mailAccount)
    .set({ syncLeaseUntil: null, syncLeaseOwner: null })
    .where(and(eq(mailAccount.id, accountId), eq(mailAccount.syncLeaseOwner, memory().owner)))
    .run();
}

class LeaseLost extends Error {}

/**
 * Rounds at the same time in this process, whoever starts them (the periodic worker, the IDLE
 * listeners opening together after a restart, «Sincronizza ora»): with 10+ mailboxes the server
 * and the event loop get a few at a time.
 */
const MAX_ROUNDS = 4;

async function inSlot<T>(run: () => Promise<T>): Promise<T> {
  const slots = (memory().slots ??= { active: 0, waiting: [] });
  while (slots.active >= MAX_ROUNDS) await new Promise<void>((resolve) => slots.waiting.push(resolve));
  slots.active++;
  try {
    return await run();
  } finally {
    slots.active--;
    slots.waiting.shift()?.();
  }
}

// ── Entry point ──────────────────────────────────────────────────────────────────────────────

/**
 * One round for a mailbox. Never throws: failures end in `syncState` (and, after three in a row, a
 * push to the administrators). A call while the same mailbox is syncing joins it and runs once more.
 */
export function syncAccount(db: Db, accountId: string, deps: Partial<MailDeps> = {}, opts: SyncOptions = {}): Promise<SyncResult> {
  const running = memory().running;
  const current = running.get(accountId);
  if (current) {
    current.rerun = { onlyInbox: (current.rerun?.onlyInbox ?? true) && !!opts.onlyInbox };
    return current.promise;
  }
  const entry = { promise: null as unknown as Promise<SyncResult>, rerun: null as SyncOptions | null };
  running.set(accountId, entry);
  entry.promise = (async () => {
    try {
      let result = await inSlot(() => runRound(db, accountId, mailDeps(deps), opts));
      while (entry.rerun && result.status === "ok") {
        const next = entry.rerun;
        entry.rerun = null;
        const more = await inSlot(() => runRound(db, accountId, mailDeps(deps), next));
        result = {
          ...more,
          added: result.added + more.added,
          updated: result.updated + more.updated,
          removed: result.removed + more.removed,
        };
      }
      return result;
    } finally {
      running.delete(accountId);
    }
  })();
  return entry.promise;
}

const empty = (status: SyncResult["status"]): SyncResult => ({ status, added: 0, updated: 0, removed: 0 });

async function runRound(db: Db, accountId: string, deps: MailDeps, opts: SyncOptions): Promise<SyncResult> {
  const account = db.select().from(mailAccount).where(eq(mailAccount.id, accountId)).get();
  if (!account || !account.enabled) return empty("spenta");
  if (!takeLease(db, accountId, deps.now())) return empty("occupata");

  const previous = account.syncState;
  const r: Round = {
    db,
    deps,
    account,
    rules: db
      .select()
      .from(mailRule)
      .where(and(eq(mailRule.enabled, true), or(isNull(mailRule.accountId), eq(mailRule.accountId, accountId))))
      .orderBy(asc(mailRule.sortOrder))
      .all(),
    backfillMs: getSettings(db).ai.triageBackfillDays * DAY_MS,
    firstSync: previous.lastSyncAt === undefined,
    added: new Set(),
    updated: new Set(),
    removed: new Set(),
    pushes: [],
  };

  try {
    if (previous.lastSyncAt === undefined) setSyncState(db, accountId, { ...previous, status: "in_corso" });
    await syncFolders(r, !!opts.onlyInbox);
    setSyncState(db, accountId, { status: "ok", lastSyncAt: deps.now().getTime() });
    return finish(r, "ok");
  } catch (e) {
    if (e instanceof LeaseLost) return finish(r, "occupata");
    if (!db.select({ id: mailAccount.id }).from(mailAccount).where(eq(mailAccount.id, accountId)).get()) return empty("spenta");
    // only messages written for people reach the state: never server text or stack traces
    const message = e instanceof UserError ? e.message : "Sincronizzazione non riuscita";
    if (!(e instanceof UserError)) console.error(`[mail:sync] ${accountId}:`, e instanceof Error ? e.message : "errore sconosciuto");
    const failures = (previous.failures ?? 0) + 1;
    const alert = failures >= ALERT_AFTER_FAILURES && !previous.alerted;
    setSyncState(db, accountId, {
      status: "errore",
      lastSyncAt: previous.lastSyncAt,
      error: message,
      errorAt: deps.now().getTime(),
      failures,
      ...(previous.alerted || alert ? { alerted: true } : {}),
    });
    if (alert) await alertAdmins(r, message);
    return { ...finish(r, "errore"), error: message };
  } finally {
    releaseLease(db, accountId);
    publishMailEvent({ type: "account:sync", accountId });
    await sendPushes(r);
  }
}

function finish(r: Round, status: SyncResult["status"]): SyncResult {
  const accountId = r.account.id;
  const changed = r.added.size + r.updated.size + r.removed.size;
  if (changed) {
    const folders = updateFolderCounts(r.db, accountId);
    if (r.added.size) publishMailEvent({ type: "message:new", accountId, ids: [...r.added] });
    if (r.updated.size) publishMailEvent({ type: "message:update", accountId, ids: [...r.updated] });
    if (r.removed.size) publishMailEvent({ type: "message:remove", accountId, ids: [...r.removed] });
    publishMailEvent({ type: "folder:counts", accountId, ids: folders });
  }
  return { status, added: r.added.size, updated: r.updated.size, removed: r.removed.size };
}

function setSyncState(db: Db, accountId: string, state: SyncState): void {
  db.update(mailAccount).set({ syncState: state }).where(eq(mailAccount.id, accountId)).run();
}

/** `total` and `unread` of the folders = the rows the CRM holds. Returns the folder ids. */
export function updateFolderCounts(db: Db, accountId: string): string[] {
  db.run(sql`update ${mailFolder} set
    total = (select count(*) from ${mailMessage} m where m.folderId = ${mailFolder}.id),
    unread = (select count(*) from ${mailMessage} m where m.folderId = ${mailFolder}.id and m.seen = 0)
    where ${mailFolder.accountId} = ${accountId}`);
  return db
    .select({ id: mailFolder.id })
    .from(mailFolder)
    .where(eq(mailFolder.accountId, accountId))
    .all()
    .map((f) => f.id);
}

// ── Notifications ────────────────────────────────────────────────────────────────────────────

function wantsPush(db: Db, userIds: string[]) {
  if (!userIds.length) return [];
  return db
    .select({ id: userTable.id, locale: userTable.locale })
    .from(userTable)
    .where(and(inArray(userTable.id, userIds), eq(userTable.notifyPush, true)))
    .all();
}

async function sendPushes(r: Round): Promise<void> {
  if (!r.pushes.length) return;
  const users = wantsPush(r.db, mailNotifyUserIds(r.db, r.account.id));
  for (const { from, subject, url, tag } of r.pushes.slice(-MAX_PUSHES_PER_ROUND)) {
    await Promise.all(
      users.map((u) => {
        const t = tFor(mailPush, isLocale(u.locale) ? u.locale : "it");
        const message: PushMessage = { title: from || t("newEmail"), body: subject || t("noSubject"), url, tag };
        return pushToUser(r.db, u.id, message, r.deps.sendPush);
      }),
    );
  }
}

/** Push only (never email about email), once until the mailbox works again. */
async function alertAdmins(r: Round, error: string): Promise<void> {
  const admins = r.db
    .select({ id: userTable.id, banned: userTable.banned, locale: userTable.locale })
    .from(userTable)
    .where(and(eq(userTable.role, "admin"), eq(userTable.notifyPush, true)))
    .all()
    .filter((u) => !u.banned);
  await Promise.all(
    admins.map((u) => {
      const t = tFor(mailPush, isLocale(u.locale) ? u.locale : "it");
      return pushToUser(
        r.db,
        u.id,
        {
          title: t("stalled.title", { name: r.account.name }),
          body: t("stalled.body", { error }), // `error` is the stored Italian diagnostic
          url: "/posta/impostazioni",
          tag: `mail-sync:${r.account.id}`,
        },
        r.deps.sendPush,
      );
    }),
  );
}

// ── Folders ──────────────────────────────────────────────────────────────────────────────────

async function refreshFolderList(r: Round): Promise<Folder[]> {
  const { db, account } = r;
  const listed = await withImap(db, account.id, (port) => port.listFolders(), r.deps);
  const found = listed.filter((f) => f.selectable);
  const known = new Map(
    db
      .select()
      .from(mailFolder)
      .where(eq(mailFolder.accountId, account.id))
      .all()
      .map((f) => [f.path, f]),
  );
  for (const f of found) {
    const row = known.get(f.path);
    const values = { name: f.name, delimiter: f.delimiter, specialUse: f.specialUse };
    if (!row) {
      db.insert(mailFolder)
        .values({ id: randomUUID(), accountId: account.id, path: f.path, ...values })
        .onConflictDoNothing()
        .run();
    } else if (row.name !== f.name || row.specialUse !== f.specialUse || row.delimiter !== f.delimiter) {
      db.update(mailFolder).set(values).where(eq(mailFolder.id, row.id)).run();
    }
  }
  // folders gone from the server (an empty list is a server hiccup, not an empty account)
  const paths = new Set(found.map((f) => f.path));
  for (const row of known.values()) {
    if (!found.length || paths.has(row.path)) continue;
    for (const m of db.select({ id: mailMessage.id }).from(mailMessage).where(eq(mailMessage.folderId, row.id)).all()) {
      r.removed.add(m.id);
    }
    db.delete(mailFolder).where(eq(mailFolder.id, row.id)).run();
  }
  const order = (f: Folder) => SPECIAL_USE_ORDER.indexOf(f.specialUse);
  return db
    .select()
    .from(mailFolder)
    .where(eq(mailFolder.accountId, account.id))
    .all()
    .sort((a, b) => order(a) - order(b) || a.path.localeCompare(b.path));
}

type FolderPass = { folder: Folder; vanished: number[] | null; added: number; serverTotal: number; fresh: boolean };

async function syncFolders(r: Round, onlyInbox: boolean): Promise<void> {
  const folders = await refreshFolderList(r);
  const targets = folders.filter((f) => f.syncEnabled && (!onlyInbox || f.specialUse === "inbox"));
  const passes: FolderPass[] = [];

  // a folder the server refuses (rights, corrupt mailbox) must not stop the others; INBOX must work
  const tolerate = (folder: Folder) => (e: unknown) => {
    if (!(e instanceof ImapError) || e.kind !== "altro" || folder.specialUse === "inbox") throw e;
    console.error(`[mail:sync] ${r.account.id}: cartella saltata (${e.message})`);
  };

  // phase 1: arrivals and flags everywhere, before any deletion (a message moved by another
  // client is then recognised in its new folder while the old row still exists)
  for (const folder of targets) {
    renewLease(r);
    try {
      passes.push(await syncArrivals(r, folder));
    } catch (e) {
      tolerate(folder)(e);
    }
  }
  // phase 2: deletions
  for (const pass of passes) {
    renewLease(r);
    try {
      await syncDeletions(r, pass);
    } catch (e) {
      tolerate(pass.folder)(e);
    }
  }
}

const windowStart = (r: Round) => new Date(r.deps.now().getTime() - r.account.syncDays * DAY_MS);

/** UIDs of the rows of a folder (placeholders, negative, excluded). */
function localRows(db: Db, folderId: string, uidValidity: number) {
  return db
    .select({ id: mailMessage.id, uid: mailMessage.uid })
    .from(mailMessage)
    .where(and(eq(mailMessage.folderId, folderId), eq(mailMessage.uidValidity, uidValidity), gt(mailMessage.uid, 0)))
    .all();
}

async function syncArrivals(r: Round, folder: Folder): Promise<FolderPass> {
  const { db, account } = r;
  const status = await withImap(db, account.id, (port) => port.status(folder.path), r.deps);
  // `uidNext` is written only by a completed round (an action may already know the UIDVALIDITY)
  const first = folder.uidNext === null;
  const reset = folder.uidValidity !== null && folder.uidValidity !== status.uidValidity;

  // New UIDVALIDITY: every UID is meaningless. The rows become placeholders (uid < 0) so that the
  // ones found again by Message-ID keep their id, triage and drafts; the others are deleted below.
  if (reset) {
    db.run(sql`update ${mailMessage} set uid = -rowid, uidValidity = 0
      where folderId = ${folder.id} and uid > 0 and uidValidity <> ${status.uidValidity}`);
  }

  let added = 0;
  if (first || reset || status.uidNext > folder.uidNext!) {
    const from = first || reset ? 0 : (folder.uidNext ?? 0);
    // placeholders known before looking: one made by an action while we fetch must survive this round
    const placeholders = db
      .select({ id: mailMessage.id })
      .from(mailMessage)
      .where(and(eq(mailMessage.folderId, folder.id), lt(mailMessage.uid, 0)))
      .all()
      .map((m) => m.id);
    const uids = await withImap(db, account.id, (port) => port.searchUids(folder.path, windowStart(r)), r.deps);
    const known = new Set(localRows(db, folder.id, status.uidValidity).map((m) => m.uid));
    const wanted = uids.filter((uid) => uid >= from && !known.has(uid));
    added = await fetchMessages(r, folder, status.uidValidity, wanted, !first && !reset && !r.firstSync);
    // placeholders not found again are gone
    for (let i = 0; i < placeholders.length; i += 500) {
      for (const row of db
        .delete(mailMessage)
        .where(and(inArray(mailMessage.id, placeholders.slice(i, i + 500)), lt(mailMessage.uid, 0)))
        .returning({ id: mailMessage.id })
        .all()) {
        r.removed.add(row.id);
      }
    }
  }

  let vanished: number[] | null = null;
  if (!first && !reset) {
    const since = status.highestModseq === null ? "0" : (folder.highestModseq ?? "0");
    if (status.highestModseq === null || status.highestModseq !== folder.highestModseq) {
      vanished = await withImap(
        db,
        account.id,
        async (port) => {
          const changes = await port.fetchChanges(folder.path, since);
          applyFlags(r, folder.id, status.uidValidity, changes.changed);
          return changes.vanished;
        },
        r.deps,
      );
    } else vanished = [];
  }

  db.update(mailFolder)
    .set({
      uidValidity: status.uidValidity,
      uidNext: status.uidNext,
      highestModseq: status.highestModseq,
      lastSyncAt: r.deps.now(),
    })
    .where(eq(mailFolder.id, folder.id))
    .run();

  return {
    folder: { ...folder, uidValidity: status.uidValidity },
    vanished,
    added,
    serverTotal: status.total,
    fresh: first || reset,
  };
}

function applyFlags(r: Round, folderId: string, uidValidity: number, changes: { uid: number; flags: string[] }[]): void {
  if (!changes.length) return;
  const rows = new Map(
    r.db
      .select({
        id: mailMessage.id,
        uid: mailMessage.uid,
        seen: mailMessage.seen,
        flagged: mailMessage.flagged,
        answered: mailMessage.answered,
        draft: mailMessage.draft,
      })
      .from(mailMessage)
      .where(and(eq(mailMessage.folderId, folderId), eq(mailMessage.uidValidity, uidValidity)))
      .all()
      .map((m) => [m.uid, m]),
  );
  for (const change of changes) {
    const row = rows.get(change.uid);
    if (!row) continue;
    const next = flagValues(change.flags);
    if (row.seen === next.seen && row.flagged === next.flagged && row.answered === next.answered && row.draft === next.draft) continue;
    r.db.update(mailMessage).set(next).where(eq(mailMessage.id, row.id)).run();
    r.updated.add(row.id);
  }
}

function flagValues(flags: string[]) {
  const set = new Set(flags.map((f) => f.toLowerCase()));
  const has = (flag: string) => set.has(flag.toLowerCase());
  return {
    seen: has(IMAP_FLAGS.seen),
    flagged: has(IMAP_FLAGS.flagged),
    answered: has(IMAP_FLAGS.answered),
    draft: has(IMAP_FLAGS.draft),
  };
}

async function syncDeletions(r: Round, pass: FolderPass): Promise<void> {
  const { db, account } = r;
  const { folder, vanished } = pass;
  const uidValidity = folder.uidValidity!;
  const now = r.deps.now().getTime();

  if (vanished?.length) removeRows(r, localRows(db, folder.id, uidValidity).filter((m) => vanished.includes(m.uid)), folder.id);

  const previousTotal = memory().serverTotal.get(folder.id);
  memory().serverTotal.set(folder.id, pass.serverTotal);
  if (pass.fresh) {
    memory().reconciledAt.set(folder.id, now);
    return;
  }
  const due = now - (memory().reconciledAt.get(folder.id) ?? 0) >= RECONCILE_EVERY_MS;
  // without VANISHED, fewer messages than expected means something was expunged
  const shrunk = vanished === null && previousTotal !== undefined && pass.serverTotal < previousTotal + pass.added;
  if (!due && !shrunk) return;

  const missing = await withImap(
    db,
    account.id,
    async (port) => {
      // rows read first: what a concurrent process adds after this is not judged
      const local = localRows(db, folder.id, uidValidity);
      const onServer = new Set(await port.searchUids(folder.path));
      removeRows(r, local.filter((m) => !onServer.has(m.uid)), folder.id);
      const known = new Set(local.map((m) => m.uid));
      const nextUid = db.select({ n: mailFolder.uidNext }).from(mailFolder).where(eq(mailFolder.id, folder.id)).get()?.n ?? 0;
      return (await port.searchUids(folder.path, windowStart(r))).filter((uid) => !known.has(uid) && uid < nextUid);
    },
    r.deps,
  );
  // holes (a longer window, an interrupted round)
  await fetchMessages(r, folder, uidValidity, missing, false);
  purgeOutsideWindow(r, folder.id);
  memory().reconciledAt.set(folder.id, now);
}

function removeRows(r: Round, rows: { id: string; uid: number }[], folderId: string): void {
  for (const row of rows) {
    // an action may have moved the row meanwhile: delete only where it was seen
    const where = and(eq(mailMessage.id, row.id), eq(mailMessage.folderId, folderId), eq(mailMessage.uid, row.uid));
    if (!r.db.select({ id: mailMessage.id }).from(mailMessage).where(where).get()) continue;
    relinkToTwin(r.db, r.account.id, row.id);
    r.db.delete(mailMessage).where(where).run();
    r.added.delete(row.id);
    r.updated.delete(row.id);
    r.removed.add(row.id);
  }
}

/** A message moved by another client has a new row: drafts and corrections follow it. */
function relinkToTwin(db: Db, accountId: string, oldId: string): void {
  const old = db.select({ messageId: mailMessage.messageId }).from(mailMessage).where(eq(mailMessage.id, oldId)).get();
  if (!old?.messageId) return;
  const twin = db
    .select({ id: mailMessage.id })
    .from(mailMessage)
    .where(and(eq(mailMessage.accountId, accountId), eq(mailMessage.messageId, old.messageId), sql`${mailMessage.id} <> ${oldId}`))
    .orderBy(desc(mailMessage.createdAt))
    .get();
  if (!twin) return;
  db.update(mailDraft).set({ replyToMessageId: twin.id }).where(eq(mailDraft.replyToMessageId, oldId)).run();
  db.update(mailFeedback).set({ messageId: twin.id }).where(eq(mailFeedback.messageId, oldId)).run();
}

/** Rows older than `syncDays` leave the CRM (not the server), unless starred, snoozed or with a draft. */
function purgeOutsideWindow(r: Round, folderId: string): void {
  const cutoff = new Date(windowStart(r).getTime() - DAY_MS);
  const rows = r.db
    .delete(mailMessage)
    .where(
      and(
        eq(mailMessage.folderId, folderId),
        lt(mailMessage.receivedAt, cutoff),
        eq(mailMessage.flagged, false),
        isNull(mailMessage.snoozedUntil),
        sql`not exists (select 1 from ${mailDraft} d where d.replyToMessageId = ${mailMessage.id} and d.status not in ('inviata', 'scartata'))`,
      ),
    )
    .returning({ id: mailMessage.id })
    .all();
  for (const row of rows) r.removed.add(row.id);
}

// ── New messages ─────────────────────────────────────────────────────────────────────────────

type RuleMove = { id: string; uid: number; destination: Folder };

/** Downloads and stores `uids` (oldest first, in batches). `live` = really new mail, to notify. */
async function fetchMessages(r: Round, folder: Folder, uidValidity: number, uids: number[], live: boolean): Promise<number> {
  const { db, account } = r;
  let added = 0;
  for (let i = 0; i < uids.length; i += BATCH) {
    renewLease(r);
    const batch = uids.slice(i, i + BATCH);
    await withImap(
      db,
      account.id,
      async (port) => {
        const headers = await port.fetchHeaders(folder.path, { uids: batch });
        const markRead: number[] = [];
        const moves: RuleMove[] = [];
        for (const message of headers.sort((a, b) => a.uid - b.uid)) {
          const body = HEADERS_ONLY.includes(folder.specialUse) ? null : await readBody(port, folder.path, message);
          // a slow server can stretch a batch past the lease: check we still own the mailbox
          renewLease(r);
          if (storeMessage(r, folder, uidValidity, message, body, live, markRead, moves)) added++;
        }
        try {
          await applyRuleCommands(r, port, folder, markRead, moves);
        } catch (e) {
          // The server did not take the rules' «read»/«move»: forget the rows that needed them, so
          // the next round downloads them again and retries (a stored row is never looked at twice).
          forgetPending(r, folder, uidValidity, markRead, moves);
          throw e;
        }
      },
      r.deps,
    );
  }
  return added;
}

type Body = { text: string; truncated: boolean };

export function htmlToPlainText(html: string): string {
  // hostile nesting would keep the parser busy for seconds; such HTML needs no layout anyway
  if (htmlTooTangled(html)) return stripTags(html);
  return convert(html, {
    wordwrap: false,
    limits: { maxInputLength: HTML_FETCH_BYTES },
    selectors: [
      { selector: "img", format: "skip" },
      { selector: "a", options: { ignoreHref: true } },
      ...["h1", "h2", "h3", "h4", "h5", "h6"].map((selector) => ({ selector, options: { uppercase: false } })),
    ],
  });
}

/** The readable text of a message: `text/plain`, else the HTML converted. Null if it cannot be read. */
export async function readBody(port: ImapPort, path: string, message: Pick<ImapHeaderMessage, "uid" | "body">): Promise<Body | null> {
  const { text, html } = message.body;
  const fetchPart = async (partId: string, maxBytes: number) =>
    (await port.fetchBodyParts(path, message.uid, [partId], { maxBytes }))[partId];
  try {
    let content: { text: string; truncated: boolean } | undefined;
    if (text) content = await fetchPart(text.partId, TEXT_FETCH_BYTES);
    if (!content?.text.trim() && html) {
      const source = await fetchPart(html.partId, HTML_FETCH_BYTES);
      if (source) content = { text: htmlToPlainText(source.text), truncated: source.truncated };
    }
    const cut = truncateUtf8((content?.text ?? "").replace(/\r\n?/g, "\n"), BODY_TEXT_MAX_BYTES);
    return { text: cut.text, truncated: cut.truncated || !!content?.truncated };
  } catch (e) {
    // one broken message must not block the folder; connection problems must
    if (e instanceof ImapError && e.kind !== "altro") throw e;
    return null;
  }
}

/** What a copy of the same message already knows (moved by another client, or a rebuilt folder). */
const CARRIED = [
  "threadId",
  "category",
  "priority",
  "needsReply",
  "summary",
  "triage",
  "triageStatus",
  "triageSource",
  "triagedAt",
  "snoozedUntil",
  "wokeAt",
] as const;

function findTwin(db: Db, accountId: string, messageId: string): MessageRow | undefined {
  return db
    .select({ message: mailMessage })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .where(
      and(
        eq(mailMessage.accountId, accountId),
        eq(mailMessage.messageId, messageId),
        sql`${mailFolder.specialUse} not in ('sent', 'drafts')`,
      ),
    )
    .orderBy(desc(mailMessage.createdAt))
    .get()?.message;
}

/** Inserts one message (or adopts its placeholder). True when a new row was created. */
function storeMessage(
  r: Round,
  folder: Folder,
  uidValidity: number,
  message: ImapHeaderMessage,
  body: Body | null,
  live: boolean,
  markRead: number[],
  moves: RuleMove[],
): boolean {
  const { db, account } = r;
  const { envelope, headers } = message;
  const flags = flagValues(message.flags);
  const messageId = envelope.messageId;

  const exists = db
    .select({ id: mailMessage.id })
    .from(mailMessage)
    .where(and(eq(mailMessage.folderId, folder.id), eq(mailMessage.uidValidity, uidValidity), eq(mailMessage.uid, message.uid)))
    .get();
  if (exists) return false;

  if (messageId) {
    const placeholder = db
      .select({ id: mailMessage.id })
      .from(mailMessage)
      .where(and(eq(mailMessage.folderId, folder.id), eq(mailMessage.messageId, messageId), lt(mailMessage.uid, 0)))
      .get();
    if (placeholder) {
      db.update(mailMessage)
        .set({ uid: message.uid, uidValidity, ...flags, attachments: message.body.attachments })
        .where(eq(mailMessage.id, placeholder.id))
        .run();
      r.updated.add(placeholder.id);
      return false;
    }
  }

  const signals = heuristicSignals(headers);
  const from = envelope.from[0] ?? { name: "", address: "" };
  const header = (name: string) => [headers[name] ?? []].flat()[0];
  const references = ancestorIds(null, (header("references") ?? "").split(/\s+/)).reverse().slice(-50);
  const date = envelope.date ?? message.receivedAt;
  const subject = envelope.subject.slice(0, 998);
  const twin = messageId ? findTwin(db, account.id, messageId) : undefined;
  const threadId =
    twin?.threadId ??
    resolveThread(db, account.id, {
      messageId,
      inReplyTo: envelope.inReplyTo,
      references,
      subject,
      participants: [...envelope.from, ...envelope.to, ...envelope.cc].map((a) => a.address),
      date,
    });

  const id = randomUUID();
  const row: typeof mailMessage.$inferInsert = {
    id,
    accountId: account.id,
    folderId: folder.id,
    uid: message.uid,
    uidValidity,
    messageId,
    inReplyTo: envelope.inReplyTo,
    references,
    threadId,
    subject,
    fromName: from.name,
    fromAddress: from.address,
    to: envelope.to,
    cc: envelope.cc,
    replyTo: envelope.replyTo,
    date,
    receivedAt: message.receivedAt,
    ...flags,
    size: message.size,
    snippet: body ? makeSnippet(body.text) : "",
    hasAttachments: message.body.attachments.some((a) => !a.inline),
    attachments: message.body.attachments,
    bodyText: body?.text ?? null,
    bodyState: body ? (body.truncated ? "troncato" : "testo") : "nessuno",
    listId: signals.listId,
    listUnsubscribe: header("list-unsubscribe")?.slice(0, 2000) ?? null,
    listUnsubscribePost: /one-click/i.test(header("list-unsubscribe-post") ?? ""),
    isBulk: signals.isBulk,
    isAutomated: signals.isAutomated,
    auth: Object.keys(signals.auth).length ? signals.auth : null,
    // «X-Spam: Yes» counts as certain whatever the score: the triage only sees this column
    spamScore: signals.spamCertain ? Math.max(signals.spamScore ?? 0, SPAM_CERTAIN_SCORE) : signals.spamScore,
    createdAt: r.deps.now(),
  };

  if (twin) {
    for (const key of CARRIED) Object.assign(row, { [key]: twin[key] });
    return insert(r, row);
  }
  if (folder.specialUse !== "inbox") return insert(r, row); // triageStatus stays `saltato`

  // a new message in the inbox: CRM rules, then the triage queue
  const { matched, actions } = matchRules(r.rules, {
    accountId: account.id,
    fromAddress: from.address,
    fromName: from.name,
    to: envelope.to,
    cc: envelope.cc,
    subject,
    listId: signals.listId,
  });
  const destination = actions.moveTo ? ruleDestination(db, account.id, actions.moveTo) : undefined;
  const binned = destination?.specialUse === "junk" || destination?.specialUse === "trash";
  const old = !live && r.deps.now().getTime() - message.receivedAt.getTime() > r.backfillMs;
  const skip = actions.skipAi || !account.aiEnabled || old || binned;
  if (actions.setCategory) row.category = actions.setCategory;
  if (actions.setPriority !== undefined) row.priority = actions.setPriority;
  if (actions.setCategory || actions.setPriority !== undefined) row.triageSource = "regola";
  row.triageStatus = skip ? "saltato" : "da_fare";
  if (actions.markRead) row.seen = true;

  if (!insert(r, row)) return false;
  recordRuleHits(db, matched.map((rule) => rule.id), r.deps.now());
  if (actions.markRead && !flags.seen) markRead.push(message.uid);
  if (destination && destination.id !== folder.id) moves.push({ id, uid: message.uid, destination });
  if (live && skip && !binned && !row.seen && shouldNotify(account, actions)) {
    r.pushes.push({
      messageId: id,
      from: from.name || from.address,
      subject,
      url: `/posta?m=${id}`,
      tag: `mail:${threadId}`,
    });
  }
  return true;
}

/** Without a triage only `tutte` notifies; a rule's `notify` wins. Triaged mail: see src/server/ai. */
function shouldNotify(account: Account, actions: MergedActions): boolean {
  return actions.notify ?? account.notifyLevel === "tutte";
}

function insert(r: Round, row: typeof mailMessage.$inferInsert): boolean {
  const res = r.db.insert(mailMessage).values(row).onConflictDoNothing().run();
  if (Number(res.changes) !== 1) return false;
  r.added.add(row.id);
  return true;
}

function ruleDestination(db: Db, accountId: string, moveTo: string): Folder | undefined {
  const special = (SPECIAL_USES as readonly string[]).includes(moveTo);
  return db
    .select()
    .from(mailFolder)
    .where(
      and(
        eq(mailFolder.accountId, accountId),
        special ? eq(mailFolder.specialUse, moveTo as SpecialUse) : eq(mailFolder.id, moveTo),
      ),
    )
    .get();
}

/**
 * Deletes the rows of this batch whose rule commands may not have reached the server. Rows already
 * moved have left `folder` and stay. They were stored a moment ago: nothing points at them yet.
 */
function forgetPending(r: Round, folder: Folder, uidValidity: number, markRead: number[], moves: RuleMove[]): void {
  const uids = [...new Set([...markRead, ...moves.map((m) => m.uid)])];
  if (!uids.length) return;
  const gone = r.db
    .delete(mailMessage)
    .where(and(eq(mailMessage.folderId, folder.id), eq(mailMessage.uidValidity, uidValidity), inArray(mailMessage.uid, uids)))
    .returning({ id: mailMessage.id })
    .all();
  const ids = new Set(gone.map((g) => g.id));
  for (const id of ids) r.added.delete(id);
  r.pushes = r.pushes.filter((p) => !ids.has(p.messageId));
}

async function applyRuleCommands(r: Round, port: ImapPort, folder: Folder, markRead: number[], moves: RuleMove[]): Promise<void> {
  if (markRead.length) await port.addFlags(folder.path, markRead, [IMAP_FLAGS.seen]);
  const byDestination = new Map<string, RuleMove[]>();
  for (const m of moves) byDestination.set(m.destination.id, [...(byDestination.get(m.destination.id) ?? []), m]);
  for (const group of byDestination.values()) {
    const { destination } = group[0];
    const map = await port.move(folder.path, group.map((m) => m.uid), destination.path);
    for (const m of group) relocate(r.db, m.id, destination, map?.get(m.uid));
  }
}

/**
 * The row follows its message to another folder, keeping its id (drafts point at it). Without the
 * new UID (no UIDPLUS) it becomes a placeholder, adopted by Message-ID at the next round.
 */
export function relocate(db: Db, id: string, destination: Pick<Folder, "id" | "uidValidity">, newUid: number | undefined): void {
  const uidValidity = destination.uidValidity;
  if (newUid !== undefined && uidValidity !== null) {
    const taken = db
      .select({ id: mailMessage.id })
      .from(mailMessage)
      .where(
        and(
          eq(mailMessage.folderId, destination.id),
          eq(mailMessage.uidValidity, uidValidity),
          eq(mailMessage.uid, newUid),
        ),
      )
      .get();
    db.transaction((tx) => {
      // Another process already stored it there as a new message: ours wins, because drafts,
      // corrections and tickets point at it and it carries the triage. Whatever pointed at the
      // fresh copy follows (the foreign keys would otherwise turn those links into nulls).
      if (taken && taken.id !== id) {
        tx.update(mailDraft).set({ replyToMessageId: id }).where(eq(mailDraft.replyToMessageId, taken.id)).run();
        tx.update(mailFeedback).set({ messageId: id }).where(eq(mailFeedback.messageId, taken.id)).run();
        tx.run(sql`update or ignore ticket_message set mailMessageId = ${id} where mailMessageId = ${taken.id}`);
        tx.delete(mailMessage).where(eq(mailMessage.id, taken.id)).run();
      }
      tx.update(mailMessage)
        .set({ folderId: destination.id, uid: newUid, uidValidity })
        .where(eq(mailMessage.id, id))
        .run();
    });
    return;
  }
  const row = db.select({ messageId: mailMessage.messageId }).from(mailMessage).where(eq(mailMessage.id, id)).get();
  if (!row?.messageId) {
    db.delete(mailMessage).where(eq(mailMessage.id, id)).run(); // nothing to recognise it by
    return;
  }
  db.run(sql`update ${mailMessage} set folderId = ${destination.id}, uid = -rowid, uidValidity = 0 where id = ${id}`);
}

// ── Threads ──────────────────────────────────────────────────────────────────────────────────

type ThreadInput = {
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  subject: string;
  participants: string[];
  date: Date;
};

/** Thread of a new message; merges the threads of replies that arrived before their original. */
export function resolveThread(db: Db, accountId: string, m: ThreadInput): string {
  const ofAccount = eq(mailMessage.accountId, accountId);
  const ids = [...new Set([...(m.messageId ? [m.messageId] : []), ...ancestorIds(m.inReplyTo, m.references)])];
  const known = new Map<string, string>();
  if (ids.length) {
    for (const row of db
      .select({ messageId: mailMessage.messageId, threadId: mailMessage.threadId })
      .from(mailMessage)
      .where(and(ofAccount, inArray(mailMessage.messageId, ids)))
      .all()) {
      known.set(row.messageId!, row.threadId);
    }
  }
  // replies synced before this message (INBOX before Sent)
  const replies = m.messageId
    ? db
        .select({ threadId: mailMessage.threadId })
        .from(mailMessage)
        .where(and(ofAccount, eq(mailMessage.inReplyTo, m.messageId)))
        .all()
        .map((r) => r.threadId)
    : [];
  let threadId =
    (m.messageId ? known.get(m.messageId) : undefined) ??
    pickThreadId(known, m.inReplyTo, m.references) ??
    replies[0] ??
    subjectThread(db, accountId, m);
  threadId ??= randomUUID();
  for (const other of new Set(replies)) {
    if (other === threadId) continue;
    db.update(mailMessage).set({ threadId }).where(and(ofAccount, eq(mailMessage.threadId, other))).run();
    db.update(mailDraft).set({ threadId }).where(and(eq(mailDraft.accountId, accountId), eq(mailDraft.threadId, other))).run();
  }
  return threadId;
}

function subjectThread(db: Db, accountId: string, m: ThreadInput): string | null {
  const subject = normalizeSubject(m.subject);
  if (!subject) return null;
  const span = SUBJECT_THREAD_DAYS * DAY_MS;
  const candidates = db
    .select({
      threadId: mailMessage.threadId,
      subject: mailMessage.subject,
      fromAddress: mailMessage.fromAddress,
      to: mailMessage.to,
      cc: mailMessage.cc,
      date: mailMessage.date,
    })
    .from(mailMessage)
    .where(
      and(
        eq(mailMessage.accountId, accountId),
        gt(mailMessage.date, new Date(m.date.getTime() - span)),
        lt(mailMessage.date, new Date(m.date.getTime() + span)),
        sql`instr(lower(${mailMessage.subject}), ${subject}) > 0`,
      ),
    )
    .orderBy(desc(mailMessage.date))
    .limit(200)
    .all()
    .map((c) => ({
      threadId: c.threadId,
      subject: c.subject,
      participants: [c.fromAddress, ...c.to.map((a) => a.address), ...c.cc.map((a) => a.address)],
      date: c.date,
    }));
  return pickThreadBySubject(m, candidates);
}

/** Tests: forget what the process remembers between rounds. */
export function resetSyncMemory(): void {
  delete g.__crmMailSync;
}
