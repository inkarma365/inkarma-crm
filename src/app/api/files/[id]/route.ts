import { createReadStream, statSync } from "node:fs";
import { Readable } from "node:stream";
import { getDb } from "@/db/client";
import { getT } from "@/i18n/server";
import filesApi from "@/i18n/messages/files-api";
import { getSessionUser } from "@/lib/session";
import { readAttachment } from "@/server/attachments";

const json = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Streams an attachment (photo, scan, signature) with its stored mime. Session required (401
 * otherwise). `?v=thumb`: a photo's small grid copy (the photo itself for older uploads).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const t = await getT(filesApi);
  if (!(await getSessionUser())) return json(401, t("auth"));
  const { id } = await params;
  const thumb = new URL(req.url).searchParams.get("v") === "thumb";
  const found = readAttachment(getDb(), id, { thumb });
  if (!found) return json(404, t("fileNotFound"));
  let size: number;
  try {
    size = statSync(/*turbopackIgnore: true*/ found.absPath).size;
  } catch {
    return json(404, t("fileNotFound"));
  }
  const { mime } = found.attachment;
  const ext = found.attachment.path.split(".").pop();
  const stream = Readable.toWeb(createReadStream(/*turbopackIgnore: true*/ found.absPath)) as ReadableStream<Uint8Array>;
  return new Response(stream, {
    headers: {
      "Content-Type": mime,
      "Content-Length": String(size),
      "Content-Disposition": `inline; filename="${id}.${ext}"`,
      // files never change (new upload = new id), but only the logged-in browser may keep them
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
