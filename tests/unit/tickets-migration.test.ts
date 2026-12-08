import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { ticket, ticketBlock, ticketCanned, ticketEvent, ticketMailLink, ticketMessage, ticketPowUsed, ticketRate } from "@/db/schema";
import { createTestDb } from "../helpers/db";

const now = new Date("2026-12-02T09:00:00Z");

function t(id: string, n: number, extra: Partial<typeof ticket.$inferInsert> = {}): typeof ticket.$inferInsert {
  return { id, number: n, publicToken: `tok-${id}`, channel: "web", subject: "s", requesterName: "n", requesterEmail: "a@example.com", createdAt: now, updatedAt: now, ...extra };
}
function m(id: string, ticketId: string, body: string, extra: Partial<typeof ticketMessage.$inferInsert> = {}): typeof ticketMessage.$inferInsert {
  return { id, ticketId, kind: "cliente", source: "web", body, createdAt: now, ...extra };
}
const search = (db: Db, q: string) =>
  db.all<{ id: string }>(sql`select m.id from ticket_message_fts f join ticket_message m on m.rowid = f.rowid where ticket_message_fts match ${q} order by m.id`).map((r) => r.id);
const ftsRows = (db: Db) => Number(db.get<{ n: number }>(sql`select count(*) as n from ticket_message_fts`)?.n);

describe("assistenza migration", () => {
  it("applies and gives new rows their defaults", () => {
    const db = createTestDb();
    db.insert(ticket).values(t("t1", 1000)).run();
    const row = db.select().from(ticket).get()!;
    expect(row).toMatchObject({
      status: "nuovo", category: "altro", priority: 1, categoryLocked: false, priorityLocked: false, blocking: false,
      aiStatus: "saltato", aiAttempts: 0, noticeAttempts: 0, ackSentAt: null, resolvedNoticeAt: null, mergedIntoId: null,
    });
    expect(row.tags).toEqual([]);
    db.insert(ticketMessage).values(m("m1", "t1", "ciao")).run();
    expect(db.select().from(ticketMessage).get()).toMatchObject({ attachments: [], foreignSender: false, authorName: "", mailMessageId: null });
    db.insert(ticketEvent).values({ id: "e1", ticketId: "t1", type: "creato", actor: "cliente", createdAt: now }).run();
    expect(db.select().from(ticketEvent).get()?.data).toEqual({});
    db.insert(ticketMailLink).values({ mailMessageId: "x", outcome: "in_corso", processedAt: now }).run();
    db.insert(ticketCanned).values({ id: "c1", title: "t", body: "b", createdAt: now, updatedAt: now }).run();
    db.insert(ticketRate).values({ bucket: "b", at: now }).run();
    db.insert(ticketPowUsed).values({ id: "p", expiresAt: now }).run();
  });

  it("enforces the unique keys", () => {
    const db = createTestDb();
    db.insert(ticket).values(t("t1", 1000)).run();
    expect(() => db.insert(ticket).values(t("t2", 1000, { publicToken: "other" })).run()).toThrow();
    expect(() => db.insert(ticket).values(t("t3", 1002, { publicToken: "tok-t1" })).run()).toThrow();
    db.insert(ticketBlock).values({ id: "b1", kind: "email", value: "x@example.com", createdAt: now }).run();
    expect(() => db.insert(ticketBlock).values({ id: "b2", kind: "email", value: "x@example.com", createdAt: now }).run()).toThrow();
    db.insert(ticketBlock).values({ id: "b3", kind: "dominio", value: "x@example.com", createdAt: now }).run();
    // many NULL mailMessageId / mailDraftId are fine
    db.insert(ticketMessage).values([m("m1", "t1", "a"), m("m2", "t1", "b")]).run();
  });

  it("indexes the messages of tickets, accents ignored, and keeps the index in step", () => {
    const db = createTestDb();
    db.insert(ticket).values(t("t1", 1000)).run();
    db.insert(ticketMessage).values([m("m1", "t1", "Il sito è fermo da ieri"), m("m2", "t1", "Perché la fattura non arriva?", { kind: "nota" })]).run();
    expect(search(db, '"fermo"')).toEqual(["m1"]);
    expect(search(db, '"perche"')).toEqual(["m2"]);
    expect(search(db, '"perché"')).toEqual(["m2"]);
    expect(search(db, '"zzz"')).toEqual([]);
    expect(search(db, '"sito" OR "fattura"')).toEqual(["m1", "m2"]);
    expect(ftsRows(db)).toBe(2);

    db.update(ticketMessage).set({ body: "Risolto: era il certificato" }).where(eq(ticketMessage.id, "m1")).run();
    expect(search(db, '"fermo"')).toEqual([]);
    expect(search(db, '"certificato"')).toEqual(["m1"]);
    expect(ftsRows(db)).toBe(2);

    // an unrelated update leaves the index alone
    db.update(ticketMessage).set({ foreignSender: true }).where(eq(ticketMessage.id, "m1")).run();
    expect(ftsRows(db)).toBe(2);

    db.delete(ticketMessage).where(eq(ticketMessage.id, "m1")).run();
    expect(search(db, '"certificato"')).toEqual([]);
    expect(ftsRows(db)).toBe(1);
  });

  it("deleting a ticket cascades to messages, events and the index", () => {
    const db = createTestDb();
    db.insert(ticket).values(t("t1", 1000)).run();
    db.insert(ticketMessage).values(m("m1", "t1", "ciao mondo")).run();
    db.insert(ticketEvent).values({ id: "e1", ticketId: "t1", type: "creato", actor: "cliente", createdAt: now }).run();
    db.delete(ticket).where(eq(ticket.id, "t1")).run();
    expect(db.select().from(ticketMessage).all()).toEqual([]);
    expect(db.select().from(ticketEvent).all()).toEqual([]);
    expect(ftsRows(db)).toBe(0);
  });

  it("adds the ticketId column to mail_draft", () => {
    const db = createTestDb();
    const cols = db.all<{ name: string }>(sql`pragma table_info(mail_draft)`).map((c) => c.name);
    expect(cols).toContain("ticketId");
    const idx = db.all<{ name: string }>(sql`pragma index_list(mail_draft)`).map((c) => c.name);
    expect(idx).toContain("mail_draft_ticketId_idx");
  });
});
