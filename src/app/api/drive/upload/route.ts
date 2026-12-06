import { getSessionUser } from "@/lib/session";
import { z } from "@/lib/zod-it";
import { failure, json } from "@/server/files/http";
import { parseStorageIdParam } from "@/server/files/paths";
import { createUpload } from "@/server/files/uploads";

const initSchema = z.object({
  storage: z.string(),
  dir: z.string().max(1024),
  name: z.string().min(1, "Nome del file mancante").max(1024),
  size: z.number().int("Dimensione non valida").min(0, "Dimensione non valida"),
});

/** `POST /api/drive/upload` `{storage, dir, name, size}` → `{uploadId, chunkSize, totalChunks, name}`. Session required. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return json(401, { error: "Non autenticato" });
  try {
    const parsed = initSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json(400, { error: parsed.error.issues[0]?.message ?? "Richiesta non valida" });
    const { storage, dir, name, size } = parsed.data;
    return json(200, await createUpload({ storage: parseStorageIdParam(storage), dir, name, size }, user.id));
  } catch (e) {
    return failure(e, "drive/upload");
  }
}
