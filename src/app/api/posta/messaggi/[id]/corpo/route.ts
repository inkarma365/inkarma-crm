import { getMessageBody } from "@/server/mail/body";
import { withMailUser } from "../../http";

const csp = (images: boolean) =>
  [
    "default-src 'none'",
    `img-src 'self' data:${images ? " https:" : ""}`,
    "style-src 'unsafe-inline'",
    "font-src data:",
    "frame-ancestors 'self'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

/**
 * The sanitized message as an HTML document for the reader's sandboxed iframe. `?immagini=1` loads
 * remote images; without the parameter the sender's preference decides.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMailUser(async (db, user) => {
    const wanted = new URL(req.url).searchParams.get("immagini");
    const body = await getMessageBody(db, user, id, { images: wanted === null ? undefined : wanted === "1" });
    return new Response(body.html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": csp(body.images),
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "private, no-store",
        "X-Immagini-Bloccate": String(body.blockedImages),
      },
    });
  });
}
