/**
 * The read API of the mail client: lists grouped by thread, one thread, counters, recipient
 * suggestions. Everything is filtered by the mailboxes the user may see. Dates are epoch
 * milliseconds, so server components and JSON routes give the same shapes.
 */
import { and, count, desc, eq, gt, inArray, isNull, lt, lte, ne, not, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, mailAccount, mailDraft, mailFolder, mailMessage } from "@/db/schema";
import {
  MAIL_VIEWS,
  SPECIAL_USE_ORDER,
  type Address,
  type AttachmentMeta,
  type AuthResults,
  type Category,
  type MailView,
  type MailboxColor,
  type SpecialUse,
  type SyncState,
  type TriageStatus,
  type UnsubscribeMethods,
} from "@/domain/mail/types";
import { parseListUnsubscribe } from "@/domain/mail/unsubscribe";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { ref } from "@/i18n/ref";
import { getSettings } from "@/server/settings";
import { accessibleAccountIds, ACCOUNT_NOT_FOUND, type MailUser } from "./access";
import { ensureBodyText, loadStructures, showImagesFor } from "./body";
import type { MailDeps } from "./imap/pool";
import { MailNotFoundError, requireMessage } from "./message-access";
import { searchConditions } from "./search";

const DAY_MS = 86_400_000;
export const PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const OPEN_DRAFTS = ["da_approvare", "bozza"] as const;
/** «Bozze e programmate»: drafts a person left, scheduled or that failed (not the AI's, not sent). */
export const OWN_DRAFTS = ["bozza", "programmata", "errore"] as const;
/** Folders that are not «the conversation» (views other than the folder itself skip them). */
const NOT_RECEIVED: SpecialUse[] = ["trash", "junk", "drafts", "sent"];

// ── Views ────────────────────────────────────────────────────────────────────────────────────

const notSnoozed = (now: Date) => or(isNull(mailMessage.snoozedUntil), lte(mailMessage.snoozedUntil, now))!;
const inInbox = () => eq(mailFolder.specialUse, "inbox");
const received = () => notInArray(mailFolder.specialUse, NOT_RECEIVED);
const notSpam = () => or(isNull(mailMessage.category), notInArray(mailMessage.category, ["spam", "phishing"]))!;

/** Some message of the same thread, outside drafts, trash and spam, satisfies `extra`. */
const laterInThread = (extra: SQL) => sql`exists (
  select 1 from mail_message n join mail_folder nf on nf.id = n.folderId
  where n.accountId = ${mailMessage.accountId} and n.threadId = ${mailMessage.threadId}
    and n.receivedAt > ${mailMessage.receivedAt} and ${extra})`;

/**
 * A composer opened and left without typing anything (purged after a day): neither listed in
 * «Bozze e programmate» nor counted. The page filters with `isEmptyNewDraft`, the same test.
 */
const emptyNewDraft = () =>
  sql`(${mailDraft.kind} = 'nuova' and ${mailDraft.status} = 'bozza' and trim(${mailDraft.subject}) = ''
    and trim(${mailDraft.body}) = '' and ${mailDraft.to} = '[]' and ${mailDraft.cc} = '[]' and ${mailDraft.bcc} = '[]'
    and ${mailDraft.attachments} = '[]')`;

