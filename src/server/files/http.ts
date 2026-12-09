// Helpers shared by the /api/drive routes (pure, no session: the routes check it). Agent F1.
import { UserError, userMessage } from "@/server/errors";
import { ZodError } from "zod";
import common from "@/i18n/messages/common";
import { tFor } from "@/i18n/translate";
import { getUiLocale } from "@/i18n/server";
import type { Locale } from "@/i18n/locales";
import type { Namespace } from "@/i18n/define";
import { DriveNotFoundError } from "./paths";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

/** JSON answer that no cache may keep. */
export function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...extra } });
}

/** The requester's language; Italian when there is no request to read it from. */
export function requestLocale(): Promise<Locale> {
  return getUiLocale().catch(() => "it" as const);
}

/** Translator in the requester's language (see requestLocale). */
export async function requestT<T>(ns: Namespace<T>) {
  return tFor(ns, await requestLocale());
}

/** Maps an error to a JSON answer: user errors with their Italian message, anything else generic and logged. */
export async function failure(e: unknown, context: string): Promise<Response> {
  const locale = await requestLocale();
  if (e instanceof DriveNotFoundError) return json(404, { error: userMessage(e, context, locale) });
  if (e instanceof UserError) {
    const missing = (e as { missing?: number[] }).missing;
    return json(e.name === "UploadNotFoundError" ? 404 : e.name === "UploadIncompleteError" ? 409 : 400, {
      error: userMessage(e, context, locale),
      ...(missing ? { missing } : {}),
    });
  }
  if (e instanceof ZodError) return json(400, { error: userMessage(e, context, locale) });
  // name and message only: never the whole error object (fetch errors carry the request)
  console.error(`[${context}]`, e instanceof Error ? `${e.name}: ${e.message}` : "errore sconosciuto");
  return json(500, { error: tFor(common, locale)("error") });
}

/** `attachment; filename="ascii-fallback"; filename*=UTF-8''percent-encoded` (RFC 6266 / 8187). */
export function contentDisposition(name: string, inline = false): string {
  const fallback = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\%]/g, "_") || "file";
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? "inline" : "attachment"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * One HTTP byte range against a file of `size` bytes: `{start,end}` (inclusive), "unsatisfiable"
 * (answer 416) or null (no Range, or a form this server ignores: multiple ranges, other units;
 * the whole file is then sent, which the standard allows).
 */
export function parseRange(header: string | null, size: number): { start: number; end: number } | "unsatisfiable" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return "unsatisfiable";
    start = Math.max(size - suffix, 0);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
    if (m[2] !== "" && Number(m[2]) < start) return null; // malformed: ignored (RFC 9110 §14.2)
  }
  if (!Number.isSafeInteger(start) || start >= size || size === 0) return "unsatisfiable";
  return { start, end };
}

/** Headers of every download: never sniffed, never run (a stored html file stays inert). */
export const DOWNLOAD_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
} as const;

/** Types that may be shown in the browser (`inline=1`); everything else is always an attachment. */
const INLINE_OK = new Set(["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "text/plain", "video/mp4", "audio/mpeg"]);
export function canInline(mime: string | null): boolean {
  return mime !== null && INLINE_OK.has(mime);
}
