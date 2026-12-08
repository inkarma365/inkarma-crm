import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { job } from "@/db/schema";
import { parseCopies } from "@/domain/documents";
import { getSessionUser } from "@/lib/session";
import { renderReceipt } from "@/pdf/receipt";
import { jsonError, renderPdf } from "@/server/pdf-response";
import { getT } from "@/i18n/server";
import jobsActions from "@/i18n/messages/jobs-actions";

export const runtime = "nodejs";

/** GET /api/jobs/<id>/receipt?copie=entrambe|cliente|laboratorio → A4 project sheet, inline. Session required. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const t = await getT(jobsActions);
  if (!(await getSessionUser())) return jsonError(401, t("route.unauthorized"));
  const { id } = await params;
  const db = getDb();
  const row = db.select({ code: job.code }).from(job).where(eq(job.id, id)).get();
  if (!row) return jsonError(404, t("route.jobNotFound"));
  const copies = parseCopies(new URL(req.url).searchParams.get("copie"));
  return renderPdf(() => renderReceipt(db, id, { copies }), `scheda-${row.code}.pdf`, "receipt");
}