/** The conditions of a view over `mail_message` joined with its folder. */
function viewConditions(db: Db, view: MailView, now: Date): SQL[] {
  switch (view) {
    case "arrivo":
      return [inInbox(), notSnoozed(now)];
    case "approvare":
      // a snoozed email stays here while its draft waits: the approval queue must not hide work
      return [
        received(),
        sql`exists (select 1 from mail_draft d where d.accountId = ${mailMessage.accountId}
          and d.threadId = ${mailMessage.threadId} and d.status = 'da_approvare')`,
      ];
    case "bozze":
      return [
        sql`exists (select 1 from mail_draft d where d.accountId = ${mailMessage.accountId}
          and d.threadId = ${mailMessage.threadId} and d.status in ('bozza', 'programmata', 'errore'))`,
      ];
    case "importanti":
      return [inInbox(), notSnoozed(now), gt(mailMessage.priority, 1)];
    case "rispondere":
      return [
        received(),
        notSnoozed(now),
        eq(mailMessage.needsReply, true),
        eq(mailMessage.answered, false),
        sql`not ${laterInThread(sql`nf.specialUse = 'sent'`)}`,
      ];
    case "attesa": {
      const waited = new Date(now.getTime() - getSettings(db).mail.followUpDays * DAY_MS);
      return [
        eq(mailFolder.specialUse, "sent"),
        notSnoozed(now),
        lt(mailMessage.receivedAt, waited),
        // an out-of-office, a delivery report or a mailing is not the answer being waited for
        sql`not ${laterInThread(sql`nf.specialUse not in ('drafts', 'trash', 'junk') and n.isAutomated = 0 and n.isBulk = 0
          and lower(n.fromAddress) not like 'mailer-daemon@%' and lower(n.fromAddress) not like 'postmaster@%'`)}`,
      ];
    }
    case "stella":
      return [notInArray(mailFolder.specialUse, ["trash", "drafts"]), notSnoozed(now), eq(mailMessage.flagged, true)];
    case "rimandate":
      return [gt(mailMessage.snoozedUntil, now)];
    case "newsletter":
      return [
        received(),
        notSnoozed(now),
        notSpam(),
        or(eq(mailMessage.isBulk, true), inArray(mailMessage.category, ["newsletter", "promozione"]))!,
      ];
    case "spam":
      return [
        notSnoozed(now),
        or(
          eq(mailFolder.specialUse, "junk"),
          and(received(), inArray(mailMessage.category, ["spam", "phishing"])),
        )!,
      ];
  }
}

// ── List ─────────────────────────────────────────────────────────────────────────────────────

export type ListParams = {
  view?: MailView;
  accountId?: string;
  folderId?: string;
  query?: string;
  cursor?: string | null;
  limit?: number;
  sort?: "data" | "importanza";
};

export type MailStamp = { id: string; name: string; color: MailboxColor; monogram: string };

export type MessageListItem = {
  /** The latest message of the thread in this list: what opening the row shows. */
  id: string;
  /** Every message of the thread in this list: what actions on the row apply to. */
  ids: string[];
  threadId: string;
  accountId: string;
  account: MailStamp;
  folderId: string;
  folderUse: SpecialUse;
  from: Address;
  to: Address[];
  subject: string;
  snippet: string;
  summary: string | null;
  summaryHr?: string | null;
  category: Category | null;
  /** The highest of the thread. */
  priority: number | null;
  /** False when any message in the list is unread. */
  seen: boolean;
  flagged: boolean;
  hasAttachments: boolean;
  receivedAt: number;
  wokeAt: number | null;
  snoozedUntil: number | null;
  threadCount: number;
  /** A draft of this thread is waiting (to approve or being written). */
  hasDraft: boolean;
  needsReply: boolean;
  triageStatus: TriageStatus;
};

export type MessagePage = { items: MessageListItem[]; nextCursor: string | null };

type Cursor = { priority: number; at: number; id: string };

function parseCursor(value: string | null | undefined, byImportance: boolean): Cursor | null {
  if (!value) return null;
  const parts = value.split("|");
  if (parts.length !== (byImportance ? 3 : 2)) return null;
  const [priority, at, id] = byImportance ? [Number(parts[0]), Number(parts[1]), parts[2]] : [0, Number(parts[0]), parts[1]];
  return Number.isFinite(priority) && Number.isFinite(at) && id ? { priority, at, id } : null;
}

