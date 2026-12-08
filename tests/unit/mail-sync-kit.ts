/** Shared by the sync, query and route tests: a database, mailboxes and fake IMAP servers. */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccountAccess, mailFolder, mailMessage, pushSubscription, user } from "@/db/schema";
import type { AccountCreateInput } from "@/domain/mail/validation";
import { createAccount, getAccountCredentials } from "@/server/mail/accounts";
import { clearBodyCaches } from "@/server/mail/body";
import { FakeImapServer, type FakeFixture } from "@/server/mail/imap/fake";
import { closeImapPool, type MailDeps } from "@/server/mail/imap/pool";
import { resetSyncMemory, syncAccount } from "@/server/mail/sync";
import type { PushMessage } from "@/server/push";
import { createTestDb } from "../helpers/db";

export const secretsKey = Buffer.alloc(32, 3).toString("base64");
export const admin = { id: "u-admin", role: "admin" as const };
export const operator = { id: "u-op", role: "user" as const };
export const NOW = new Date("2026-12-08T10:00:00Z");

export type World = {
  db: Db;
  clock: { now: Date };
  deps: MailDeps;
  pushes: PushMessage[];
  servers: Map<string, FakeImapServer>;
  addAccount: (email: string, fixture?: FakeFixture, extra?: Partial<AccountCreateInput>) => { id: string; server: FakeImapServer };
};

export async function world(): Promise<World> {
  await closeImapPool();
  resetSyncMemory();
  clearBodyCaches();
  const db = createTestDb();
  db.insert(user)
    .values([
      { id: admin.id, name: "Anna", email: "anna@example.com", role: "admin" },
      { id: operator.id, name: "Bruno", email: "bruno@example.com", role: "user" },
    ])
    .run();
  const clock = { now: NOW };
  const pushes: PushMessage[] = [];
  const servers = new Map<string, FakeImapServer>();
  db.insert(pushSubscription)
    .values({ id: "p1", userId: admin.id, endpoint: "https://push.example.com/1", p256dh: "k", auth: "a", createdAt: NOW })
    .run();
  const deps: MailDeps = {
    now: () => clock.now,
    openImap: async (account) => servers.get(account.username)!.open(),
    sendPush: async (_sub, message) => {
      pushes.push(message);
      return "ok";
    },
    secretsKey,
  };
  const addAccount: World["addAccount"] = (email, fixture, extra = {}) => {
    const server = new FakeImapServer(fixture, () => clock.now);
    servers.set(email, server);
    const { id } = createAccount(
      db,
      admin,
      {
        name: email.split("@")[0],
        email,
        color: "indaco",
        imapHost: "imap.example.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.example.com",
        smtpPort: 465,
        smtpSecurity: "tls",
        username: email,
        password: "segreta",
        ...extra,
      } as AccountCreateInput,
      { secretsKey },
    );
    getAccountCredentials(db, id, { secretsKey });
    return { id, server };
  };
  return { db, clock, deps, pushes, servers, addAccount };
}

export function grant(db: Db, accountId: string, userId: string = operator.id): void {
  db.insert(mailAccountAccess).values({ accountId, userId }).run();
}

export const sync = (w: World, accountId: string) => syncAccount(w.db, accountId, w.deps);

/** Messages of a mailbox with the special use of their folder, by subject. */
export function stored(db: Db, accountId: string) {
  return db
    .select({ m: mailMessage, folder: mailFolder.specialUse })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .where(eq(mailMessage.accountId, accountId))
    .all()
    .map((r) => ({ ...r.m, folder: r.folder }));
}

export function bySubject(db: Db, accountId: string, subject: string) {
  const found = stored(db, accountId).find((m) => m.subject === subject);
  if (!found) throw new Error(`manca «${subject}»`);
  return found;
}
