import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { job, quoteLink } from "@/db/schema";
import { getSessionUser } from "@/lib/session";
import { renderQuotePdf } from "@/pdf/quote";
import { requirePublicBaseUrl } from "@/server/deps";
import { jsonError, renderPdf } from "@/server/pdf-response";
import { quotePdfFilename } from "@/server/quote";
import { loadQuotePdfData } from "@/server/quote-link";

export const runtime = "nodejs";

/**
 * GET /api/jobs/<id>/quote/pdf?version=<n> → the quote PDF, inline (default: the current version).
 * Session required. It never counts as an open of the customer link.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getSessionUser())) return jsonError(401, "Non autenticato");
  const { id } = await params;
  const db = getDb();
  const row = db.select({ code: job.code, version: job.quoteVersion }).from(job).where(eq(job.id, id)).get();
  if (!row) return jsonError(404, "Progetto non trovato");
  const raw = new URL(req.url).searchParams.get("version");
  const version = raw === null ? row.version : /^\d{1,9}$/.test(raw) ? Number(raw) : 0;
  const link = version > 0 ? db.select({ id: quoteLink.id }).from(quoteLink).where(and(eq(quoteLink.jobId, id), eq(quoteLink.version, version))).get() : null;
  if (!link) return jsonError(404, "Preventivo non trovato");
  return renderPdf(
    async () => renderQuotePdf(loadQuotePdfData(db, link.id, requirePublicBaseUrl())!),
    quotePdfFilename(row.code, version),
    "quote-pdf",
  );
}
