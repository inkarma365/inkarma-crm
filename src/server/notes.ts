import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { job, note } from "@/db/schema";
import { userError } from "@/server/errors";
import msg from "@/i18n/messages/server-core";

export type Note = typeof note.$inferSelect;
export const NOTE_MAX = 5000;

/** Internal note on a job (never shown to the customer). */
export function addNote(
  db: Db,
  input: { jobId: string; authorId: string; body: string },
  now: Date = new Date(),
): Note {
  const body = (input.body ?? "").trim();
  if (!body) throw userError(msg, "notes.empty");
  if (body.length > NOTE_MAX) throw userError(msg, "notes.tooLong", { max: NOTE_MAX });
  if (!db.select({ id: job.id }).from(job).where(eq(job.id, input.jobId)).get()) {
    throw userError(msg, "notFound.project");
  }
  const row = db
    .insert(note)
    .values({ id: crypto.randomUUID(), jobId: input.jobId, authorId: input.authorId, body, createdAt: now })
    .returning()
    .get();
  db.update(job).set({ updatedAt: now }).where(eq(job.id, input.jobId)).run();
  return row;
}
