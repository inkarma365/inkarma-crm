import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { customer, customerDocument, DOCUMENT_CATEGORIES, QUOTE_DOC_STATUSES } from "@/db/schema";
import { romeDateKey } from "@/domain/rome-time";
import { uploadsDir } from "@/server/attachments";
import { UserError, userError } from "@/server/errors";
import msg from "@/i18n/messages/server-core";
import type { Namespace } from "@/i18n/define";
import { ref as makeRef, renderRef, type MessageRef } from "@/i18n/ref";
import type { Params, TextKey } from "@/i18n/translate";
import { vmsg } from "@/i18n/zod";

export type CustomerDocument = typeof customerDocument.$inferSelect;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];
export type QuoteDocStatus = (typeof QUOTE_DOC_STATUSES)[number];

export const DOCUMENT_MAX_BYTES = 15 * 1024 * 1024;

/** Verified formats: the extension stored on disk, the mime served, and whether a browser may show it inline. */
export const DOCUMENT_FORMATS = {
  pdf: { mime: "application/pdf", inline: true },
  jpg: { mime: "image/jpeg", inline: true },
  png: { mime: "image/png", inline: true },
  webp: { mime: "image/webp", inline: true },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", inline: false },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", inline: false },
  pptx: { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", inline: false },
  odt: { mime: "application/vnd.oasis.opendocument.text", inline: false },
  ods: { mime: "application/vnd.oasis.opendocument.spreadsheet", inline: false },
  txt: { mime: "text/plain; charset=utf-8", inline: false },
  csv: { mime: "text/csv; charset=utf-8", inline: false },
} as const;
export type DocumentExt = keyof typeof DOCUMENT_FORMATS;

const isExt = (e: string): e is DocumentExt => Object.hasOwn(DOCUMENT_FORMATS, e);

/** Categories that carry an amount; only quotes and offers carry a status. */
export const AMOUNT_CATEGORIES: readonly DocumentCategory[] = ["preventivo", "offerta", "fattura"];
export const STATUS_CATEGORIES: readonly DocumentCategory[] = ["preventivo", "offerta"];

export class DocumentError extends UserError {
  constructor(message: string, ref?: MessageRef) {
    super(message, ref);
    this.name = "DocumentError";
  }
}

/** A DocumentError from a catalog key (Italian `message`, translatable `ref`). */
function documentError<T>(ns: Namespace<T>, key: TextKey<T>, params?: Params): DocumentError {
  const reference = makeRef(ns, key, params);
  return new DocumentError(renderRef(reference, "it"), reference);
}

// ---------------------------------------------------------------------------
// Content checks (no dependencies)
// ---------------------------------------------------------------------------

const startsWith = (b: Buffer, bytes: number[]) => b.length >= bytes.length && bytes.every((x, i) => b[i] === x);

/**
 * Entries of a zip, read from its central directory (the end record is searched backwards: it may be
 * followed by a comment). Only what is needed to recognise Office/OpenDocument files; null when the
 * structure is not a plain zip (zip64 and broken ones are refused).
 */
