import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { ATTACHMENT_KINDS, attachment, job } from "@/db/schema";
import { UserError, userError } from "@/server/errors";
import serverMessages from "@/i18n/messages/server-core";
import fileMessages from "@/i18n/messages/server-files";
import { ref, type MessageRef } from "@/i18n/ref";

export type Attachment = typeof attachment.$inferSelect;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

export const ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024;
/** Photo grid thumbnails are made in the browser (~360 px, a few tens of KB). */
export const THUMB_MAX_BYTES = 512 * 1024;
export const ATTACHMENT_MIMES = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
} as const;
export type AttachmentMime = keyof typeof ATTACHMENT_MIMES;

export class AttachmentError extends UserError {
  constructor(message: string, reference?: MessageRef) {
    super(message, reference);
    this.name = "AttachmentError";
  }
}

/** `${DATA_DIR}/uploads` (never under public/). */
export function uploadsDir(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? "./data", "uploads");
}

const startsWith = (b: Buffer, bytes: number[], offset = 0) => bytes.every((x, i) => b[offset + i] === x);

/** The bytes must really be what the declared mime says (files are served with that mime). */
function matchesMagic(b: Buffer, mime: AttachmentMime): boolean {
  switch (mime) {
    case "image/jpeg":
      return startsWith(b, [0xff, 0xd8, 0xff]);
    case "image/png":
      return startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/webp":
      return b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";
    case "application/pdf":
      return b.toString("latin1", 0, 5) === "%PDF-";
  }
}

const isMime = (m: string): m is AttachmentMime => Object.hasOwn(ATTACHMENT_MIMES, m);

/** `<jobId>/<uuid>.webp` → `<jobId>/<uuid>.thumb.webp`: a photo's thumbnail sits next to it. */
export function thumbPath(rel: string): string {
  return rel.replace(/(\.[a-z]+)$/, ".thumb$1");
}

/**
 * Stores a file in `${DATA_DIR}/uploads/<jobId>/<uuid>.<ext>` and records it.
 * Accepts webp/jpeg/png/pdf up to 8 MB; the stored `path` is relative to the uploads dir.
 * `thumb` (photos): a small copy made by the browser, same mime, stored as `<uuid>.thumb.<ext>`;
 * one that does not qualify is ignored (the grid then shows the photo itself).
 */
export function saveAttachment(
  db: Db,
  input: { jobId: string; kind: AttachmentKind; file: { buffer: Buffer; mime: string }; thumb?: { buffer: Buffer; mime: string } | null },
  byUserId: string,
  now: Date = new Date(),
): Attachment {
  const { buffer, mime } = input.file;
  if (!ATTACHMENT_KINDS.includes(input.kind)) throw new AttachmentError("Tipo di allegato non valido", ref(fileMessages, "attachmentKind"));
  if (!isMime(mime) || !matchesMagic(buffer, mime)) {
    throw new AttachmentError("Formato non supportato: usa JPG, PNG, WebP o PDF", ref(fileMessages, "attachmentFormat"));
  }
  if (input.kind === "foto" && !mime.startsWith("image/")) {
    throw new AttachmentError("Formato non supportato: per le foto usa JPG, PNG o WebP", ref(fileMessages, "attachmentPhoto"));
  }
  if (buffer.length === 0) throw new AttachmentError("Il file è vuoto", ref(fileMessages, "attachmentEmpty"));
  if (buffer.length > ATTACHMENT_MAX_BYTES) throw new AttachmentError("File troppo grande (massimo 8 MB)", ref(fileMessages, "attachmentLarge"));
  if (!db.select({ id: job.id }).from(job).where(eq(job.id, input.jobId)).get()) {
    throw userError(serverMessages, "notFound.project");
  }
  const id = crypto.randomUUID();
  const rel = `${input.jobId}/${id}.${ATTACHMENT_MIMES[mime]}`;
  const abs = path.join(/*turbopackIgnore: true*/ uploadsDir(), input.jobId, `${id}.${ATTACHMENT_MIMES[mime]}`);
  mkdirSync(/*turbopackIgnore: true*/ path.dirname(abs), { recursive: true });
  writeFileSync(/*turbopackIgnore: true*/ abs, buffer);
  const t = input.thumb;
  const thumbAbs = path.join(/*turbopackIgnore: true*/ uploadsDir(), ...thumbPath(rel).split("/"));
  const withThumb =
    !!t && input.kind === "foto" && t.mime === mime && t.buffer.length > 0 && t.buffer.length <= THUMB_MAX_BYTES && matchesMagic(t.buffer, mime);
  if (withThumb) writeFileSync(/*turbopackIgnore: true*/ thumbAbs, t.buffer);
  try {
    return db
      .insert(attachment)
      .values({ id, jobId: input.jobId, kind: input.kind, path: rel, mime, size: buffer.length, createdById: byUserId, createdAt: now })
      .returning()
      .get();
  } catch (e) {
    for (const f of withThumb ? [abs, thumbAbs] : [abs]) {
      try {
        unlinkSync(/*turbopackIgnore: true*/ f);
      } catch {}
    }
    throw e;
  }
}

/**
 * The attachment row and its absolute path (null if unknown or the path escapes the uploads dir).
 * `thumb`: the photo's thumbnail when one was stored, else the file itself.
 */
export function readAttachment(db: Db, id: string, opts: { thumb?: boolean } = {}): { attachment: Attachment; absPath: string } | null {
  const row = db.select().from(attachment).where(eq(attachment.id, id)).get();
  if (!row) return null;
  const base = uploadsDir();
  const absPath = path.join(/*turbopackIgnore: true*/ base, ...row.path.split("/"));
  if (!absPath.startsWith(base + path.sep)) return null;
  if (opts.thumb && row.kind === "foto") {
    const small = path.join(/*turbopackIgnore: true*/ base, ...thumbPath(row.path).split("/"));
    if (existsSync(/*turbopackIgnore: true*/ small)) return { attachment: row, absPath: small };
  }
  return { attachment: row, absPath };
}

export function listAttachments(db: Db, jobId: string, kind?: AttachmentKind): Attachment[] {
  return db
    .select()
    .from(attachment)
    .where(kind ? and(eq(attachment.jobId, jobId), eq(attachment.kind, kind)) : eq(attachment.jobId, jobId))
    .orderBy(asc(attachment.createdAt))
    .all();
}
