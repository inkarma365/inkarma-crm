import { getSessionUser } from "@/lib/session";
import { failure, json } from "@/server/files/http";
import { completeUpload } from "@/server/files/uploads";

/** `POST /api/drive/upload/<id>/complete` → `{path, name}`: copies the pieces into the storage (free name). Session required. */
export async function POST(_req: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  const user = await getSessionUser();
  if (!user) return json(401, { error: "Non autenticato" });
  try {
    return json(200, await completeUpload((await params).uploadId, user.id));
  } catch (e) {
    return failure(e, "drive/upload");
  }
}
