/**
 * Who writes in bulk to the user's mailboxes, and how much of it is read: the numbers behind the
 * «Iscrizioni» page (the unsubscribe state lives in `mail_subscription`, see ./unsubscribe).
 */
import { and, desc, eq, gte, inArray, isNotNull, notInArray, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailFolder, mailMessage } from "@/db/schema";
import type { AuthResults, Category, UnsubscribeMethods } from "@/domain/mail/types";
import { parseListUnsubscribe } from "@/domain/mail/unsubscribe";
import { accessibleAccountIds, type MailUser } from "./access";

const DAY_MS = 86_400_000;

export type SubscriptionStat = {
  accountId: string;
  /** The List-Id, else `from:<address>` (the key of `mail_subscription`). */
  key: string;
  listId: string | null;
  /** Sender name and address of the latest message. */
  name: string;
  address: string;
  count30: number;
  count90: number;
  /** Share of the last 90 days that was read, 0–1. */
  readRate: number;
  lastReceivedAt: number;
  lastMessageId: string;
  /** From the latest message that carries `List-Unsubscribe`. */
  methods: UnsubscribeMethods;
  category: Category | null;
  /** Authentication of the latest message. */
  auth: AuthResults | null;
};

export function subscriptionKey(listId: string | null, fromAddress: string): string {
  return listId || `from:${fromAddress.toLowerCase()}`;
}

export function subscriptionStats(
  db: Db,
  user: MailUser,
  opts: { accountId?: string; now?: Date } = {},
): SubscriptionStat[] {
  const accessible = accessibleAccountIds(db, user);
  const accounts = opts.accountId ? accessible.filter((id) => id === opts.accountId) : accessible;
  if (!accounts.length) return [];
  const now = (opts.now ?? new Date()).getTime();

  const rows = db
    .select({
      id: mailMessage.id,
      accountId: mailMessage.accountId,
      listId: mailMessage.listId,
      fromName: mailMessage.fromName,
      fromAddress: mailMessage.fromAddress,
      seen: mailMessage.seen,
      receivedAt: mailMessage.receivedAt,
      category: mailMessage.category,
      auth: mailMessage.auth,
      listUnsubscribe: mailMessage.listUnsubscribe,
      listUnsubscribePost: mailMessage.listUnsubscribePost,
    })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .where(
      and(
        inArray(mailMessage.accountId, accounts),
        // what went to spam or the bin is not something you are subscribed to
        notInArray(mailFolder.specialUse, ["sent", "drafts", "junk", "trash"]),
        gte(mailMessage.receivedAt, new Date(now - 90 * DAY_MS)),
        or(isNotNull(mailMessage.listUnsubscribe), isNotNull(mailMessage.listId), eq(mailMessage.isBulk, true)),
      ),
    )
    .orderBy(desc(mailMessage.receivedAt))
    .all();

  const stats = new Map<string, SubscriptionStat & { read: number }>();
  for (const m of rows) {
    const key = subscriptionKey(m.listId, m.fromAddress);
    const id = `${m.accountId} ${key}`;
    let s = stats.get(id);
    if (!s) {
      // rows come newest first: the first one describes the list
      s = {
        accountId: m.accountId,
        key,
        listId: m.listId,
        name: m.fromName || m.fromAddress,
        address: m.fromAddress,
        count30: 0,
        count90: 0,
        readRate: 0,
        read: 0,
        lastReceivedAt: m.receivedAt.getTime(),
        lastMessageId: m.id,
        methods: {},
        category: m.category,
        auth: m.auth,
      };
      stats.set(id, s);
    }
    s.count90++;
    if (m.receivedAt.getTime() >= now - 30 * DAY_MS) s.count30++;
    if (m.seen) s.read++;
    if (!Object.keys(s.methods).length) s.methods = parseListUnsubscribe(m.listUnsubscribe, m.listUnsubscribePost);
  }

  return [...stats.values()]
    .map(({ read, ...s }) => ({ ...s, readRate: read / s.count90 }))
    .sort((a, b) => b.count90 - a.count90 || b.lastReceivedAt - a.lastReceivedAt);
}