/** Conditions of what a list shows: view, folder or mailbox, then the search. */
function scopeConditions(db: Db, user: MailUser, params: ListParams, now: Date): SQL[] {
  const accounts = accessibleAccountIds(db, user);
  if (params.accountId && !accounts.includes(params.accountId)) throw new MailNotFoundError(ACCOUNT_NOT_FOUND, ref(mailErrors, "access.accountNotFound"));
  if (!accounts.length) return [sql`0`];
  const out: SQL[] = [inArray(mailMessage.accountId, params.accountId ? [params.accountId] : accounts)];
  const search = params.query?.trim() ? searchConditions(params.query) : [];

  if (params.folderId) {
    const folder = db.select().from(mailFolder).where(eq(mailFolder.id, params.folderId)).get();
    if (!folder || !accounts.includes(folder.accountId)) throw new MailNotFoundError("Cartella non trovata", ref(mailErrors, "actions.noFolder"));
    out.push(eq(mailMessage.folderId, folder.id));
    if (folder.specialUse === "inbox" && !search.length) out.push(notSnoozed(now));
  } else if (search.length && (!params.view || params.view === "arrivo")) {
    // a search from the inbox looks everywhere but spam and trash
    out.push(notInArray(mailFolder.specialUse, ["junk", "trash"]));
  } else {
    out.push(...viewConditions(db, params.view ?? "arrivo", now));
  }
  return [...out, ...search];
}

