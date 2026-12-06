import { and, eq, gte, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { event, eventAssignee, note } from "@/db/schema";

/**
 * A job entered a terminal state (chiuso / annullato): delete its future events
 * (start >= now) and leave one timeline note ("N appuntamenti futuri rimossi"). Past events stay.
 * Called inside the status transaction (status.ts); kept apart from events.ts to avoid an import
 * cycle (events → job-edit → status).
 */
export function removeFutureJobEvents(tx: Db, jobId: string, now: Date, byUserId: string): number {
  const ids = tx
    .select({ id: event.id })
    .from(event)
    .where(and(eq(event.jobId, jobId), gte(event.startsAt, now)))
    .all()
    .map((r) => r.id);
  if (ids.length === 0) return 0;
  tx.delete(eventAssignee).where(inArray(eventAssignee.eventId, ids)).run();
  tx.delete(event).where(inArray(event.id, ids)).run();
  const body = ids.length === 1 ? "1 appuntamento futuro rimosso" : `${ids.length} appuntamenti futuri rimossi`;
  tx.insert(note).values({ id: crypto.randomUUID(), jobId, authorId: byUserId, body, createdAt: now }).run();
  return ids.length;
}
