import { createReadStream, statSync } from "node:fs";
import { Readable } from "node:stream";
import { getDb } from "@/db/client";
import { getT } from "@/i18n/server";
import customersDocuments from "@/i18n/messages/customers-documents";
import { getSessionUser } from "@/lib/session";
import { DOCUMENT_FORMATS, readCustomerDocument } from "@/server/customer-documents";

const json = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/** RFC 5987 value: everything outside the unreserved set is percent-encoded (UTF-8). */
const encodeName = (s: string) => encodeURIComponent(s).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * Streams a customer document. Session required. PDF and images open inline, everything else is a
 * download; the mime is the verified one stored at upload. Never cached: the row can be edited or deleted.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const t = await getT(customersDocuments);
  if (!(await getSessionUser())) return json(401, t("api.unauthorized"));
  const { id } = await params;
  const found = readCustomerDocument(getDb(), id);
  if (!found) return json(404, t("api.notFound"));
  let size: number;
  try {
    size = statSync(/*turbopackIgnore: true*/ found.absPath).size;
  } catch {
    return json(404, t("api.notFound"));
  }
  const { document } = found;
  const forceDownload = new URL(req.url).searchParams.get("download") === "1";
  const ext = document.path.split(".").pop() ?? "";
  const inline = Object.hasOwn(DOCUMENT_FORMATS, ext) && DOCUMENT_FORMATS[ext as keyof typeof DOCUMENT_FORMATS].inline;
  const ascii = document.originalName.replace(/[^\x20-\x7e]|["\\%;]/g, "_");
  const stream = Readable.toWeb(createReadStream(/*turbopackIgnore: true*/ found.absPath)) as ReadableStream<Uint8Array>;
  return new Response(stream, {
    headers: {
      "Content-Type": document.mime,
      "Content-Length": String(size),
      "Content-Disposition": `${inline && !forceDownload ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeName(document.originalName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
