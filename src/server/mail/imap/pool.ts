/**
 * The «operations» connection of each mailbox (docs/posta/DESIGN.md «Connessioni»): opened on
 * demand, one command sequence at a time, closed after 2 idle minutes. Also the injectable
 * dependencies of the server mail code.
 */
import type { Db } from "@/db/client";
import { getAccountCredentials, type AccountCredentials } from "@/server/mail/accounts";
import { sendPush, type SendPush } from "@/server/push";
import { openImap } from "./index";
import type { ImapPort } from "./types";

export type MailDeps = {
  now: () => Date;
  openImap: (account: AccountCredentials) => Promise<ImapPort>;
  sendPush: SendPush;
  /** Tests only; the environment's `SECRETS_KEY` otherwise. */
  secretsKey?: string;
};

export function mailDeps(overrides: Partial<MailDeps> = {}): MailDeps {
  return { now: () => new Date(), openImap, sendPush, ...overrides };
}

const IDLE_CLOSE_MS = 2 * 60_000;
/** A connection idle for longer than this is checked before use. */
const PROBE_AFTER_MS = 30_000;

type Slot = {
  tail: Promise<unknown>;
  port: ImapPort | null;
  key: string;
  usedAt: number;
  timer: NodeJS.Timeout | null;
};

const g = globalThis as { __crmImapPool?: Map<string, Slot> };
const pool = () => (g.__crmImapPool ??= new Map<string, Slot>());

async function drop(slot: Slot): Promise<void> {
  const port = slot.port;
  slot.port = null;
  if (slot.timer) clearTimeout(slot.timer);
  slot.timer = null;
  await port?.close().catch(() => {});
}

function connectionKey(a: AccountCredentials): string {
  return JSON.stringify([a.imapHost, a.imapPort, a.imapSecurity, a.username, a.password]);
}

/**
 * Runs `fn` with the mailbox's connection, after the previous caller is done. Any error closes the
 * connection. Do not call `withImap` again for the same mailbox inside `fn` (it would wait forever),
 * and do not let a download stream escape: use `openAccountImap` for streaming.
 */
export async function withImap<T>(
  db: Db,
  accountId: string,
  fn: (port: ImapPort) => Promise<T>,
  deps: Partial<MailDeps> = {},
): Promise<T> {
  const d = mailDeps(deps);
  let slot = pool().get(accountId);
  if (!slot) pool().set(accountId, (slot = { tail: Promise.resolve(), port: null, key: "", usedAt: 0, timer: null }));
  const s = slot;

  const run = async (): Promise<T> => {
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    const credentials = getAccountCredentials(db, accountId, { secretsKey: d.secretsKey });
    const key = connectionKey(credentials);
    if (s.port && s.key !== key) await drop(s);
    if (s.port && Date.now() - s.usedAt > PROBE_AFTER_MS) await s.port.status("INBOX").catch(() => drop(s));
    if (!s.port) {
      s.port = await d.openImap(credentials);
      s.key = key;
    }
    try {
      const result = await fn(s.port);
      s.usedAt = Date.now();
      s.timer = setTimeout(() => void drop(s), IDLE_CLOSE_MS);
      s.timer.unref?.();
      return result;
    } catch (e) {
      await drop(s);
      throw e;
    }
  };

  const result = s.tail.then(run, run);
  s.tail = result.catch(() => {});
  return result;
}

/** A connection of its own (streams, IDLE). The caller closes it. No access check. */
export async function openAccountImap(db: Db, accountId: string, deps: Partial<MailDeps> = {}): Promise<ImapPort> {
  const d = mailDeps(deps);
  return d.openImap(getAccountCredentials(db, accountId, { secretsKey: d.secretsKey }));
}

/** Closes every pooled connection (shutdown, tests). */
export async function closeImapPool(): Promise<void> {
  const slots = [...pool().values()];
  pool().clear();
  await Promise.all(slots.map((s) => s.tail.then(() => drop(s))));
}
