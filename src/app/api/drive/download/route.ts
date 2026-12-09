import { Readable } from "node:stream";
import filesApi from "@/i18n/messages/files-api";
import { getSessionUser } from "@/lib/session";
import { UserError } from "@/server/errors";
import { canInline, contentDisposition, DOWNLOAD_HEADERS, failure, json, parseRange, requestT } from "@/server/files/http";
import { DriveNotFoundError, normalizeDrivePath, parseStorageIdParam } from "@/server/files/paths";
import { getDriver } from "@/server/files/storage";

/**
 * `GET /api/drive/download?storage=&path=[&inline=1]`: one file, with HTTP Range (resumable, video
 * seeking). Always an attachment unless `inline=1` and the type is safe to show; stored files never
 * run (nosniff + sandboxed CSP). Session required.
 */
async function serve(req: Request, head: boolean): Promise<Response> {
  const t = await requestT(filesApi);
  if (!(await getSessionUser())) return json(401, { error: t("auth") });
  try {
    const q = new URL(req.url).searchParams;
    const driver = getDriver(parseStorageIdParam(q.get("storage")));
    const p = normalizeDrivePath(q.get("path") ?? "");
    const entry = await driver.stat(p);
    if (!entry) throw new DriveNotFoundError();
    if (entry.type !== "file") throw new UserError(t("folderDownload"));
    const size = entry.size ?? 0;
    const mime = entry.mime ?? "application/octet-stream";
    const headers: Record<string, string> = {
      ...DOWNLOAD_HEADERS,
      "Content-Type": mime,
      "Content-Disposition": contentDisposition(entry.name, q.get("inline") === "1" && canInline(mime)),
      "Accept-Ranges": "bytes",
    };
    if (entry.modifiedAt) headers["Last-Modified"] = entry.modifiedAt.toUTCString();

    // If-Range is not validated: when it is there the whole file is sent, which is always correct
    const range = req.headers.has("if-range") ? null : parseRange(req.headers.get("range"), size);
    if (range === "unsatisfiable") {
      return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
    }
    if (range) {
      headers["Content-Range"] = `bytes ${range.start}-${range.end}/${size}`;
      headers["Content-Length"] = String(range.end - range.start + 1);
    } else {
      headers["Content-Length"] = String(size);
    }
    const status = range ? 206 : 200;
    if (head || size === 0) return new Response(null, { status, headers });
    const stream = await driver.read(p, range ?? undefined);
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers });
  } catch (e) {
    return failure(e, "drive/download");
  }
}

export const GET = (req: Request) => serve(req, false);
export const HEAD = (req: Request) => serve(req, true);
