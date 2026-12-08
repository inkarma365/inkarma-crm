import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { getLocale } from "@/i18n/server";
import { tFor } from "@/i18n/translate";
import ticketsApi from "@/i18n/messages/tickets-api";
import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import { json } from "@/server/files/http";
import { assertTicketStaff } from "@/server/tickets/core";
import { isUploadId, ticketUploadPath } from "@/server/tickets/files";
import { findTicketUpload } from "@/server/tickets/staff";

/** What the browser may show with `?inline=1`: raster images and PDF. Never SVG or HTML. */
const INLINE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"]);
/** Types the web form accepts (decided from the bytes at upload): anything else is sent as plain bytes. */
const KNOWN = new Set([...INLINE]);

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
} as const;

/** `attachment; filename="ascii"; filename*=UTF-8''percent-encoded` (RFC 6266). */
function disposition(name: string, inline: boolean): string {
  const fallback = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\%]/g, "_") || "file";
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? "inline" : "attachment"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * `GET /api/assistenza/allegati/[ticketId]/[fileId]`: a file the customer uploaded from the web
 * form, for staff only. Session and access to the support mailbox are required; both ids must be
 * UUIDs and the file must be listed in a message of that very ticket (so no id of another ticket,
 * and no stray file on disk, is ever served). Streamed from disk; a download unless `?inline=1`
 * on a raster image or a PDF.
 */
export async function GET(req: Request, { params }: { params: Promise<{ ticketId: string; fileId: string }> }) {
  const t = tFor(ticketsApi, await getLocale().catch(() => "it" as const));
  const user = await getSessionUser();
  if (!user) return json(401, { error: t("unauthenticated") });
  const { ticketId, fileId } = await params;
  const notFound = () => json(404, { error: t("fileNotFound") });
  if (!isUploadId(ticketId) || !isUploadId(fileId)) return notFound();
  const db = getDb();
  try {
    assertTicketStaff(db, user);
  } catch {
    return json(403, { error: t("noAccess") });
  }
  try {
    const upload = findTicketUpload(db, user, ticketId, fileId);
    if (!upload) return notFound();
    const file = ticketUploadPath(ticketId, fileId);
    const info = await stat(/*turbopackIgnore: true*/ file).catch(() => null);
    if (!info?.isFile()) return notFound();
    const known = KNOWN.has(upload.mime);
    const inline = known && INLINE.has(upload.mime) && new URL(req.url).searchParams.get("inline") === "1";
    return new Response(Readable.toWeb(createReadStream(/*turbopackIgnore: true*/ file)) as ReadableStream<Uint8Array>, {
      headers: {
        ...HEADERS,
        "Content-Type": known ? upload.mime : "application/octet-stream",
        "Content-Length": String(info.size),
        "Content-Disposition": disposition(upload.filename, inline),
      },
    });
  } catch (e) {
    console.error("[assistenza/allegati]", e instanceof Error ? `${e.name}: ${e.message}` : "errore sconosciuto");
    return json(500, { error: t("failed") });
  }
}
