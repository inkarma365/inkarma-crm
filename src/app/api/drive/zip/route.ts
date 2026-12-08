import { Readable } from "node:stream";
import { zipFileName } from "@/domain/drive-zip-name";
import filesApi from "@/i18n/messages/files-api";
import { getSessionUser } from "@/lib/session";
import { UserError } from "@/server/errors";
import { contentDisposition, DOWNLOAD_HEADERS, failure, json, requestT } from "@/server/files/http";
import { baseName, DriveNotFoundError, normalizeDrivePath, parseStorageIdParam } from "@/server/files/paths";
import { getDriver } from "@/server/files/storage";
import { zipStream } from "@/server/files/zip";

/** Same cap as a drive selection (src/server/files/drive.ts): a POST body has no URL-length limit. */
const MAX_PATHS = 5000;

/** Validates the request and streams the ZIP (shared by GET and POST). */
async function zipResponse(storageParam: string | null, raw: string[]): Promise<Response> {
  const t = await requestT(filesApi);
  const driver = getDriver(parseStorageIdParam(storageParam));
  if (raw.length === 0) throw new UserError(t("nothingSelected"));
  if (raw.length > MAX_PATHS) throw new UserError(t("tooMany"));
  const paths = [...new Set(raw.map(normalizeDrivePath))];
  // the root is allowed: a zip of everything
  for (const p of paths) {
    if (p !== "" && !(await driver.stat(p))) throw new DriveNotFoundError(t("missing", { name: baseName(p) }));
  }
  const name = zipFileName(driver.id, paths);
  return new Response(Readable.toWeb(zipStream(driver, paths)) as ReadableStream<Uint8Array>, {
    headers: { ...DOWNLOAD_HEADERS, "Content-Type": "application/zip", "Content-Disposition": contentDisposition(name) },
  });
}

/**
 * `GET /api/drive/zip?storage=&path=<p>&path=<p2>`: files and folders (recursive) as one ZIP built
 * while it is sent (no temporary file, no length: the browser shows no percentage). Session required.
 */
export async function GET(req: Request) {
  const t = await requestT(filesApi);
  if (!(await getSessionUser())) return json(401, { error: t("auth") });
  try {
    const q = new URL(req.url).searchParams;
    return await zipResponse(q.get("storage"), q.getAll("path"));
  } catch (e) {
    return failure(e, "drive/zip");
  }
}

/**
 * Is this form post from the CRM itself? The Origin's host must be the host the request was sent to
 * (behind nginx `req.url` may carry the internal address, so the Host / X-Forwarded-Host headers are
 * compared, as in /api/customer-documents); Sec-Fetch-Site, when sent, must say same-origin.
 */
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (origin !== null) {
    try {
      if (new URL(origin).host !== (req.headers.get("x-forwarded-host") ?? req.headers.get("host"))) return false;
    } catch {
      return false;
    }
  }
  const site = req.headers.get("sec-fetch-site");
  return site === null || site === "same-origin" || site === "none";
}

/**
 * `POST /api/drive/zip` (form body: `storage` and repeated `path`): same as GET without the URL-length
 * limit. Submitted by a hidden HTML form so the browser streams the download itself. Session and
 * same-origin required (a cross-site form must not be able to start a download).
 */
export async function POST(req: Request) {
  const t = await requestT(filesApi);
  if (!(await getSessionUser())) return json(401, { error: t("auth") });
  if (!sameOrigin(req)) return json(403, { error: t("sameSite") });
  try {
    const type = req.headers.get("content-type") ?? "";
    if (!/^(application\/x-www-form-urlencoded|multipart\/form-data)\b/i.test(type)) throw new UserError(t("badRequest"));
    const form = await req.formData().catch(() => {
      throw new UserError(t("badRequest"));
    });
    const storage = form.get("storage");
    const raw = form.getAll("path").filter((v): v is string => typeof v === "string");
    return await zipResponse(typeof storage === "string" ? storage : null, raw);
  } catch (e) {
    return failure(e, "drive/zip");
  }
}
