/**
 * The «Iscrizioni» page (docs/posta/DESIGN.md «Iscrizioni»): the numbers of ./subscriptions-stats
 * joined with what a person did about each sender (`mail_subscription`). SERVER ONLY.
 */
import { eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailFolder, mailMessage, mailSubscription } from "@/db/schema";
import { bestUnsubscribeMethod } from "@/domain/mail/unsubscribe";
import type {
  Category,
  SubscriptionStatus,
  UnsubscribeMailto,
  UnsubscribeMethod,
  UnsubscribeMethods,
} from "@/domain/mail/types";
import { accessibleAccountIds, type MailUser } from "./access";
import { subscriptionStats, type SubscriptionStat } from "./subscriptions-stats";
import { mailtoMessage, spamRefusal } from "./unsubscribe";

/** «Non le apri mai»: at least this many in 90 days and none read. */
const SUGGEST_MIN = 4;
/** A list gets this long to stop writing after the unsubscribe. */
const GRACE_MS = 7 * 86_400_000;

export type SubscriptionView = {
  accountId: string;
  /** With `accountId`, the reference the actions of ./unsubscribe take. */
  key: string;
  listId: string | null;
  name: string;
  address: string;
  count30: number;
  count90: number;
  /** 0–1 over the last 90 days. */
  readRate: number;
  /** null when nothing arrived in the last 90 days. */
  lastReceivedAt: Date | null;
  category: Category | null;
  methods: UnsubscribeMethods;
  /** The one «Disiscrivi» uses; null = the sender offers none. */
  method: UnsubscribeMethod | null;
  /** What the `mailto` method would send, for the confirmation. */
  mailto: Required<UnsubscribeMailto> | null;
  /** Why «Disiscrivi» is disabled (spam, phishing, failed signature). */
  refusal: string | null;
  status: SubscriptionStatus;
  actedAt: Date | null;
  actedById: string | null;
  /** The method used when the person acted. */
  actedMethod: UnsubscribeMethod | null;
  error: string | null;
  /** Still writing after the unsubscribe: «Continua a scriverti: blocca?». */
  seenAfterAt: Date | null;
  suggested: boolean;
};

export type SubscriptionFilters = { accountId?: string; status?: SubscriptionStatus; suggestedOnly?: boolean };

export type SubscriptionList = {
  items: SubscriptionView[];
  /** «18 mittenti ti hanno scritto 412 email negli ultimi 90 giorni. Non ne apri 11.» */
  summary: { senders: number; emails90: number; neverOpened: number };
};

type SubscriptionRow = typeof mailSubscription.$inferSelect;

const idOf = (v: { accountId: string; key: string }) => `${v.accountId} ${v.key}`;

/** The spam refusal of each list, judged on its latest message. */
function refusals(db: Db, stats: SubscriptionStat[]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (let i = 0; i < stats.length; i += 500) {
    const rows = db
      .select({
        id: mailMessage.id,
        category: mailMessage.category,
        auth: mailMessage.auth,
        triage: mailMessage.triage,
        triageSource: mailMessage.triageSource,
        folder: mailFolder.specialUse,
      })
      .from(mailMessage)
      .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
      .where(
        inArray(
          mailMessage.id,
          stats.slice(i, i + 500).map((s) => s.lastMessageId),
        ),
      )
      .all();
    for (const row of rows) out.set(row.id, spamRefusal(row, row.folder));
  }
  return out;
}

/** Notes that an unsubscribed list is still writing. */
function noteSeenAfter(db: Db, row: SubscriptionRow, lastReceivedAt: number): SubscriptionRow {
  if (row.status !== "disiscritta" && row.status !== "in_corso") return row;
  if (!row.actedAt || lastReceivedAt <= row.actedAt.getTime() + GRACE_MS) return row;
  if (row.seenAfterAt && row.seenAfterAt.getTime() >= lastReceivedAt) return row;
  const seenAfterAt = new Date(lastReceivedAt);
  db.update(mailSubscription).set({ seenAfterAt }).where(eq(mailSubscription.id, row.id)).run();
  return { ...row, seenAfterAt };
}

function view(stat: SubscriptionStat | null, row: SubscriptionRow | null, refusal: string | null): SubscriptionView {
  const methods = stat && Object.keys(stat.methods).length ? stat.methods : (row?.methods ?? {});
  const status = row?.status ?? "attiva";
  return {
    accountId: (stat ?? row)!.accountId,
    key: (stat ?? row)!.key,
    listId: stat ? stat.listId : row!.listId,
    name: stat ? stat.name : row!.fromName || row!.fromAddress,
    address: stat ? stat.address : row!.fromAddress,
    count30: stat?.count30 ?? 0,
    count90: stat?.count90 ?? 0,
    readRate: stat?.readRate ?? 0,
    lastReceivedAt: stat ? new Date(stat.lastReceivedAt) : null,
    category: stat?.category ?? null,
    methods,
    method: bestUnsubscribeMethod(methods),
    mailto: methods.mailto ? mailtoMessage(methods.mailto) : null,
    refusal,
    status,
    actedAt: row?.actedAt ?? null,
    actedById: row?.actedById ?? null,
    actedMethod: row?.method ?? null,
    error: row?.error ?? null,
    seenAfterAt: row?.seenAfterAt ?? null,
    suggested: status === "attiva" && !!stat && stat.count90 >= SUGGEST_MIN && stat.readRate === 0,
  };
}

/**
 * Suggested senders first, then by volume; senders already dealt with stay listed even when they
 * stopped writing. The summary follows the mailbox filter only.
 */
export function listSubscriptions(
  db: Db,
  user: MailUser,
  filters: SubscriptionFilters = {},
  opts: { now?: Date } = {},
): SubscriptionList {
  const accounts = accessibleAccountIds(db, user).filter((id) => !filters.accountId || id === filters.accountId);
  if (accounts.length === 0) return { items: [], summary: { senders: 0, emails90: 0, neverOpened: 0 } };
  const stats = subscriptionStats(db, user, { accountId: filters.accountId, now: opts.now });
  const rows = new Map(
    db
      .select()
      .from(mailSubscription)
      .where(inArray(mailSubscription.accountId, accounts))
      .all()
      .map((r) => [idOf(r), r]),
  );
  const refused = refusals(db, stats);

  const all = stats.map((stat) => {
    const row = rows.get(idOf(stat));
    rows.delete(idOf(stat));
    return view(stat, row ? noteSeenAfter(db, row, stat.lastReceivedAt) : null, refused.get(stat.lastMessageId) ?? null);
  });
  for (const row of rows.values()) if (row.status !== "attiva") all.push(view(null, row, null));

  return {
    items: all
      .filter((v) => (!filters.status || v.status === filters.status) && (!filters.suggestedOnly || v.suggested))
      // stable: within each group the order by volume stays
      .sort((a, b) => Number(b.suggested) - Number(a.suggested)),
    summary: {
      senders: stats.length,
      emails90: stats.reduce((n, s) => n + s.count90, 0),
      neverOpened: all.filter((v) => v.suggested).length,
    },
  };
}