function zipEntries(b: Buffer): { name: string; method: number; compSize: number; localOffset: number }[] | null {
  const min = Math.max(0, b.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = b.length - 22; i >= min; i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = b.readUInt16LE(eocd + 10);
  const cdSize = b.readUInt32LE(eocd + 12);
  const cdOffset = b.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff || cdOffset + cdSize > eocd) return null;
  const out: { name: string; method: number; compSize: number; localOffset: number }[] = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) return null;
    const nameLen = b.readUInt16LE(p + 28);
    const extraLen = b.readUInt16LE(p + 30);
    const commentLen = b.readUInt16LE(p + 32);
    if (p + 46 + nameLen > b.length) return null;
    out.push({
      name: b.toString("utf8", p + 46, p + 46 + nameLen),
      method: b.readUInt16LE(p + 10),
      compSize: b.readUInt32LE(p + 20),
      localOffset: b.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** The expected Office/ODF type of a zip, or null when its content is not what a real document has. */
function zipKind(b: Buffer): "docx" | "xlsx" | "pptx" | "odt" | "ods" | null {
  const entries = zipEntries(b);
  if (!entries) return null;
  if (entries.some((e) => e.name === "[Content_Types].xml")) {
    for (const [dir, ext] of [["word/", "docx"], ["xl/", "xlsx"], ["ppt/", "pptx"]] as const) {
      if (entries.some((e) => e.name.startsWith(dir))) return ext;
    }
    return null;
  }
  // OpenDocument: the first entry `mimetype`, stored uncompressed, holds the exact type
  const mt = entries.find((e) => e.name === "mimetype");
  if (!mt || mt.method !== 0 || mt.compSize > 200) return null;
  const lo = mt.localOffset;
  if (lo + 30 > b.length || b.readUInt32LE(lo) !== 0x04034b50) return null;
  const start = lo + 30 + b.readUInt16LE(lo + 26) + b.readUInt16LE(lo + 28);
  if (start + mt.compSize > b.length) return null;
  const type = b.toString("latin1", start, start + mt.compSize).trim();
  if (type === "application/vnd.oasis.opendocument.text") return "odt";
  if (type === "application/vnd.oasis.opendocument.spreadsheet") return "ods";
  return null;
}

/** Valid UTF-8 without NUL bytes (a binary file renamed .txt is not text). */
function isPlainText(b: Buffer): boolean {
  if (b.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}

/** The format the bytes really are, among the supported ones; `ext` is only used to tell txt from csv. */
function detectFormat(b: Buffer, ext: string): DocumentExt | null {
  if (ext === "txt" || ext === "csv") return isPlainText(b) ? ext : null;
  if (b.toString("latin1", 0, 5) === "%PDF-") return "pdf";
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "jpg";
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04])) return zipKind(b);
  return null;
}

/**
 * The verified extension of an upload. The bytes decide (never the browser's mime); the name's
 * extension must agree, so a PDF renamed .docx or a zip renamed .xlsx is refused.
 */
export function verifyDocument(buffer: Buffer, name: string): DocumentExt {
  if (buffer.length === 0) throw documentError(msg, "file.empty");
  if (buffer.length > DOCUMENT_MAX_BYTES) throw documentError(msg, "documents.tooBig");
  let ext = path.extname(cleanFileName(name)).slice(1).toLowerCase();
  if (ext === "jpeg") ext = "jpg";
  if (!isExt(ext)) throw documentError(msg, "documents.unsupported");
  const real = detectFormat(buffer, ext);
  if (!real) throw documentError(msg, "documents.unsupported");
  if (real !== ext) throw documentError(msg, "documents.extensionMismatch");
  return real;
}

/** Display name: no path, no control or bidi-override characters, at most 200 chars (extension kept). */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const s = base.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, "").trim();
  if (s.length <= 200) return s;
  const ext = path.extname(s);
  return s.slice(0, 200 - ext.length) + ext;
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

