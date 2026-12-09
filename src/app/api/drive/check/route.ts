import filesApi from "@/i18n/messages/files-api";
import { getSessionUser } from "@/lib/session";
import { failure, json, requestLocale, requestT } from "@/server/files/http";
import { parseStorageIdParam } from "@/server/files/paths";
import { configuredStorages, getDriver } from "@/server/files/storage";

/** `GET /api/drive/check?storage=` → `{ok:true}` or `{ok:false, error}` (not configured, unreachable, bad credentials). */
export async function GET(req: Request) {
  const t = await requestT(filesApi);
  if (!(await getSessionUser())) return json(401, { error: t("auth") });
  try {
    const id = parseStorageIdParam(new URL(req.url).searchParams.get("storage"));
    if (!configuredStorages().find((s) => s.id === id)?.configured) return json(200, { ok: false, error: t("notConfigured") });
    return json(200, await getDriver(id).check(await requestLocale()));
  } catch (e) {
    return failure(e, "drive/check");
  }
}
