import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import { readLimitedFormData } from "@/server/body-limit";
import { json } from "@/server/files/http";
import { assertEditable, attachmentsLimitBytes, findDraft } from "@/server/mail/drafts";
import { saveUpload } from "@/server/mail/uploads";
import { draftRequestFailure, sameOrigin } from "./http";

/**
 * `POST /api/posta/bozze/[id]/allegati` (multipart, field `file`) →
 * `{ ok: true, attachment, attachments, version }`. Session, access to the draft's mailbox and an
 * editable draft required. The draft's version changes: the editor must adopt the new one.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return json(401, { ok: false, error: "Non autenticato" });
  if (!sameOrigin(req)) return json(403, { ok: false, error: "Richiesta non valida" });
  const { id } = await params;
  const db = getDb();
  try {
    // checked before the body is read
    assertEditable(findDraft(db, user, id));
    const limit = attachmentsLimitBytes(db);
    const form = await readLimitedFormData(req, limit + 512 * 1024);
    if (!form.ok) {
      return form.status === 413
        ? json(413, { ok: false, error: `File troppo grande: gli allegati arrivano al massimo a ${limit / (1024 * 1024)} MB` })
        : json(400, { ok: false, error: "Caricamento non riuscito: il file non è arrivato per intero. Riprova." });
    }
    const file = form.data.get("file");
    if (!(file instanceof File)) return json(400, { ok: false, error: "Richiesta non valida" });
    const saved = await saveUpload(db, user, id, { name: file.name, data: Buffer.from(await file.arrayBuffer()) });
    return json(200, { ok: true, ...saved });
  } catch (e) {
    return draftRequestFailure(e);
  }
}
