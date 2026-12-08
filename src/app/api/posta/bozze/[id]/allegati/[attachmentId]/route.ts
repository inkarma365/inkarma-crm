import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import { json } from "@/server/files/http";
import { removeDraftAttachment } from "@/server/mail/uploads";
import { draftRequestFailure, sameOrigin } from "../http";

/** `DELETE /api/posta/bozze/[id]/allegati/[attachmentId]` → `{ ok: true, attachments, version }`. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string; attachmentId: string }> }) {
  const user = await getSessionUser();
  if (!user) return json(401, { ok: false, error: "Non autenticato" });
  if (!sameOrigin(req)) return json(403, { ok: false, error: "Richiesta non valida" });
  const { id, attachmentId } = await params;
  try {
    return json(200, { ok: true, ...(await removeDraftAttachment(getDb(), user, id, attachmentId)) });
  } catch (e) {
    return draftRequestFailure(e);
  }
}
