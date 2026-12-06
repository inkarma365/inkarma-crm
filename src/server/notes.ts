import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { job, note } from "@/db/schema";
import { UserError } from "@/server/errors";

export type Note = typeof note.$inferSelect;
export const NOTE_MAX = 5000;

/** Internal note on a job (never shown to the customer). */
export function addNote(
  db: Db,
  input: { jobId: string; authorId: string; body: string },
  now: Date = new Date(),
): Note {
  const body = (input.body ?? "").trim();
  if (!body) throw new UserError("La nota è vuota");
  if (body.length > NOTE_MAX) throw new UserError(`La nota è troppo lunga (massimo ${NOTE_MAX} caratteri)`);
  if (!db.select({ id: job.id }).from(job).where(eq(job.id, input.jobId)).get()) {
    throw new UserError("Progetto non trovato");
  }
  const row = db
    .insert(note)
    .values({ id: crypto.randomUUID(), jobId: input.jobId, authorId: input.authorId, body, createdAt: now })
    .returning()
    .get();
  db.update(job).set({ updatedAt: now }).where(eq(job.id, input.jobId)).run();
  return row;
}
