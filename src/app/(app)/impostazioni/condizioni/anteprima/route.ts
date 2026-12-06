import { z } from "zod";
import { getDb } from "@/db/client";
import { CONDITIONS_MAX } from "@/domain/settings-validation";
import { requireAdmin } from "@/lib/session";
import { renderConditionsPreview } from "@/pdf/conditions-preview";
import { readLimitedFormData } from "@/server/body-limit";
import { publicBaseUrl } from "@/server/deps";
import { jsonError, renderPdf } from "@/server/pdf-response";

export const runtime = "nodejs";

/**
 * Body cap. The editor posts multipart (no percent-encoding): 20,000 UTF-16 units are at most
 * 60,000 UTF-8 bytes, plus well under 1 KB of part headers and the other fields.
 */
const PREVIEW_BODY_MAX = 64 * 1024;

const form = z.object({
  workspace: z.enum(["web", "mkt"]),
  // browsers submit textarea line breaks as CRLF: count them as typed in the editor
  text: z
    .string()
    .transform((t) => t.replace(/\r\n?/g, "\n"))
    .pipe(z.string().max(CONDITIONS_MAX)),
});

/**
 * POST (form) → sample project sheet with the posted, unsaved conditions text, marked "ANTEPRIMA".
 * Admin only; a POST body keeps the long text out of URLs and logs.
 */
export async function POST(req: Request) {
  await requireAdmin(); // 403 for operators (authInterrupts), login redirect without a session
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin && origin !== publicBaseUrl()) {
    return jsonError(403, "Origine non consentita");
  }
  // refused before the body is buffered: a declared or streamed size over the cap is a 413
  const body = await readLimitedFormData(req, PREVIEW_BODY_MAX);
  if (!body.ok) return body.status === 413 ? jsonError(413, "Testo troppo lungo") : jsonError(400, "Richiesta non valida");
  const parsed = form.safeParse(Object.fromEntries(body.data));
  if (!parsed.success) return jsonError(422, parsed.error.issues[0]?.message ?? "Dati non validi");
  return renderPdf(
    () => renderConditionsPreview(getDb(), parsed.data, publicBaseUrl()),
    `anteprima-condizioni-${parsed.data.workspace}.pdf`,
    "conditions-preview",
  );
}
