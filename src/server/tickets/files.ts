/**
 * Where the files uploaded from the web by customers live: `${DATA_DIR}/ticket-uploads/<ticketId>/<fileId>`
 * (like `src/server/mail/send/files.ts`). The name on disk is the file id, never the customer's file
 * name. Ids are validated (UUID) before any disk access. SERVER ONLY.
 */
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { Db } from "@/db/client";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a UUID: the only shape of a ticket id or file id that touches the disk. */
export function isUploadId(id: string): boolean {
  return UUID.test(id);
}

export function ticketUploadsRoot(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? "./data", "ticket-uploads");
}

/** Folder of a ticket; throws on anything that is not a UUID (no separators, no `..`). */
export function ticketUploadsDir(ticketId: string): string {
  if (!isUploadId(ticketId)) throw new Error("invalid ticket id");
  return path.join(/*turbopackIgnore: true*/ ticketUploadsRoot(), ticketId.toLowerCase());
}

/** Path of one uploaded file; throws on invalid ids. */
export function ticketUploadPath(ticketId: string, fileId: string): string {
  if (!isUploadId(fileId)) throw new Error("invalid file id");
  return path.join(/*turbopackIgnore: true*/ ticketUploadsDir(ticketId), fileId.toLowerCase());
}

/** Removes the whole folder of a ticket (unconfirmed tickets being deleted). Missing folder is fine. */
export async function deleteTicketUploads(ticketId: string): Promise<void> {
  await rm(/*turbopackIgnore: true*/ ticketUploadsDir(ticketId), { recursive: true, force: true });
}

/**
 * Moves files from one ticket's folder to another's (merge, reply that opens a new ticket).
 * All-or-nothing on the disk: when a move fails, the ones already moved are put back and the error
 * is thrown. Returns the ids actually moved when everything went well; a missing file is skipped.
 * Invalid ids throw before anything moves.
 */
export async function moveTicketUploads(fromTicketId: string, toTicketId: string, fileIds: readonly string[]): Promise<string[]> {
  const from = ticketUploadsDir(fromTicketId);
  const to = ticketUploadsDir(toTicketId);
  for (const id of fileIds) ticketUploadPath(fromTicketId, id);
  if (fileIds.length === 0 || from === to) return [];
  await mkdir(/*turbopackIgnore: true*/ to, { recursive: true });
  const moved: string[] = [];
  try {
    for (const id of fileIds) {
      try {
        await rename(/*turbopackIgnore: true*/ ticketUploadPath(fromTicketId, id), ticketUploadPath(toTicketId, id));
        moved.push(id);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    }
  } catch (e) {
    // put back what already moved (best effort: the original error is the one that matters)
    await Promise.all(
      moved.map((id) => rename(/*turbopackIgnore: true*/ ticketUploadPath(toTicketId, id), ticketUploadPath(fromTicketId, id)).catch(() => {})),
    );
    throw e;
  }
  return moved;
}

/** Total bytes of all web uploads, from the sizes stored in `ticket_message.attachments`. */
export function ticketUploadsTotalBytes(db: Db): number {
  const row = db.get<{ total: number | null }>(
    sql`SELECT coalesce(sum(json_extract(j.value, '$.size')), 0) AS total FROM ticket_message m, json_each(m.attachments) j`,
  );
  return Number(row?.total ?? 0);
}
