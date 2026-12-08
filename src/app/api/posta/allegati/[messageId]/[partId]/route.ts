import { Readable } from "node:stream";
import { contentDisposition, DOWNLOAD_HEADERS } from "@/server/files/http";
import { openAttachment } from "@/server/mail/attachments";
import { withMailUser } from "../../../messaggi/http";

/** The only types a browser may show: never HTML, SVG or XML, which can run script. */
const INLINE = new Set(["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"]);
/** The browser's PDF viewer does not start under `sandbox`. */
const PDF_CSP = "default-src 'none'; object-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'";
const SAFE_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;

/** One attachment, streamed from the mail server. A download, unless `?inline=1` on an image or PDF. */
export async function GET(req: Request, { params }: { params: Promise<{ messageId: string; partId: string }> }) {
  const { messageId, partId } = await params;
  return withMailUser(async (db, user) => {
    const file = await openAttachment(db, user, messageId, partId);
    const inline = new URL(req.url).searchParams.get("inline") === "1" && INLINE.has(file.mime);
    // anything a browser might render is sent as plain bytes
    const risky = !SAFE_TYPE.test(file.mime) || /html|xml|svg|javascript|ecmascript/.test(file.mime);
    return new Response(Readable.toWeb(file.stream) as ReadableStream<Uint8Array>, {
      headers: {
        ...DOWNLOAD_HEADERS,
        ...(inline && file.mime === "application/pdf" ? { "Content-Security-Policy": PDF_CSP } : {}),
        "Content-Type": risky ? "application/octet-stream" : file.mime,
        "Content-Disposition": contentDisposition(file.filename, inline),
      },
    });
  });
}
