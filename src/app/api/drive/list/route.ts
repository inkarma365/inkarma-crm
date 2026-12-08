import filesApi from "@/i18n/messages/files-api";
import { getSessionUser } from "@/lib/session";
import { failure, json, requestT } from "@/server/files/http";
import { normalizeDrivePath, parseStorageIdParam } from "@/server/files/paths";
import { getDriver } from "@/server/files/storage";

/** `GET /api/drive/list?storage=&path=` → `{entries, space}` (folders first). Session required. */
export async function GET(req: Request) {
  const t = await requestT(filesApi);
  if (!(await getSessionUser())) return json(401, { error: t("auth") });
  try {
    const q = new URL(req.url).searchParams;
    const driver = getDriver(parseStorageIdParam(q.get("storage")));
    const dir = normalizeDrivePath(q.get("path") ?? "");
    const [entries, space] = await Promise.all([
      driver.list(dir),
      driver.space().catch(() => ({ usedBytes: null, freeBytes: null })),
    ]);
    entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, "it") : a.type === "dir" ? -1 : 1));
    return json(200, { path: dir, entries, space });
  } catch (e) {
    return failure(e, "drive/list");
  }
}
