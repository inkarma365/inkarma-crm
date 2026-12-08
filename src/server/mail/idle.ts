/**
 * One IMAP IDLE connection per enabled mailbox, on INBOX: new mail starts a sync within seconds.
 * A dropped connection is reopened with a growing pause (1 s → 5 min); the periodic round of the
 * worker is the safety net when IDLE is not available.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount } from "@/db/schema";
import { openAccountImap, type MailDeps } from "./imap/pool";
import { ImapError, type ImapPort } from "./imap/types";
import { syncAccount } from "./sync";

const BACKOFF_MIN_MS = 1_000;
const BACKOFF_MAX_MS = 5 * 60_000;
/** A connection that lasted this long was healthy: the next retry starts from the minimum. */
const HEALTHY_AFTER_MS = 60_000;

type Listener = { controller: AbortController; done: Promise<void>; key: string };

export type IdleManager = {
  /** Starts listeners for new mailboxes, stops those of disabled, removed or reconfigured ones. */
  refresh(): void;
  stop(): Promise<void>;
};

/** Resolves after `ms`, or at once when aborted. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    timer.unref?.();
    signal.addEventListener("abort", done, { once: true });
  });
}

async function listen(db: Db, accountId: string, signal: AbortSignal, deps: Partial<MailDeps>): Promise<void> {
  let backoff = BACKOFF_MIN_MS;
  const sync = (onlyInbox = true) => void syncAccount(db, accountId, deps, { onlyInbox }).catch(() => {});
  const inbox = () => sync();
  // a failing mailbox is left to the periodic round: repeated logins get the CRM banned by the server
  const failing = () =>
    db.select({ s: mailAccount.syncState }).from(mailAccount).where(eq(mailAccount.id, accountId)).get()?.s.status === "errore";
  while (!signal.aborted) {
    if (failing()) {
      await pause(BACKOFF_MAX_MS / 5, signal);
      continue;
    }
    let port: ImapPort | null = null;
    const startedAt = Date.now();
    try {
      port = await openAccountImap(db, accountId, deps);
      // what arrived while nobody was listening (every folder: a new mailbox starts here)
      sync(false);
      await port.idle("INBOX", { onExists: inbox, onExpunge: inbox, onFlags: inbox }, signal);
    } catch (e) {
      // the periodic round records and reports errors; here we only retry (slowly on a refused password)
      if (e instanceof ImapError && e.kind === "auth") backoff = BACKOFF_MAX_MS;
    } finally {
      await port?.close().catch(() => {});
    }
    if (Date.now() - startedAt > HEALTHY_AFTER_MS) backoff = BACKOFF_MIN_MS;
    // ±20 %: after a shared outage the mailboxes do not all log in again at the same instant
    await pause(backoff * (0.8 + Math.random() * 0.4), signal);
    backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
  }
}

export function createIdleManager(db: Db, deps: Partial<MailDeps> = {}): IdleManager {
  const listeners = new Map<string, Listener>();
  const stopOne = (id: string) => {
    const l = listeners.get(id);
    listeners.delete(id);
    l?.controller.abort();
    return l?.done;
  };
  return {
    refresh() {
      const wanted = new Map(
        db
          .select()
          .from(mailAccount)
          .where(eq(mailAccount.enabled, true))
          .all()
          // changed connection settings restart the listener
          .map((a) => [a.id, JSON.stringify([a.imapHost, a.imapPort, a.imapSecurity, a.username, a.passwordEnc])]),
      );
      for (const [id, l] of listeners) if (wanted.get(id) !== l.key) void stopOne(id);
      for (const [id, key] of wanted) {
        if (listeners.has(id)) continue;
        const controller = new AbortController();
        listeners.set(id, { controller, key, done: listen(db, id, controller.signal, deps) });
      }
    },
    async stop() {
      await Promise.all([...listeners.keys()].map(stopOne));
    },
  };
}
