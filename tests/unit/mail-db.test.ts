import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { openDb, type Db } from "@/db/client";
import { aiRun, mailAccount, mailDraft, mailFeedback, mailFolder, mailMessage } from "@/db/schema";
import { ftsMatchExpression, parseSearchQuery } from "@/domain/mail/search-query";
import { createTestDb } from "../helpers/db";

const dir = mkdtempSync(path.join(os.tmpdir(), "crm-mail-db-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const now = new Date("2026-12-02T09:00:00Z");

function seed(db: Db) {
  db.insert(mailAccount)
    .values({
      id: "a1", name: "Info", email: "info@example.com", color: "indaco", monogram: "In",
      imapHost: "imap.example.com", imapPort: 993, imapSecurity: "tls",
      smtpHost: "smtp.example.com", smtpPort: 465, smtpSecurity: "tls",
      username: "info@example.com", passwordEnc: "x", createdAt: now, updatedAt: now,
    })
    .run();
  db.insert(mailFolder).values({ id: "f1", accountId: "a1", path: "INBOX", name: "Arrivo", specialUse: "inbox" }).run();
}

const message = (id: string, uid: number, extra: Partial<typeof mailMessage.$inferInsert> = {}) => ({
  id, accountId: "a1", folderId: "f1", uid, uidValidity: 1, threadId: id, date: now, receivedAt: now, createdAt: now,
  ...extra,
});

const search = (db: Db, input: string) => {
  const match = ftsMatchExpression(parseSearchQuery(input))!;
  return db
    .all<{ id: string }>(
      sql`select m.id from mail_message_fts f join mail_message m on m.rowid = f.rowid where mail_message_fts match ${match} order by m.id`,
    )
    .map((r) => r.id);
};

const ftsRows = (db: Db) => Number(db.get<{ n: number }>(sql`select count(*) as n from mail_message_fts`)?.n);

describe("posta migration", () => {
  it("applies and gives a new row the defaults the agents rely on", () => {
    const db = createTestDb();
    seed(db);
    db.insert(mailMessage).values(message("m1", 1)).run();
    const row = db.select().from(mailMessage).get()!;
    expect(row).toMatchObject({ triageStatus: "saltato", bodyState: "nessuno", priority: null, seen: false });
    expect(row.references).toEqual([]);
    expect(row.attachments).toEqual([]);
    expect(db.select().from(mailAccount).get()!.syncState).toEqual({ status: "mai" });
  });

  it("indexes subject, people and body; accents do not matter; update and delete keep it aligned", () => {
    const db = createTestDb();
    seed(db);
    db.insert(mailMessage)
      .values(
        message("m1", 1, {
          subject: "Perché la città è bella",
          fromName: "Mario Rossi",
          fromAddress: "mario@example.org",
          to: [{ name: "Anna Bianchi", address: "anna@example.com" }],
          cc: [{ name: "", address: "copia@example.net" }],
        }),
      )
      .run();
    for (const q of ["perche", "citta", "rossi", "da:mario@example.org", "bianchi", "copia@example.net", "oggetto:citt"]) {
      expect(search(db, q), q).toEqual(["m1"]);
    }
    expect(search(db, "preventivo")).toEqual([]);

    db.update(mailMessage).set({ bodyText: "Vorrei un preventivo" }).where(eq(mailMessage.id, "m1")).run();
    expect(search(db, "preventivo")).toEqual(["m1"]);
    expect(search(db, "perche")).toEqual(["m1"]);
    db.update(mailMessage).set({ subject: "Altro" }).where(eq(mailMessage.id, "m1")).run();
    expect(search(db, "perche")).toEqual([]);
    // an unrelated update leaves the index alone
    db.update(mailMessage).set({ seen: true }).where(eq(mailMessage.id, "m1")).run();
    expect(search(db, "preventivo altro")).toEqual(["m1"]);
    expect(ftsRows(db)).toBe(1);

    db.delete(mailMessage).where(eq(mailMessage.id, "m1")).run();
    expect(search(db, "preventivo")).toEqual([]);
    expect(ftsRows(db)).toBe(0);
  });

  it("hostile search input never breaks the MATCH expression", () => {
    const db = createTestDb();
    seed(db);
    db.insert(mailMessage).values(message("m1", 1, { subject: "ciao" })).run();
    for (const q of ['"', 'a"b', "NEAR(", "*", "-", "AND OR NOT", "col:val", "oggetto:^", "ciao (", "(((", "a:\"\""]) {
      const match = ftsMatchExpression(parseSearchQuery(q));
      if (match === null) continue;
      expect(() => search(db, q), q).not.toThrow();
    }
  });

  it("deleting a mailbox cascades, empties the index and keeps the spending history", () => {
    const db = createTestDb();
    seed(db);
    db.insert(mailMessage).values([message("m1", 1, { subject: "uno" }), message("m2", 2, { subject: "due" })]).run();
    db.insert(mailDraft).values({ id: "d1", accountId: "a1", kind: "risposta", replyToMessageId: "m1", createdAt: now, updatedAt: now }).run();
    db.insert(mailFeedback)
      .values({
        id: "fb1", accountId: "a1", messageId: "m2", fromAddress: "x@example.com", userId: "u1", createdAt: now,
        before: { category: null, priority: null, isSpam: false }, after: { category: "spam", priority: 0, isSpam: true },
      })
      .run();
    db.insert(aiRun).values({ id: "r1", kind: "bozza", accountId: "a1", model: "v/m", status: "ok", costUsd: 0.5, createdAt: now }).run();

    db.delete(mailMessage).where(eq(mailMessage.id, "m1")).run();
    expect(db.select().from(mailDraft).get()!.replyToMessageId).toBeNull();

    db.delete(mailAccount).where(eq(mailAccount.id, "a1")).run();
    for (const table of [mailFolder, mailMessage, mailDraft, mailFeedback]) expect(db.select().from(table).all()).toEqual([]);
    expect(ftsRows(db)).toBe(0);
    expect(db.select().from(aiRun).all()).toHaveLength(1);
  });

  it("the same UID twice in a folder is refused", () => {
    const db = createTestDb();
    seed(db);
    db.insert(mailMessage).values(message("m1", 7)).run();
    expect(() => db.insert(mailMessage).values(message("m2", 7)).run()).toThrow();
    db.insert(mailMessage).values(message("m3", 7)).onConflictDoNothing().run();
    expect(db.select().from(mailMessage).all()).toHaveLength(1);
  });

  it("the nightly backup (VACUUM INTO) keeps the row ids the index points to", () => {
    const db = createTestDb();
    seed(db);
    for (let i = 1; i <= 5; i++) db.insert(mailMessage).values(message(`m${i}`, i, { subject: `parola${i}` })).run();
    db.delete(mailMessage).where(eq(mailMessage.id, "m2")).run();
    db.delete(mailMessage).where(eq(mailMessage.id, "m4")).run();
    const copy = path.join(dir, "copy.sqlite");
    db.run(sql`VACUUM INTO ${copy}`);
    expect(search(openDb(copy), "parola5")).toEqual(["m5"]);
    expect(search(openDb(copy), "parola3")).toEqual(["m3"]);
  });
});
