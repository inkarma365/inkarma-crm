import fileMessages from "@/i18n/messages/server-files";
import { userError } from "@/server/errors";
// Path rules shared by every storage driver (DESIGN-FILE.md §4). Agent F1.
import path from "node:path";
import { UserError } from "@/server/errors";
import { ref, renderRef, type MessageRef } from "@/i18n/ref";
import type { Params, TextKey } from "@/i18n/translate";
import storedMessages from "@/i18n/messages/server-stored";

export class DriveNotFoundError extends UserError {
  constructor(message = "File o cartella non trovati", reference?: MessageRef) {
    super(message, reference ?? (message === "File o cartella non trovati" ? ref(fileMessages, "driveNotFound") : undefined));
    this.name = "DriveNotFoundError";
  }
}

/** "Not found" with its own wording: Italian `message`, translatable through `ref`. */
export function driveNotFound(key: TextKey<typeof storedMessages.it>, params?: Params): DriveNotFoundError {
  const reference = ref(storedMessages, key, params);
  return new DriveNotFoundError(renderRef(reference, "it"), reference);
}

/** The target of a create / rename / move already exists (typed, so callers never parse the Italian message). */
export class DriveExistsError extends UserError {
  constructor(message = "Esiste già un elemento con questo nome", reference?: MessageRef) {
    super(message, reference ?? (message === "Esiste già un elemento con questo nome" ? ref(fileMessages, "message25") : undefined));
    this.name = "DriveExistsError";
  }
}
const MAX_SEGMENT_BYTES = 255;
const MAX_PATH_CHARS = 1024;
// C0 controls and DEL: they break headers, XML and terminals, and NUL truncates C strings
const CONTROL = /[\u0000-\u001f\u007f]/;
const CONTROL_ALL = /[\u0000-\u001f\u007f]/g;

/**
 * "a//b/./c/" → "a/b/c"; "" or "/" → "". Rejects ".." segments, NUL/control chars, backslashes,
 * segments longer than 255 bytes and paths longer than 1024 chars (UserError).
 * Percent sequences are NOT decoded: "%2e%2e" is a harmless literal name (drivers encode it again).
 */
export function normalizeDrivePath(raw: string): string {
  if (typeof raw !== "string") throw userError(fileMessages, "message8");
  if (raw.length > MAX_PATH_CHARS) throw userError(fileMessages, "message37");
  if (CONTROL.test(raw) || raw.includes("\\")) throw userError(fileMessages, "message8");
  const segments: string[] = [];
  for (const seg of raw.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") throw userError(fileMessages, "message8");
    if (Buffer.byteLength(seg) > MAX_SEGMENT_BYTES) throw userError(fileMessages, "message38");
    segments.push(seg);
  }
  const out = segments.join("/");
  if (out.length > MAX_PATH_CHARS) throw userError(fileMessages, "message37");
  return out;
}

/**
 * A safe file/folder name (no "/", no control chars, not "." or "..", trimmed, ≤ 255 bytes).
 * Slashes and backslashes become "_" and control characters are dropped (browsers and mail
 * clients send odd names, an upload must not fail for that); an empty result is a UserError.
 * Too long names are shortened keeping the extension.
 */
export function sanitizeEntryName(raw: string): string {
  if (typeof raw !== "string") throw userError(fileMessages, "message39");
  let name = raw.replace(CONTROL_ALL, "").replace(/[/\\]/g, "_").trim();
  if (name === "" || name === "." || name === "..") throw userError(fileMessages, "message39");
  if (Buffer.byteLength(name) > MAX_SEGMENT_BYTES) name = shortenName(name);
  return name;
}

/** Cuts a name to 255 bytes on a character boundary, keeping a short extension. */
function shortenName(name: string): string {
  const ext = path.posix.extname(name);
  const keepExt = ext.length > 1 && ext.length <= 16 ? ext : "";
  const stem = name.slice(0, name.length - keepExt.length);
  let out = "";
  for (const ch of stem) {
    if (Buffer.byteLength(out + ch + keepExt) > MAX_SEGMENT_BYTES) break;
    out += ch;
  }
  return (out.trimEnd() || "file") + keepExt;
}

/** Joins a normalized parent and a (sanitized) name. */
export function joinDrivePath(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name;
}

/** Parent of a normalized path ("" for top-level entries and for the root). */
export function parentDrivePath(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/** Last segment of a normalized path ("" for the root). */
export function baseName(p: string): string {
  return p.slice(p.lastIndexOf("/") + 1);
}


const MIME: Record<string, string> = {
  txt: "text/plain", csv: "text/csv", html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript",
  json: "application/json", xml: "application/xml", md: "text/markdown", svg: "image/svg+xml",
  pdf: "application/pdf", zip: "application/zip", gz: "application/gzip", "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar", tar: "application/x-tar",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif",
  heic: "image/heic", bmp: "image/bmp", ico: "image/x-icon", tif: "image/tiff", tiff: "image/tiff",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska", avi: "video/x-msvideo",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", flac: "audio/flac",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text", ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
};

/** Mime type guessed from the file extension (application/octet-stream when unknown). */
export function guessMime(name: string): string {
  const ext = path.posix.extname(name).slice(1).toLowerCase();
  return MIME[ext] ?? "application/octet-stream";
}

/** Parses a user-supplied storage id (query string, JSON body). */
export function parseStorageIdParam(raw: unknown): "locale" | "hetzner" {
  if (raw === "locale" || raw === "hetzner") return raw;
  throw userError(fileMessages, "message2");
}
