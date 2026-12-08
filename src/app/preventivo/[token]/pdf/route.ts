import { getDb } from "@/db/client";
import { clientIp } from "@/lib/client-ip";
import { getSessionUser } from "@/lib/session";
import { renderQuotePdf } from "@/pdf/quote";
import { getDeps, requirePublicBaseUrl } from "@/server/deps";
import { jsonError } from "@/server/pdf-response";
import { quotePdfFilename } from "@/server/quote";
import { loadQuotePdfData, quoteLinkByToken, recordQuoteOpen } from "@/server/quote-link";
import { job } from "@/db/schema";
import { eq } from "drizzle-orm";

export const runtime = "nodejs";

const HEADERS = {
  "Content-Type": "application/pdf",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Cache-Control": "no-store",
};

/**
 * GET /preventivo-<token>/pdf: the quote PDF of that version (public, the token is the access).
 * A download counts as an open of the link (staff, bots and repeats are filtered). HEAD never does.
 */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = getDb();
  const link = quoteLinkByToken(db, token);
  if (!link) return jsonError(404, "Preventivo non trovato");
  const code = db.select({ code: job.code }).from(job).where(eq(job.id, link.jobId)).get()?.code ?? "preventivo";
  const staff = !!(await getSessionUser().catch(() => null));
  recordQuoteOpen(
    db,
    token,
    { ip: clientIp(req.headers), userAgent: req.headers.get("user-agent"), staff },
    { kind: "pdf", source: "preventivo" },
    getDeps(),
  );
  try {
    const buf = await renderQuotePdf(loadQuotePdfData(db, link.id, requirePublicBaseUrl())!);
    return new Response(new Uint8Array(buf), {
      headers: {
        ...HEADERS,
        "Content-Length": String(buf.length),
        "Content-Disposition": `inline; filename="${quotePdfFilename(code, link.version)}"`,
      },
    });
  } catch (e) {
    console.error("[preventivo] pdf", e);
    return jsonError(500, "Generazione del PDF non riuscita");
  }
}

export async function HEAD(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const link = quoteLinkByToken(getDb(), (await params).token);
  return link ? new Response(null, { headers: HEADERS }) : jsonError(404, "Preventivo non trovato");
}
