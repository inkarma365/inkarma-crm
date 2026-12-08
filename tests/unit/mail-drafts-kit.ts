/** Shared setup of the drafts, sending, unsubscribe and rules tests: two mailboxes, three users. */
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll } from "vitest";
import type { Db } from "@/db/client";
import { mailDraft, mailFolder, mailMessage, user } from "@/db/schema";
import type { SpecialUse } from "@/domain/mail/types";
import type { MailUser } from "@/server/mail/access";
import { createAccount, setAccountAccess } from "@/server/mail/accounts";
import { closeImapPool } from "@/server/mail/imap/pool";
import type { ImapPort } from "@/server/mail/imap/types";
import type { OutgoingMail, SmtpPort } from "@/server/mail/send/smtp";
import { createTestDb } from "../helpers/db";

export const secretsKey = Buffer.alloc(32, 7).toString("base64");
export const admin: MailUser = { id: "admin", role: "admin" };
/** Operator with access to the first mailbox only. */
export const operator: MailUser = { id: "op", role: "user" };
export const outsider: MailUser = { id: "other", role: "user" };
/** The identity the assistant uses for its own actions: not a person. */
export const assistant: MailUser = { id: "system", role: "admin" };

export const NOW = new Date("2026-12-02T09:00:00Z");
export const later = (ms: number) => new Date(NOW.getTime() + ms);
export const DAY = 86_400_000;

/** A temporary DATA_DIR for the uploads and the outbox of one test file. */
export function tempDataDir(): () => string {
  let dir = "";
  let previous: string | undefined;
  beforeAll(() => {
    previous = process.env.DATA_DIR;
    dir = mkdtempSync(path.join(tmpdir(), "crm-mail-"));
    process.env.DATA_DIR = dir;
  });
  afterAll(async () => {
    await closeImapPool();
    if (previous === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  return () => dir;
}

export function setup() {
  const db = createTestDb();
  for (const [id, role] of [["admin", "admin"], ["op", "user"], ["other", "user"]] as const) {
    db.insert(user).values({ id, name: id, email: `${id}@example.com`, role }).run();
  }
  const account = (name: string, email: string) =>
    createAccount(
      db,
      admin,
      {
        name,
        email,
        displayName: `inKarma ${name}`,
        signature: "Il team inKarma",
        color: "mare",
        imapHost: "imap.example.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.example.com",
        smtpPort: 587,
        smtpSecurity: "starttls",
        username: email,
        password: "segreta-per-i-test",
      },
      { secretsKey },
    ).id;
  const info = account("Info", "info@example.com");
  const support = account("Supporto", "support@example.com");
  setAccountAccess(db, admin, info, ["op"]);
  const folders: Record<string, string> = {};
  for (const accountId of [info, support]) {
    for (const [use, name] of [["inbox", "INBOX"], ["sent", "Sent"], ["trash", "Trash"], ["archive", "Archive"], ["junk", "Junk"]] as const) {
      const id = randomUUID();
      db.insert(mailFolder).values({ id, accountId, path: name, name, specialUse: use, uidValidity: 1 }).run();
      folders[`${accountId}:${use}`] = id;
    }
  }
  let uid = 0;
  const message = (
    extra: Partial<typeof mailMessage.$inferInsert> & { accountId?: string; folder?: SpecialUse } = {},
  ): string => {
    const { folder = "inbox", accountId = info, ...values } = extra;
    const id = randomUUID();
    uid++;
    db.insert(mailMessage)
      .values({
        id,
        accountId,
        folderId: folders[`${accountId}:${folder}`],
        uid,
        uidValidity: 1,
        threadId: `thread-${uid}`,
        messageId: `<m${uid}@cliente.example>`,
        subject: "Preventivo sito",
        fromName: "Mario Rossi",
        fromAddress: "mario@cliente.example",
        to: [{ name: "", address: "info@example.com" }],
        date: later(-DAY),
        receivedAt: later(-DAY),
        bodyText: "Buongiorno, vorrei un preventivo.",
        bodyState: "testo",
        createdAt: later(-DAY),
        ...values,
      })
      .run();
    return id;
  };
  return { db, info, support, folders, message };
}

export const draftRow = (db: Db, id: string) => db.select().from(mailDraft).where(eq(mailDraft.id, id)).get()!;

export function fakeSmtp(failure?: () => Error) {
  const sent: OutgoingMail[] = [];
  const port: SmtpPort = {
    async send(_account, mail) {
      if (failure) throw failure();
      sent.push(mail);
      return { messageId: mail.messageId, accepted: mail.envelope.to, rejected: [] };
    },
  };
  return { port, sent };
}

/** Only what the sending code uses; every call is recorded. */
export function stubImap(options: { appendFails?: boolean; part?: Buffer } = {}) {
  const calls: unknown[][] = [];
  const port = {
    async listFolders() {
      return [];
    },
    async status() {
      return { uidValidity: 1, uidNext: 1, highestModseq: null, total: 0, unread: 0 };
    },
    async downloadPart(folder: string, uid: number, partId: string) {
      calls.push(["downloadPart", folder, uid, partId]);
      const data = options.part ?? Buffer.from("contenuto");
      return { stream: Readable.from([data]), mime: "application/pdf", size: data.length, filename: "a.pdf" };
    },
    async append(folder: string, raw: Buffer, flags: string[]) {
      if (options.appendFails) throw new Error("NO quota");
      calls.push(["append", folder, raw.toString("utf8"), flags]);
      return { uid: 99 };
    },
    async addFlags(folder: string, uids: number[], flags: string[]) {
      calls.push(["addFlags", folder, uids, flags]);
    },
    async close() {},
  } as unknown as ImapPort;
  return { calls, openImap: async () => port };
}