const dayKey = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, vmsg(msg, "validation.dateInvalid"))
  .refine((s) => {
    const d = new Date(`${s}T12:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, vmsg(msg, "validation.dateInvalid"));

const optText = (max: number, msg: string) =>
  z
    .string()
    .trim()
    .max(max, msg)
    .optional()
    .nullable()
    .transform((v) => v || null);

const metaSchema = z.object({
  category: z.enum(DOCUMENT_CATEGORIES, vmsg(msg, "documents.categoryRequired")),
  title: z.string().trim().min(1, vmsg(msg, "documents.titleRequired")).max(200, vmsg(msg, "documents.titleTooLong")),
  docDate: z
    .union([z.literal(""), dayKey])
    .optional()
    .nullable()
    .transform((v) => v || null),
  amountCents: z
    .number()
    .int(vmsg(msg, "validation.amountInvalid"))
    .min(0, vmsg(msg, "validation.amountInvalid"))
    .max(100_000_000_00, vmsg(msg, "validation.amountTooHigh"))
    .optional()
    .nullable()
    .transform((v) => v ?? null),
  quoteStatus: z.enum(QUOTE_DOC_STATUSES, vmsg(msg, "status.invalid")).optional().nullable(),
  notes: optText(2000, vmsg(msg, "validation.notesTooLong")),
});
export type DocumentMeta = z.input<typeof metaSchema>;

/** Validated metadata where amount and status exist only for the categories that use them. */
function parseMeta(raw: DocumentMeta) {
  const m = metaSchema.parse(raw);
  return {
    category: m.category,
    title: m.title,
    docDate: m.docDate,
    amountCents: AMOUNT_CATEGORIES.includes(m.category) ? m.amountCents : null,
    quoteStatus: STATUS_CATEGORIES.includes(m.category) ? (m.quoteStatus ?? "bozza") : null,
    notes: m.notes,
  };
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

/**
 * Stores a file in `${DATA_DIR}/uploads/customers/<customerId>/<uuid>.<ext>` and records it. The
 * type is decided by the content (see verifyDocument); the file is removed again when the insert fails.
 */
export function saveCustomerDocument(
  db: Db,
  input: { customerId: string; file: { buffer: Buffer; name: string; mime?: string } } & DocumentMeta,
  byUserId: string,
  now: Date = new Date(),
): CustomerDocument {
  const { file, customerId, ...rawMeta } = input;
  const ext = verifyDocument(file.buffer, file.name);
  const meta = parseMeta({ ...rawMeta, docDate: rawMeta.docDate ?? romeDateKey(now) });
  if (!db.select({ id: customer.id }).from(customer).where(eq(customer.id, customerId)).get()) {
    throw userError(msg, "notFound.customer");
  }
  const id = crypto.randomUUID();
  const rel = `customers/${customerId}/${id}.${ext}`;
  const abs = path.join(/*turbopackIgnore: true*/ uploadsDir(), "customers", customerId, `${id}.${ext}`);
  mkdirSync(/*turbopackIgnore: true*/ path.dirname(abs), { recursive: true });
  writeFileSync(/*turbopackIgnore: true*/ abs, file.buffer);
  try {
    return db
      .insert(customerDocument)
      .values({
        id,
        customerId,
        ...meta,
        path: rel,
        originalName: cleanFileName(file.name) || `documento.${ext}`,
        mime: DOCUMENT_FORMATS[ext].mime,
        size: file.buffer.length,
        createdById: byUserId,
        createdAt: now,
      })
      .returning()
      .get();
  } catch (e) {
    try {
      unlinkSync(/*turbopackIgnore: true*/ abs);
    } catch {}
    throw e;
  }
}

/** Metadata only: the file itself never changes. */
export function updateCustomerDocument(db: Db, id: string, input: DocumentMeta): CustomerDocument {
  const meta = parseMeta(input);
  const row = db.update(customerDocument).set(meta).where(eq(customerDocument.id, id)).returning().get();
  if (!row) throw userError(msg, "notFound.document");
  return row;
}

/** Removes the row and then the file (a file already gone is fine). */
export function deleteCustomerDocument(db: Db, id: string): void {
  const found = readCustomerDocument(db, id);
  const row = found?.document ?? db.select().from(customerDocument).where(eq(customerDocument.id, id)).get();
  if (!row) throw userError(msg, "notFound.document");
  db.delete(customerDocument).where(eq(customerDocument.id, id)).run();
  if (!found) return; // a stored path outside the uploads dir is never touched
  try {
    unlinkSync(/*turbopackIgnore: true*/ found.absPath);
  } catch {}
}

/** Document date (newest first), then upload time. */
export function listCustomerDocuments(db: Db, customerId: string): CustomerDocument[] {
  return db
    .select()
    .from(customerDocument)
    .where(eq(customerDocument.customerId, customerId))
    .orderBy(desc(customerDocument.docDate), desc(customerDocument.createdAt))
    .all();
}

/** The row and its absolute path; null when unknown or when the stored path escapes the uploads dir. */
export function readCustomerDocument(db: Db, id: string): { document: CustomerDocument; absPath: string } | null {
  const document = db.select().from(customerDocument).where(eq(customerDocument.id, id)).get();
  if (!document) return null;
  const base = uploadsDir();
  const absPath = path.join(/*turbopackIgnore: true*/ base, ...document.path.split("/"));
  if (!absPath.startsWith(base + path.sep)) return null;
  return { document, absPath };
}
