/**
 * The background work of the Posta module, started once per process from src/instrumentation.ts:
 * synchronization (periodic rounds and IDLE), snoozed messages coming back, the AI queue
 * (src/server/ai), scheduled sends (./drafts-worker) and old AI logs. `MAIL_SYNC=off` starts none.
 */
import { and, eq, inArray, isNotNull, lt, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { aiRun, mailAccount, mailMessage, user as userTable } from "@/db/schema";
import type { SyncState } from "@/domain/mail/types";
import { startTriageWorker } from "@/server/ai/triage-worker";
import mailPush from "@/i18n/messages/mailsrv-push";
import { isLocale } from "@/i18n/locales";
import { tFor } from "@/i18n/translate";
import { pushToUser } from "@/server/notify";
import { mailNotifyUserIds } from "./access";
import { startDraftsWorker } from "./drafts-worker";
import { publishMailEvent } from "./events";
import { createIdleManager } from "./idle";
import { closeImapPool, mailDeps, type MailDeps } from "./imap/pool";
import { ImapError } from "./imap/types";
import { syncAccount } from "./sync";

export const SYNC_INTERVAL_MS = 2 * 60_000;
const IDLE_REFRESH_MS = 10_000;
const SNOOZE_INTERVAL_MS = 60_000;
const DAY_MS = 86_400_000;
const AI_RUN_RETENTION_DAYS = 180;
const MAX_PARALLEL = 4;
const WARMUP_MS = 5_000;
const MAX_WAKE_PUSHES = 5;
const AUTH_RETRY_MS = 30 * 60_000;

/**
 * A refused password is retried only every half hour: mail servers ban addresses that keep failing
 * (changing the password in the settings clears the error, so it is tried at once).
 */
function retryDue(state: SyncState, now: number): boolean {
  if (state.status !== "errore" || state.error !== new ImapError("auth").message || (state.failures ?? 0) < 2) return true;
  return now - (state.errorAt ?? 0) >= AUTH_RETRY_MS;
}

/** One round over every enabled mailbox, a few at a time. */
export async function syncAllAccounts(db: Db, deps: Partial<MailDeps> = {}): Promise<number> {
  const now = mailDeps(deps).now().getTime();
  const accounts = db
    .select({ id: mailAccount.id, state: mailAccount.syncState })
    .from(mailAccount)
    .where(eq(mailAccount.enabled, true))
    .all()
    .filter((a) => retryDue(a.state, now));
  const pending = accounts.values();
  async function next() {
    for (const { id } of pending) {
      try {
        await syncAccount(db, id, deps);
      } catch (e) {
        console.error("[mail:sync]", e instanceof Error ? e.message : "errore");
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, accounts.length) }, next));
  return accounts.length;
}

/** Snoozed messages whose time has come go back to the top of the inbox, with a push. */
export async function wakeSnoozed(db: Db, deps: Partial<MailDeps> = {}): Promise<number> {
  const d = mailDeps(deps);
  const now = d.now();
  const due = db
    .update(mailMessage)
    .set({ snoozedUntil: null, wokeAt: now })
    .where(and(isNotNull(mailMessage.snoozedUntil), lte(mailMessage.snoozedUntil, now)))
    .returning({
      id: mailMessage.id,
      accountId: mailMessage.accountId,
      threadId: mailMessage.threadId,
      subject: mailMessage.subject,
      fromName: mailMessage.fromName,
      fromAddress: mailMessage.fromAddress,
    })
    .all();
  if (!due.length) return 0;

  for (const accountId of new Set(due.map((m) => m.accountId))) {
    publishMailEvent({ type: "message:update", accountId, ids: due.filter((m) => m.accountId === accountId).map((m) => m.id) });
  }
  const threads = [...new Map(due.map((m) => [`${m.accountId}:${m.threadId}`, m])).values()].slice(0, MAX_WAKE_PUSHES);
  for (const m of threads) {
    const account = db.select({ level: mailAccount.notifyLevel }).from(mailAccount).where(eq(mailAccount.id, m.accountId)).get();
    const ids = account && account.level !== "nessuna" ? mailNotifyUserIds(db, m.accountId) : [];
    if (!ids.length) continue;
    const users = db
      .select({ id: userTable.id, locale: userTable.locale })
      .from(userTable)
      .where(and(inArray(userTable.id, ids), eq(userTable.notifyPush, true)))
      .all();
    await Promise.all(
      users.map((u) => {
        const t = tFor(mailPush, isLocale(u.locale) ? u.locale : "it");
        return pushToUser(
          db,
          u.id,
          {
            title: t("snoozed.title"),
            body: `${m.fromName || m.fromAddress}: ${m.subject || t("noSubject")}`,
            url: `/posta?m=${m.id}`,
            tag: `mail:${m.threadId}`,
          },
          d.sendPush,
        );
      }),
    );
  }
  return due.length;
}

/** The AI log keeps costs and outcomes for six months. */
export function purgeOldAiRuns(db: Db, now: Date = new Date()): number {
  const res = db
    .delete(aiRun)
    .where(lt(aiRun.createdAt, new Date(now.getTime() - AI_RUN_RETENTION_DAYS * DAY_MS)))
    .run();
  return Number(res.changes);
}

const g = globalThis as { __crmMailWorker?: () => void };

/** Starts the mail workers once per process; returns the function that stops them. */
export function startMailWorker(getDb: () => Db, env: Record<string, string | undefined> = process.env): () => void {
  if (env.MAIL_SYNC === "off") return () => {};
  if (g.__crmMailWorker) return g.__crmMailWorker;

  const step = (name: string, run: () => unknown) => {
    let running = false;
    return async () => {
      if (running) return;
      running = true;
      try {
        await run();
      } catch (e) {
        console.error(`[mail:${name}]`, e instanceof Error ? e.message : "errore");
      } finally {
        running = false;
      }
    };
  };

  let idle: ReturnType<typeof createIdleManager> | null = null;
  const listeners = step("idle", () => (idle ??= createIdleManager(getDb())).refresh());
  const sync = step("sync", () => syncAllAccounts(getDb()));
  const snooze = step("rimandate", () => wakeSnoozed(getDb()));
  const purge = step("pulizia", () => purgeOldAiRuns(getDb()));

  const timers: ReturnType<typeof setInterval>[] = [];
  const every = (ms: number, run: () => Promise<void>) => {
    const t = setInterval(run, ms);
    t.unref();
    timers.push(t);
  };
  const warmup = setTimeout(() => {
    every(IDLE_REFRESH_MS, listeners);
    every(SYNC_INTERVAL_MS, sync);
    every(SNOOZE_INTERVAL_MS, snooze);
    every(DAY_MS, purge);
    void listeners();
    void sync();
    void snooze();
    void purge();
  }, WARMUP_MS);
  warmup.unref();

  const stopTriage = startTriageWorker(getDb, () => ({ now: () => new Date() }), env);
  const stopSends = startDraftsWorker(getDb);

  const stop = () => {
    clearTimeout(warmup);
    for (const t of timers) clearInterval(t);
    stopTriage();
    stopSends();
    void idle?.stop();
    void closeImapPool();
    delete g.__crmMailWorker;
  };
  g.__crmMailWorker = stop;
  return stop;
}
