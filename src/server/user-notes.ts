import { and, count, desc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { userNote } from "@/db/schema";
import { NOTE_BODY_MAX, NOTE_TITLE_MAX, NOTES_PER_USER_MAX } from "@/domain/user-notes";
import { userError } from "@/server/errors";
import msg from "@/i18n/messages/notes";

/**
 * "Note": each account's own text notes, with a name. Private: every function takes the owner's id
 * and never reads or changes another account's notes (an id of someone else answers "not found").
 */

export type UserNote = typeof userNote.$inferSelect;
export type UserNoteInput = { title: string; body: string };


/** Trimmed name, body as written (only trailing blank space dropped, leading indentation kept). */
function clean(input: UserNoteInput): UserNoteInput {
  const title = String(input?.title ?? "").replace(/\s+/g, " ").trim();
  const body = String(input?.body ?? "").replace(/\r\n?/g, "\n").trimEnd();
  if (!title) throw userError(msg, "errors.nameEmpty");
  if (title.length > NOTE_TITLE_MAX) throw userError(msg, "errors.nameTooLong", { max: NOTE_TITLE_MAX });
  if (body.length > NOTE_BODY_MAX) throw userError(msg, "errors.bodyTooLong", { max: NOTE_BODY_MAX });
  return { title, body };
}

/** The owner's notes, last changed first. */
export function listUserNotes(db: Db, userId: string): UserNote[] {
  return db
    .select()
    .from(userNote)
    .where(eq(userNote.userId, userId))
    .orderBy(desc(userNote.updatedAt), desc(userNote.createdAt))
    .all();
}

export function createUserNote(db: Db, userId: string, input: UserNoteInput, now: Date = new Date()): UserNote {
  const values = clean(input);
  return db.transaction((tx) => {
    const n = tx.select({ n: count() }).from(userNote).where(eq(userNote.userId, userId)).get()?.n ?? 0;
    if (n >= NOTES_PER_USER_MAX) throw userError(msg, "errors.tooMany", { max: NOTES_PER_USER_MAX });
    return tx
      .insert(userNote)
      .values({ id: crypto.randomUUID(), userId, ...values, createdAt: now, updatedAt: now })
      .returning()
      .get();
  });
}

export function updateUserNote(db: Db, userId: string, id: string, input: UserNoteInput, now: Date = new Date()): UserNote {
  const values = clean(input);
  const row = db
    .update(userNote)
    .set({ ...values, updatedAt: now })
    .where(and(eq(userNote.id, id), eq(userNote.userId, userId)))
    .returning()
    .get();
  if (!row) throw userError(msg, "errors.notFound");
  return row;
}

export function deleteUserNote(db: Db, userId: string, id: string): void {
  const r = db.delete(userNote).where(and(eq(userNote.id, id), eq(userNote.userId, userId))).run();
  if (r.changes === 0) throw userError(msg, "errors.notFound");
}
