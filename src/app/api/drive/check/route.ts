import { getSessionUser } from "@/lib/session";
import { failure, json } from "@/server/files/http";
import { parseStorageIdParam } from "@/server/files/paths";
import { configuredStorages, getDriver } from "@/server/files/storage";

/** `GET /api/drive/check?storage=` → `{ok:true}` or `{ok:false, error}` (not configured, unreachable, bad credentials). */
export async function GET(req: Request) {
  if (!(await getSessionUser())) return json(401, { error: "Non autenticato" });
  try {
    const id = parseStorageIdParam(new URL(req.url).searchParams.get("storage"));
    if (!configuredStorages().find((s) => s.id === id)?.configured) return json(200, { ok: false, error: "Non configurato" });
    return json(200, await getDriver(id).check());
  } catch (e) {
    return failure(e, "drive/check");
  }
}
