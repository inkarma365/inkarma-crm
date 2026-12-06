// Pure formatters of the file module UI (sizes, speeds, relative dates, file kinds). No React,
// no server imports: used by client components, server components and unit tests alike.
import { daysSince, formatDate, formatTime } from "@/lib/format";

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;
const KIB = 1024;

function number(value: number, digits: number): string {
  return new Intl.NumberFormat("it-IT", { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(value);
}

/** Bytes → "1,2 MB" (it-IT, base 1024): one decimal below 100, none above; bytes are never fractional. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < KIB) return `${Math.round(bytes)} B`;
  let unit = 0;
  let value = bytes;
  while (value >= KIB && unit < UNITS.length - 1) {
    value /= KIB;
    unit += 1;
  }
  let digits = value < 100 ? 1 : 0;
  // 1023.96 KB rounds to "1024 KB": promote it instead
  if (Number(value.toFixed(digits)) >= KIB && unit < UNITS.length - 1) {
    value /= KIB;
    unit += 1;
    digits = 1;
  }
  return `${number(value, digits)} ${UNITS[unit]}`;
}

/** Bytes per second → "3,4 MB/s". */
export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "—";
  return `${formatBytes(bytesPerSecond)}/s`;
}

/** Seconds left → "12 s", "3 min", "1 h 05 min" (rounded up: never promise less than the truth). */
export function formatEta(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "";
  const s = Math.ceil(seconds);
  if (s < 60) return `${Math.max(s, 1)} s`;
  const minutes = Math.ceil(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, "0")} min`;
}

/**
 * A modification time for the file list: "adesso", "5 min fa", "2 h fa", "ieri alle 10:00",
 * "3 giorni fa", then the plain date. Calendar days are Europe/Rome days (src/lib/format.ts).
 */
export function formatModified(date: Date | string | null | undefined, now: Date = new Date()): string {
  if (!date) return "—";
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "—";
  const diffMs = now.getTime() - d.getTime();
  if (diffMs < -60_000) return formatDate(d); // clock skew between server and storage: no "tra un'ora"
  const minutes = Math.floor(Math.max(diffMs, 0) / 60_000);
  if (minutes < 1) return "adesso";
  if (minutes < 60) return `${minutes} min fa`;
  const days = daysSince(d, now);
  if (days === 0) {
    const hours = Math.floor(minutes / 60);
    return hours < 6 ? `${hours} h fa` : `oggi alle ${formatTime(d)}`;
  }
  if (days === 1) return `ieri alle ${formatTime(d)}`;
  if (days < 7) return `${days} giorni fa`;
  return formatDate(d);
}

/** "1 file" / "3 file", "1 cartella" / "2 cartelle". */
export function formatCount(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

export type FileKind = "folder" | "image" | "pdf" | "archive" | "audio" | "video" | "text" | "sheet" | "doc" | "code" | "file";

const EXT_KIND: Record<string, FileKind> = {
  jpg: "image", jpeg: "image", png: "image", gif: "image", webp: "image", svg: "image", heic: "image", avif: "image", bmp: "image", tif: "image", tiff: "image",
  pdf: "pdf",
  zip: "archive", rar: "archive", "7z": "archive", tar: "archive", gz: "archive", tgz: "archive",
  mp3: "audio", wav: "audio", flac: "audio", m4a: "audio", ogg: "audio", aac: "audio",
  mp4: "video", mov: "video", mkv: "video", avi: "video", webm: "video", m4v: "video",
  txt: "text", md: "text", rtf: "text", log: "text",
  xls: "sheet", xlsx: "sheet", ods: "sheet", csv: "sheet",
  doc: "doc", docx: "doc", odt: "doc", ppt: "doc", pptx: "doc", odp: "doc",
  html: "code", css: "code", js: "code", ts: "code", json: "code", xml: "code", php: "code", sql: "code",
};

/** The icon family of an entry, from its type and name (the mime is a guess from the extension anyway). */
export function fileKind(entry: { name: string; type: "file" | "dir" }): FileKind {
  if (entry.type === "dir") return "folder";
  const dot = entry.name.lastIndexOf(".");
  if (dot <= 0) return "file";
  return EXT_KIND[entry.name.slice(dot + 1).toLowerCase()] ?? "file";
}

/** Share status as shown in the lists (DESIGN-FILE §1: attivo, scaduto, revocato; + "file eliminati"). */
export type ShareStatus = "attivo" | "scaduto" | "revocato" | "file_eliminati";

export const SHARE_STATUS_LABELS: Record<ShareStatus, string> = {
  attivo: "Attivo",
  scaduto: "Scaduto",
  revocato: "Revocato",
  file_eliminati: "File eliminati",
};

export function shareStatus(
  s: { revokedAt: Date | string | null; expiredAt: Date | string | null; expiresAt: Date | string | null; filesDeletedAt: Date | string | null },
  now: Date = new Date(),
): ShareStatus {
  if (s.revokedAt) return "revocato";
  if (s.filesDeletedAt) return "file_eliminati";
  if (s.expiredAt) return "scaduto";
  if (s.expiresAt && new Date(s.expiresAt).getTime() <= now.getTime()) return "scaduto";
  return "attivo";
}

/** "Chrome su Windows", "Safari su iPhone"… from a User-Agent (best effort; "—" when unknown). */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return "—";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux|X11/.test(ua) ? "Linux" : null;
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\/|FxiOS/.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /curl|wget|python|node|okhttp|Go-http/i.test(ua) ? "Programma automatico" : null;
  if (browser && os) return `${browser} su ${os}`;
  return browser ?? os ?? "—";
}
