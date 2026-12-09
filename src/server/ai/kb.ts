/**
 * The knowledge base (administrators only): markdown documents read before every draft, either for
 * every mailbox (`globale`) or for the mailboxes they are assigned to (`caselle`).
 */
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { aiKbDoc, mailAccount, mailAccountKb } from "@/db/schema";
import { kbDocSchema, type KbDocInput } from "@/domain/mail/validation";
import ai from "@/i18n/messages/mailsrv-ai";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { userError } from "@/server/errors";
import { assertMailAdmin, type MailUser } from "@/server/mail/access";

export type KbDoc = typeof aiKbDoc.$inferSelect & { accountIds: string[] };

const ORDER = [asc(aiKbDoc.sortOrder), asc(aiKbDoc.createdAt), asc(aiKbDoc.title)] as const;

function assignments(db: Db): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const row of db.select().from(mailAccountKb).all()) {
    out.set(row.docId, [...(out.get(row.docId) ?? []), row.accountId]);
  }
  return out;
}

export function listKbDocs(db: Db, admin: MailUser): KbDoc[] {
  assertMailAdmin(admin);
  const byDoc = assignments(db);
  return db
    .select()
    .from(aiKbDoc)
    .orderBy(...ORDER)
    .all()
    .map((d) => ({ ...d, accountIds: byDoc.get(d.id) ?? [] }));
}

export function getKbDoc(db: Db, admin: MailUser, id: string): KbDoc {
  const doc = listKbDocs(db, admin).find((d) => d.id === id);
  if (!doc) throw userError(ai, "kb.notFound");
  return doc;
}

function assertAccountsExist(db: Db, ids: string[]): void {
  if (!ids.length) return;
  const found = db.select({ id: mailAccount.id }).from(mailAccount).where(inArray(mailAccount.id, ids)).all();
  if (found.length !== new Set(ids).size) throw userError(mailErrors, "access.accountNotFound");
}

function writeAssignments(db: Db, docId: string, accountIds: string[]): void {
  db.delete(mailAccountKb).where(eq(mailAccountKb.docId, docId)).run();
  for (const accountId of new Set(accountIds)) db.insert(mailAccountKb).values({ accountId, docId }).run();
}

export function createKbDoc(db: Db, admin: MailUser, input: KbDocInput, now: Date = new Date()): KbDoc {
  assertMailAdmin(admin);
  const { accountIds, ...doc } = kbDocSchema.parse(input);
  const id = randomUUID();
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    assertAccountsExist(t, accountIds);
    const last = t.select({ max: sql<number>`coalesce(max(${aiKbDoc.sortOrder}), -1)`.mapWith(Number) }).from(aiKbDoc).get();
    t.insert(aiKbDoc)
      .values({ id, ...doc, sortOrder: (last?.max ?? -1) + 1, updatedById: admin.id, createdAt: now, updatedAt: now })
      .run();
    writeAssignments(t, id, doc.scope === "caselle" ? accountIds : []);
  });
  return getKbDoc(db, admin, id);
}

/** The whole document (the editor sends every field). */
export function updateKbDoc(db: Db, admin: MailUser, id: string, input: KbDocInput, now: Date = new Date()): KbDoc {
  assertMailAdmin(admin);
  const { accountIds, ...doc } = kbDocSchema.parse(input);
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    assertAccountsExist(t, accountIds);
    const res = t.update(aiKbDoc).set({ ...doc, updatedById: admin.id, updatedAt: now }).where(eq(aiKbDoc.id, id)).run();
    if (!Number(res.changes)) throw userError(ai, "kb.notFound");
    writeAssignments(t, id, doc.scope === "caselle" ? accountIds : []);
  });
  return getKbDoc(db, admin, id);
}

export function deleteKbDoc(db: Db, admin: MailUser, id: string): void {
  assertMailAdmin(admin);
  if (!Number(db.delete(aiKbDoc).where(eq(aiKbDoc.id, id)).run().changes)) throw userError(ai, "kb.notFound");
}

/** `ids`: every document, in the new order. */
export function reorderKbDocs(db: Db, admin: MailUser, ids: string[]): void {
  assertMailAdmin(admin);
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    const known = new Set(t.select({ id: aiKbDoc.id }).from(aiKbDoc).all().map((d) => d.id));
    if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
      throw userError(ai, "kb.listChanged");
    }
    ids.forEach((id, sortOrder) => t.update(aiKbDoc).set({ sortOrder }).where(eq(aiKbDoc.id, id)).run());
  });
}

/** The `caselle` documents of one mailbox (global ones need no assignment). */
export function setAccountKbDocs(db: Db, admin: MailUser, accountId: string, docIds: string[]): void {
  assertMailAdmin(admin);
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    assertAccountsExist(t, [accountId]);
    const wanted = [...new Set(docIds)];
    const found = wanted.length
      ? t.select({ id: aiKbDoc.id }).from(aiKbDoc).where(and(inArray(aiKbDoc.id, wanted), eq(aiKbDoc.scope, "caselle"))).all()
      : [];
    if (found.length !== wanted.length) throw userError(ai, "kb.notFound");
    t.delete(mailAccountKb).where(eq(mailAccountKb.accountId, accountId)).run();
    for (const docId of wanted) t.insert(mailAccountKb).values({ accountId, docId }).run();
  });
}

export type AccountKb = {
  docs: { id: string; title: string; content: string; updatedAt: Date }[];
  /** sha256 of ids and update times: which knowledge a draft was written with. */
  hash: string;
  chars: number;
  /** Rough estimate (characters / 4). */
  tokens: number;
};

/** What the assistant reads for a mailbox: enabled global documents plus the assigned ones, in order. */
export function kbForAccount(db: Db, accountId: string): AccountKb {
  const assigned = db
    .select({ docId: mailAccountKb.docId })
    .from(mailAccountKb)
    .where(eq(mailAccountKb.accountId, accountId))
    .all()
    .map((r) => r.docId);
  const scope = assigned.length
    ? or(eq(aiKbDoc.scope, "globale"), and(eq(aiKbDoc.scope, "caselle"), inArray(aiKbDoc.id, assigned)))
    : eq(aiKbDoc.scope, "globale");
  const docs = db
    .select({ id: aiKbDoc.id, title: aiKbDoc.title, content: aiKbDoc.content, updatedAt: aiKbDoc.updatedAt })
    .from(aiKbDoc)
    .where(and(eq(aiKbDoc.enabled, true), scope))
    .orderBy(...ORDER)
    .all();
  const chars = docs.reduce((n, d) => n + d.title.length + d.content.length, 0);
  const hash = createHash("sha256")
    .update(docs.map((d) => `${d.id}:${d.updatedAt.getTime()}`).join("\n"))
    .digest("hex");
  return { docs, hash, chars, tokens: Math.ceil(chars / 4) };
}
