import filesApi from "@/i18n/messages/files-api";
import { getSessionUser } from "@/lib/session";
import { failure, json, requestT } from "@/server/files/http";
import { UserError } from "@/server/errors";
import { cancelUpload, expectedPieceSize, receiveChunk } from "@/server/files/uploads";

/**
 * `PUT /api/drive/upload/<id>?index=<n>`: piece `n` (binary body, exactly `chunkSize` bytes, the last
 * one the rest) → `{received, total}`. Pieces can arrive in any order and be sent again. Session required.
 */
export async function PUT(req: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  const t = await requestT(filesApi);
  const user = await getSessionUser();
  if (!user) return json(401, { error: t("auth") });
  try {
    const { uploadId } = await params;
    const raw = new URL(req.url).searchParams.get("index") ?? "";
    if (!/^\d{1,9}$/.test(raw)) throw new UserError(t("pieceIndex"));
    const index = Number(raw);
    const expected = expectedPieceSize(uploadId, user.id, index);
    // a wrong declared length is refused before reading a byte; a chunked body is counted while read
    const declared = req.headers.get("content-length");
    if (declared !== null && Number(declared) !== expected) throw new UserError(t("pieceSize"));
    return json(200, await receiveChunk(uploadId, user.id, index, req.body));
  } catch (e) {
    return failure(e, "drive/upload");
  }
}

/** `DELETE /api/drive/upload/<id>`: cancels the upload and removes what was received. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  const t = await requestT(filesApi);
  const user = await getSessionUser();
  if (!user) return json(401, { error: t("auth") });
  try {
    await cancelUpload((await params).uploadId, user.id);
    return json(200, { ok: true });
  } catch (e) {
    return failure(e, "drive/upload");
  }
}