export function listMessages(db: Db, user: MailUser, params: ListParams = {}, now: Date = new Date()): MessagePage {
  const limit = Math.min(Math.max(Math.trunc(params.limit ?? PAGE_SIZE) || PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const byImportance = params.sort === "importanza";
  const at = sql<number>`coalesce(${mailMessage.wokeAt}, ${mailMessage.receivedAt})`;
  const thread = sql`partition by ${mailMessage.accountId}, ${mailMessage.threadId}`;

  const scope = db
    .select({
      mid: sql<string>`${mailMessage.id}`.as("mid"),
      at: at.mapWith(Number).as("at"),
      rank: sql<number>`row_number() over (${thread} order by ${at} desc, ${mailMessage.id} desc)`.mapWith(Number).as("rank"),
      prio: sql<number>`max(coalesce(${mailMessage.priority}, 0)) over (${thread})`.mapWith(Number).as("prio"),
      graded: sql<number>`count(${mailMessage.priority}) over (${thread})`.mapWith(Number).as("graded"),
      allSeen: sql<number>`min(${mailMessage.seen}) over (${thread})`.mapWith(Number).as("allSeen"),
      anyFlagged: sql<number>`max(${mailMessage.flagged}) over (${thread})`.mapWith(Number).as("anyFlagged"),
      anyFiles: sql<number>`max(${mailMessage.hasAttachments}) over (${thread})`.mapWith(Number).as("anyFiles"),
      anyReply: sql<number>`max(${mailMessage.needsReply}) over (${thread})`.mapWith(Number).as("anyReply"),
      members: sql<string>`group_concat(${mailMessage.id}) over (${thread})`.as("members"),
    })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .where(and(...scopeConditions(db, user, params, now)))
    .as("scope");

  const cursor = parseCursor(params.cursor, byImportance);
  let after: SQL | undefined;
  if (cursor) {
    const older = sql`(${scope.at} < ${cursor.at} or (${scope.at} = ${cursor.at} and ${scope.mid} < ${cursor.id}))`;
    after = byImportance
      ? sql`(${scope.prio} < ${cursor.priority} or (${scope.prio} = ${cursor.priority} and ${older}))`
      : older;
  }
  const rows = db
    .select()
    .from(scope)
    .where(and(sql`${scope.rank} = 1`, after))
    .orderBy(...(byImportance ? [desc(scope.prio)] : []), desc(scope.at), desc(scope.mid))
    .limit(limit + 1)
    .all();

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor = rows.length > limit && last ? `${byImportance ? `${last.prio}|` : ""}${last.at}|${last.mid}` : null;
  if (!page.length) return { items: [], nextCursor: null };

  const messages = new Map(
    db
      .select({ message: mailMessage, folderUse: mailFolder.specialUse })
      .from(mailMessage)
      .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
      .where(inArray(mailMessage.id, page.map((r) => r.mid)))
      .all()
      .map((r) => [r.message.id, r]),
  );
  const threadIds = [...new Set([...messages.values()].map((r) => r.message.threadId))];
  const stamps = accountStamps(db);
  const counts = new Map(
    db
      .select({
        accountId: mailMessage.accountId,
        threadId: mailMessage.threadId,
        n: sql<number>`count(distinct coalesce(${mailMessage.messageId}, ${mailMessage.id}))`.mapWith(Number),
      })
      .from(mailMessage)
      .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
      .where(and(inArray(mailMessage.threadId, threadIds), notInArray(mailFolder.specialUse, ["drafts", "trash", "junk"])))
      .groupBy(mailMessage.accountId, mailMessage.threadId)
      .all()
      .map((r) => [`${r.accountId}:${r.threadId}`, r.n]),
  );
  const drafted = threadsWithDraft(db, threadIds);

  const items = page.flatMap((r): MessageListItem[] => {
    const found = messages.get(r.mid);
    if (!found) return [];
    const m = found.message;
    const key = `${m.accountId}:${m.threadId}`;
    const members = r.members.split(",");
    return [
      {
        id: m.id,
        ids: members,
        threadId: m.threadId,
        accountId: m.accountId,
        account: stamps.get(m.accountId)!,
        folderId: m.folderId,
        folderUse: found.folderUse,
        from: { name: m.fromName, address: m.fromAddress },
        to: m.to,
        subject: m.subject,
        snippet: m.snippet,
        summary: m.summary,
        summaryHr: m.triage?.i18n?.hr?.summary ?? null,
        category: m.category,
        priority: r.graded ? r.prio : null,
        seen: !!r.allSeen,
        flagged: !!r.anyFlagged,
        hasAttachments: !!r.anyFiles,
        receivedAt: m.receivedAt.getTime(),
        wokeAt: m.wokeAt?.getTime() ?? null,
        snoozedUntil: m.snoozedUntil?.getTime() ?? null,
        threadCount: Math.max(counts.get(key) ?? 0, members.length === 1 ? 1 : 0),
        hasDraft: drafted.has(key),
        needsReply: !!r.anyReply,
        triageStatus: m.triageStatus,
      },
    ];
  });
  return { items, nextCursor };
}

function accountStamps(db: Db): Map<string, MailStamp> {
  return new Map(
    db
      .select({ id: mailAccount.id, name: mailAccount.name, color: mailAccount.color, monogram: mailAccount.monogram })
      .from(mailAccount)
      .all()
      .map((a) => [a.id, a]),
  );
}

/** `accountId:threadId` of the threads with a draft open. */
function threadsWithDraft(db: Db, threadIds: string[]): Set<string> {
  return new Set(
    db
      .select({ accountId: mailDraft.accountId, threadId: mailDraft.threadId })
      .from(mailDraft)
      .where(and(inArray(mailDraft.threadId, threadIds), inArray(mailDraft.status, [...OPEN_DRAFTS])))
      .all()
      .map((d) => `${d.accountId}:${d.threadId}`),
  );
}

// ── One thread ───────────────────────────────────────────────────────────────────────────────

type MessageRow = typeof mailMessage.$inferSelect;

export type ThreadMessage = {
  id: string;
  folderId: string;
  folderPath: string;
  folderUse: SpecialUse;
  messageId: string | null;
  subject: string;
  from: Address;
  to: Address[];
  cc: Address[];
  replyTo: Address[];
  date: number;
  receivedAt: number;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  size: number;
  snippet: string;
  /** The stored text (≤ 32 KB). */
  bodyText: string | null;
  truncated: boolean;
  /** True = show the iframe of `/api/posta/messaggi/<id>/corpo`; false = show `bodyText`. */
  hasHtml: boolean;
  /** «Mostra sempre le immagini» is on for this sender. */
  showImages: boolean;
  attachments: AttachmentMeta[];
  listId: string | null;
  unsubscribe: UnsubscribeMethods;
  auth: AuthResults | null;
  spamScore: number | null;
  isBulk: boolean;
  category: Category | null;
  priority: number | null;
  needsReply: boolean;
  summary: string | null;
  triage: MessageRow["triage"];
  triageStatus: TriageStatus;
  triageSource: MessageRow["triageSource"];
  snoozedUntil: number | null;
};

export type MailThread = {
  threadId: string;
  openedId: string;
  subject: string;
  account: MailStamp & { email: string; displayName: string; aiEnabled: boolean };
  /** Oldest first. */
  messages: ThreadMessage[];
  hasDraft: boolean;
};

/** The conversation of a message. Marks nothing as read. */
export async function getThread(db: Db, user: MailUser, messageId: string, deps: Partial<MailDeps> = {}): Promise<MailThread> {
  const opened = requireMessage(db, user, messageId);
  const { accountId, threadId } = opened.message;
  const account = db.select().from(mailAccount).where(eq(mailAccount.id, accountId)).get()!;
  const openedUse = opened.folder.specialUse;

  const all = db
    .select({ message: mailMessage, folder: mailFolder })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .where(and(eq(mailMessage.accountId, accountId), eq(mailMessage.threadId, threadId), ne(mailFolder.specialUse, "drafts")))
    .all()
    // binned and spam messages only when that is what was opened
    .filter((r) => (r.folder.specialUse !== "trash" && r.folder.specialUse !== "junk") || r.folder.specialUse === openedUse);
  if (!all.some((r) => r.message.id === messageId)) all.push(opened);

  // one copy per Message-ID: the opened one, else the one in the most relevant folder
  const rank = (r: (typeof all)[number]) =>
    r.message.id === messageId ? -1 : SPECIAL_USE_ORDER.indexOf(r.folder.specialUse);
  const unique = new Map<string, (typeof all)[number]>();
  for (const r of [...all].sort((a, b) => rank(a) - rank(b))) {
    const key = r.message.messageId ?? r.message.id;
    if (!unique.has(key)) unique.set(key, r);
  }
  const rows = [...unique.values()].sort((a, b) => a.message.receivedAt.getTime() - b.message.receivedAt.getTime());

  const structures = await loadStructures(db, rows.map((r) => r.message), deps);
  const lazy = new Map<string, string | null>();
  for (const r of rows.filter((r) => r.message.bodyState === "nessuno").slice(-10)) {
    lazy.set(r.message.id, await ensureBodyText(db, r.message.id, deps));
  }

  const messages = rows.map(({ message: m, folder }): ThreadMessage => ({
    id: m.id,
    folderId: folder.id,
    folderPath: folder.path,
    folderUse: folder.specialUse,
    messageId: m.messageId,
    subject: m.subject,
    from: { name: m.fromName, address: m.fromAddress },
    to: m.to,
    cc: m.cc,
    replyTo: m.replyTo,
    date: m.date.getTime(),
    receivedAt: m.receivedAt.getTime(),
    seen: m.seen,
    flagged: m.flagged,
    answered: m.answered,
    size: m.size,
    snippet: m.snippet,
    bodyText: lazy.get(m.id) ?? m.bodyText,
    truncated: m.bodyState === "troncato",
    hasHtml: !!structures.get(m.id)?.html,
    showImages: showImagesFor(db, m.fromAddress),
    attachments: m.attachments,
    listId: m.listId,
    unsubscribe: parseListUnsubscribe(m.listUnsubscribe, m.listUnsubscribePost),
    auth: m.auth,
    spamScore: m.spamScore,
    isBulk: m.isBulk,
    category: m.category,
    priority: m.priority,
    needsReply: m.needsReply,
    summary: m.summary,
    triage: m.triage,
    triageStatus: m.triageStatus,
    triageSource: m.triageSource,
    snoozedUntil: m.snoozedUntil?.getTime() ?? null,
  }));

  return {
    threadId,
    openedId: messageId,
    subject: rows[0].message.subject,
    account: {
      id: account.id,
      name: account.name,
      color: account.color,
      monogram: account.monogram,
      email: account.email,
      displayName: account.displayName,
      aiEnabled: account.aiEnabled,
    },
    messages,
    hasDraft: threadsWithDraft(db, [threadId]).has(`${accountId}:${threadId}`),
  };
}

// ── Counters ─────────────────────────────────────────────────────────────────────────────────

export type FolderCount = {
  id: string;
  path: string;
  name: string;
  delimiter: string;
  specialUse: SpecialUse;
  total: number;
  unread: number;
};

export type AccountCount = MailStamp & {
  email: string;
  enabled: boolean;
  status: SyncState["status"];
  /** Italian sentence while the mailbox is failing. */
  error: string | null;
  lastSyncAt: number | null;
  /** Unread in the inbox. */
  unread: number;
  /** In rail order: inbox, sent, drafts, archive, spam, trash, then the others. */
  folders: FolderCount[];
};

export type MailCounts = {
  /** `arrivo`, `importanti`, `newsletter`: unread threads; `approvare`: drafts; the others: threads. */
  views: Record<MailView, number>;
  accounts: AccountCount[];
  urgentUnread: number;
  importantUnread: number;
  /** The number on «Posta» in the navigation: drafts to approve + urgent unread. */
  badge: number;
};

const UNREAD_VIEWS: MailView[] = ["arrivo", "importanti", "newsletter"];

export function getCounts(db: Db, user: MailUser, now: Date = new Date()): MailCounts {
  const ids = accessibleAccountIds(db, user);
  const views = Object.fromEntries(MAIL_VIEWS.map((v) => [v.slug, 0])) as Record<MailView, number>;
  if (!ids.length) return { views, accounts: [], urgentUnread: 0, importantUnread: 0, badge: 0 };
  const mine = inArray(mailMessage.accountId, ids);

  const threads = (conditions: SQL[]) => {
    const grouped = db
      .select({ threadId: mailMessage.threadId })
      .from(mailMessage)
      .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
      .where(and(mine, ...conditions))
      .groupBy(mailMessage.accountId, mailMessage.threadId)
      .as("grouped");
    return db.select({ n: count() }).from(grouped).get()?.n ?? 0;
  };
  const unread = eq(mailMessage.seen, false);
  for (const { slug } of MAIL_VIEWS) {
    if (slug === "approvare" || slug === "bozze") continue;
    views[slug] = threads([...viewConditions(db, slug, now), ...(UNREAD_VIEWS.includes(slug) ? [unread] : [])]);
  }
  views.approvare =
    db
      .select({ n: count() })
      .from(mailDraft)
      .where(and(inArray(mailDraft.accountId, ids), eq(mailDraft.status, "da_approvare")))
      .get()?.n ?? 0;
  views.bozze =
    db
      .select({ n: count() })
      .from(mailDraft)
      .where(and(inArray(mailDraft.accountId, ids), inArray(mailDraft.status, [...OWN_DRAFTS]), not(emptyNewDraft())))
      .get()?.n ?? 0;
  const urgentUnread = threads([...viewConditions(db, "arrivo", now), unread, eq(mailMessage.priority, 3)]);
  const importantUnread = threads([...viewConditions(db, "arrivo", now), unread, eq(mailMessage.priority, 2)]);

  const inboxUnread = new Map(
    db
      .select({ accountId: mailMessage.accountId, n: count() })
      .from(mailMessage)
      .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
      .where(and(mine, inInbox(), unread, notSnoozed(now)))
      .groupBy(mailMessage.accountId)
      .all()
      .map((r) => [r.accountId, r.n]),
  );
  const folders = db.select().from(mailFolder).where(inArray(mailFolder.accountId, ids)).all();
  const rows = new Map(
    db
      .select()
      .from(mailAccount)
      .where(inArray(mailAccount.id, ids))
      .all()
      .map((a) => [a.id, a]),
  );
  const order = (use: SpecialUse) => {
    const i = (["inbox", "sent", "drafts", "archive", "junk", "trash", "altro"] as SpecialUse[]).indexOf(use);
    return i === -1 ? 99 : i;
  };
  const accounts = ids.map((id): AccountCount => {
    const a = rows.get(id)!;
    return {
      id,
      name: a.name,
      color: a.color,
      monogram: a.monogram,
      email: a.email,
      enabled: a.enabled,
      status: a.syncState.status,
      // i18n: data (stored sync diagnostic, PIANO §7.3)
      error: a.syncState.status === "errore" ? (a.syncState.error ?? "Sincronizzazione non riuscita") : null,
      lastSyncAt: a.syncState.lastSyncAt ?? null,
      unread: inboxUnread.get(id) ?? 0,
      folders: folders
        .filter((f) => f.accountId === id)
        .sort((x, y) => order(x.specialUse) - order(y.specialUse) || x.path.localeCompare(y.path, "it"))
        .map((f) => ({
          id: f.id,
          path: f.path,
          name: f.name,
          delimiter: f.delimiter,
          specialUse: f.specialUse,
          total: f.total,
          unread: f.unread,
        })),
    };
  });
  return { views, accounts, urgentUnread, importantUnread, badge: views.approvare + urgentUnread };
}

// ── Recipients ───────────────────────────────────────────────────────────────────────────────

export type RecipientSuggestion = { name: string; address: string; source: "cliente" | "posta" };

const AUTOMATIC = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)[@+.-]/i;
const MAX_SUGGESTIONS = 10;

/** CRM customers first, then addresses written to or received from in the user's mailboxes. */
export function suggestRecipients(db: Db, user: MailUser, query: string): RecipientSuggestion[] {
  const q = query.trim().toLowerCase().slice(0, 100);
  const accounts = accessibleAccountIds(db, user);
  if (!q || !accounts.length) return [];
  const out = new Map<string, RecipientSuggestion>();
  const add = (name: string | null, address: string | null, source: RecipientSuggestion["source"]) => {
    const key = address?.trim().toLowerCase();
    if (!key || !key.includes("@") || out.has(key) || AUTOMATIC.test(key) || out.size >= MAX_SUGGESTIONS) return;
    out.set(key, { name: name?.trim() ?? "", address: key, source });
  };

  for (const c of db
    .select({ name: customer.name, company: customer.companyName, email: customer.email })
    .from(customer)
    .where(
      sql`${customer.email} is not null and instr(lower(coalesce(${customer.name}, '') || ' ' || coalesce(${customer.companyName}, '') || ' ' || ${customer.email}), ${q}) > 0`,
    )
    .limit(MAX_SUGGESTIONS)
    .all()) {
    add(c.company || c.name, c.email, "cliente");
  }

  const address = sql<string>`lower(json_extract(person.value, '$.address'))`;
  const name = sql<string>`max(json_extract(person.value, '$.name'))`;
  const written = db
    .select({ address, name })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .innerJoin(sql`json_each(${mailMessage.to}) as person`, sql`1`)
    .where(
      and(
        inArray(mailMessage.accountId, accounts),
        eq(mailFolder.specialUse, "sent"),
        sql`instr(lower(coalesce(json_extract(person.value, '$.name'), '') || ' ' || json_extract(person.value, '$.address')), ${q}) > 0`,
      ),
    )
    .groupBy(address)
    .orderBy(desc(count()))
    .limit(MAX_SUGGESTIONS)
    .all();
  for (const p of written) add(p.name, p.address, "posta");

  const senders = db
    .select({ address: mailMessage.fromAddress, name: sql<string>`max(${mailMessage.fromName})` })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .where(
      and(
        inArray(mailMessage.accountId, accounts),
        notInArray(mailFolder.specialUse, ["junk", "trash"]),
        eq(mailMessage.isBulk, false),
        notSpam(),
        sql`instr(lower(${mailMessage.fromName} || ' ' || ${mailMessage.fromAddress}), ${q}) > 0`,
      ),
    )
    .groupBy(mailMessage.fromAddress)
    .orderBy(desc(count()))
    .limit(MAX_SUGGESTIONS)
    .all();
  for (const p of senders) add(p.name, p.address, "posta");

  return [...out.values()];
}
