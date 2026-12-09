import filesApi from "@/i18n/messages/files-api";
import { getSessionUser } from "@/lib/session";
import { z } from "@/lib/zod-it";
import { failure, json, requestT } from "@/server/files/http";
import { parseStorageIdParam } from "@/server/files/paths";
import { createUpload } from "@/server/files/uploads";

/** `POST /api/drive/upload` `{storage, dir, name, size}` → `{uploadId, chunkSize, totalChunks, name}`. Session required. */
export async function POST(req: Request) {
  const t = await requestT(filesApi);
  const user = await getSessionUser();
  if (!user) return json(401, { error: t("auth") });
  const initSchema = z.object({
    storage: z.string(),
    dir: z.string().max(1024),
    name: z.string().min(1, t("nameMissing")).max(1024),
    size: z.number().int(t("sizeInvalid")).min(0, t("sizeInvalid")),
  });
  try {
    const parsed = initSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json(400, { error: parsed.error.issues[0]?.message ?? t("badRequest") });
    const { storage, dir, name, size } = parsed.data;
    return json(200, await createUpload({ storage: parseStorageIdParam(storage), dir, name, size }, user.id));
  } catch (e) {
    return failure(e, "drive/upload");
  }
}
