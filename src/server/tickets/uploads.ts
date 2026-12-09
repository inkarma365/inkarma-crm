/**
 * Files attached by customers on the web (docs/assistenza/DESIGN.md «Allegati dal web»): checked
 * against the declared limits BEFORE they are read, typed from their first bytes (never from the
 * name or the browser's MIME), written under `${DATA_DIR}/ticket-uploads/<ticketId>/<fileId>`.
 * SERVER ONLY.
 */
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Db } from "@/db/client";
import { TICKET_LIMITS as L, type TicketUpload } from "@/domain/tickets/types";
import { ticketUploadPath, ticketUploadsDir, ticketUploadsTotalBytes } from "./files";

/** A validated upload still in memory: `bytes` is written by `saveUploads`. */
export type PendingUpload = TicketUpload & { bytes: Buffer };

export type ReadUploadsResult = {
  uploads: PendingUpload[];
  /** Italian message for the customer; nothing is kept when set. */
  error?: string;
  /** The disk quota is full: the request is accepted without attachments. */
  droppedForQuota?: boolean;
};

// i18n: customer-facing
const ONLY_IMAGES_OR_PDF = "Può allegare solo immagini (PNG, JPEG, GIF, WEBP) o file PDF";

export type SniffedType = { mime: "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "application/pdf"; ext: string };

/** The type of a file from its first bytes; null when it is none of PNG, JPEG, GIF, WEBP, PDF. */
export function sniffType(head: Uint8Array): SniffedType | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((b, k) => head[i + k] === b);
  if (head.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { mime: "image/png", ext: "png" };
  if (head.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return { mime: "image/jpeg", ext: "jpg" };
  if (head.length >= 6 && at(0, 0x47, 0x49, 0x46, 0x38) && (head[4] === 0x37 || head[4] === 0x39) && head[5] === 0x61) {
    return { mime: "image/gif", ext: "gif" };
  }
  if (head.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return { mime: "image/webp", ext: "webp" };
  if (head.length >= 5 && at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return { mime: "application/pdf", ext: "pdf" };
  return null;
}

const NAME_MAX = 120;
const EXTENSIONS: Record<SniffedType["mime"], string[]> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
};

/**
 * A safe display name: no directories, no control or markup characters, at most 120 characters,
 * and an extension that matches the real type (`photo.png` that is a JPEG becomes `photo.jpg`).
 */
export function sanitizeFilename(name: string, type: SniffedType): string {
  let base = name.normalize("NFC").split(/[\\/]/).pop() ?? "";
  base = base.replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "").replace(/[<>:"|?*]/g, "_");
  base = base.replace(/\s+/g, " ").trim().replace(/^\.+/, "").trim();
  const m = /^(.*)\.([A-Za-z0-9]{1,5})$/.exec(base);
  const ext = m ? m[2].toLowerCase() : "";
  const keepExt = EXTENSIONS[type.mime].includes(ext) ? ext : type.ext;
  let stem = (m ? m[1] : base).trim().replace(/[. ]+$/, "");
  if (!stem) stem = "allegato";
  const room = NAME_MAX - keepExt.length - 1;
  return `${Array.from(stem).slice(0, room).join("")}.${keepExt}`;
}

// i18n: customer-facing
/**
 * Validates the files of a form: at most 3, 4 MB each, 8 MB together (checked on the declared
 * sizes BEFORE reading anything), real type from the bytes, safe names. Empty file inputs (a
 * browser sends one when nothing is chosen) are ignored. When the disk quota (500 MB of web
 * uploads) would be exceeded the files are dropped and `droppedForQuota` is set.
 */
export async function readUploads(files: readonly File[], db: Db): Promise<ReadUploadsResult> {
  const chosen = files.filter((f) => f.size > 0);
  if (chosen.length === 0) return { uploads: [] };
  if (chosen.length > L.files.count) return { uploads: [], error: `Può allegare al massimo ${L.files.count} file` };
  let total = 0;
  for (const f of chosen) {
    if (f.size > L.files.perFileBytes) return { uploads: [], error: `Ogni file può pesare al massimo ${L.files.perFileBytes / 1024 / 1024} MB` };
    total += f.size;
  }
  if (total > L.files.totalBytes) return { uploads: [], error: `Gli allegati possono pesare al massimo ${L.files.totalBytes / 1024 / 1024} MB in tutto` };

  const uploads: PendingUpload[] = [];
  for (const f of chosen) {
    const bytes = Buffer.from(await f.arrayBuffer());
    // the declared size and the real one must agree with the limits (a lying client is not trusted)
    if (bytes.length > L.files.perFileBytes) return { uploads: [], error: `Ogni file può pesare al massimo ${L.files.perFileBytes / 1024 / 1024} MB` };
    const type = sniffType(bytes.subarray(0, 16));
    if (!type) return { uploads: [], error: ONLY_IMAGES_OR_PDF };
    uploads.push({ id: randomUUID(), filename: sanitizeFilename(f.name, type), mime: type.mime, size: bytes.length, bytes });
  }
  const used = uploads.reduce((n, u) => n + u.size, 0);
  if (ticketUploadsTotalBytes(db) + used > L.quotaBytes) return { uploads: [], droppedForQuota: true };
  return { uploads };
}

/** The part of a pending upload that goes into the database (`ticket_message.attachments`). */
export function uploadMeta(u: PendingUpload): TicketUpload {
  return { id: u.id, filename: u.filename, mime: u.mime, size: u.size };
}

/**
 * Writes each file to a temporary name and renames it into place. On any failure the files
 * already written by this call are removed and the error is thrown.
 */
export async function saveUploads(ticketId: string, pending: readonly PendingUpload[]): Promise<TicketUpload[]> {
  if (pending.length === 0) return [];
  const dir = ticketUploadsDir(ticketId);
  await mkdir(/*turbopackIgnore: true*/ dir, { recursive: true });
  const written: string[] = [];
  try {
    for (const u of pending) {
      const target = ticketUploadPath(ticketId, u.id);
      const tmp = path.join(/*turbopackIgnore: true*/ dir, `.${u.id}.${randomUUID().slice(0, 8)}.tmp`);
      await writeFile(/*turbopackIgnore: true*/ tmp, u.bytes, { mode: 0o600 });
      try {
        await rename(/*turbopackIgnore: true*/ tmp, target);
      } catch (e) {
        await rm(/*turbopackIgnore: true*/ tmp, { force: true });
        throw e;
      }
      written.push(target);
    }
  } catch (e) {
    await Promise.all(written.map((f) => rm(/*turbopackIgnore: true*/ f, { force: true })));
    throw e;
  }
  return pending.map(uploadMeta);
}

/** Removes some saved files of a ticket (an upload that was rolled back). Never throws. */
export async function removeUploads(ticketId: string, ids: readonly string[]): Promise<void> {
  await Promise.all(
    ids.map(async (id) => {
      try {
        await rm(/*turbopackIgnore: true*/ ticketUploadPath(ticketId, id), { force: true });
      } catch {
        // an invalid id never reached the disk
      }
    }),
  );
}
