// Public downloads of a share (`/api/t/<token>/file` and `/zip`): access checks, path checks,
// Range, the download record and the notification to the sender. The route files are thin wrappers.
import { Readable } from "node:stream";
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { fileShare, fileShareDownload, fileShareRecipient } from "@/db/schema";
import type { Deps } from "@/server/deps";
import notifyText from "@/i18n/messages/notify-text";
import { tFor } from "@/i18n/translate";
import { UserError } from "@/server/errors";
import { isPathShared, readCookie, unlockCookieName, verifyUnlockCookie } from "./shares-access";
import { resolveShareToken, type FileShare, type FileShareRecipient } from "./shares";
import { DriveNotFoundError, getDriver, normalizeDrivePath } from "./storage";
import type { ByteRange } from "./types";
import { zipStream } from "./zip";

/** What a public download route knows about the request. */
export type ShareRequestInfo = {
  method: string;
  /** `Range` header. */
  range: string | null;
  /** `Cookie` header (the password unlock cookie). */
  cookie: string | null;
  ip: string | null;
  userAgent: string | null;
  /** Aborted when the client disconnects: the storage stream is closed. */
  signal?: AbortSignal;
};

export type ShareAccess =
  | { ok: true; share: FileShare; recipient: FileShareRecipient | null }
  | { ok: false; status: number; error: string; passwordRequired?: boolean };

const NO_STORE = { "Cache-Control": "no-store" } as const;
// i18n: customer-facing (public download endpoint: error texts go to the link recipient, in Italian)
const fail = (status: number, error: string, extra: Record<string, string> = {}) =>
  Response.json({ error }, { status, headers: { ...NO_STORE, ...extra } });

/** Token → usable share (and password unlocked when it has one), or the HTTP answer to give. */
// i18n: customer-facing (messages for the link recipient)
export function checkShareAccess(db: Db, token: string, cookie: string | null, now: Date): ShareAccess {
  const r = resolveShareToken(db, token, now);
  if (!r.ok) {
    return r.reason === "non_trovato"
      ? { ok: false, status: 404, error: "Link non trovato" }
      : r.reason === "revocato"
        ? { ok: false, status: 410, error: "Questo link non è più attivo" }
        : r.reason === "scaduto"
          ? { ok: false, status: 410, error: "Questo link è scaduto" }
          : { ok: false, status: 410, error: "I file non sono più disponibili" };
  }
  if (r.share.passwordHash && !verifyUnlockCookie(readCookie(cookie, unlockCookieName(r.share.id)), r.share.id, now)) {
    return { ok: false, status: 401, error: "Serve la password: apri il link nel browser e inseriscila", passwordRequired: true };
  }
  return { ok: true, share: r.share, recipient: r.recipient };
}

// ---------------------------------------------------------------------------------------------
// Range
// ---------------------------------------------------------------------------------------------

export type RangeResult = { kind: "none" } | { kind: "range"; range: ByteRange } | { kind: "invalid" };

/** One `bytes=a-b` / `bytes=a-` / `bytes=-n` range; several ranges are ignored (full file). */
export function parseRange(header: string | null, size: number): RangeResult {
  if (!header) return { kind: "none" };
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return { kind: "none" };
  if (size <= 0) return { kind: "invalid" };
  let start: number;
  let end: number;
  if (m[1] === "") {
    const n = Number(m[2]);
    if (n === 0) return { kind: "invalid" };
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || start >= size || end < start) return { kind: "invalid" };
  return { kind: "range", range: { start, end } };
}

// ---------------------------------------------------------------------------------------------
// Headers
// ---------------------------------------------------------------------------------------------

/** `attachment` with an ASCII fallback and the real name in `filename*` (RFC 6266 / 5987). */
export function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\%;]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** Types a browser could run are served as plain bytes (they are attachments anyway). */
function safeContentType(mime: string | null): string {
  return !mime || /html|xml|javascript|svg/i.test(mime) ? "application/octet-stream" : mime;
}

const baseHeaders = () => ({
  ...NO_STORE,
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
});

function toWeb(stream: Readable, signal?: AbortSignal): ReadableStream<Uint8Array> {
  if (signal) {
    if (signal.aborted) stream.destroy();
    else signal.addEventListener("abort", () => stream.destroy(), { once: true });
  }
  return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
}

// ---------------------------------------------------------------------------------------------
// Download record and notification
// ---------------------------------------------------------------------------------------------

const GENERIC_NOTIFY_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Records a download: the history row, the counters and, when due, the notification to the sender:
 * the first download of each recipient, and for the generic link at most one per hour. Notifying
 * can never fail the download (fire and forget, errors are only logged).
 */
export function recordShareDownload(
  db: Db,
  deps: Deps,
  share: FileShare,
  recipient: FileShareRecipient | null,
  /** `label` is the Italian wording; `labelKey` names the generic cases so the sender reads them in their language. */
  what: { path: string | null; label: string; labelKey?: "all" | "many" },
  req: { ip: string | null; userAgent: string | null },
): void {
  const now = deps.now();
  let notifyNow = false;
  try {
    db.transaction((tx) => {
      tx.insert(fileShareDownload)
        .values({
          id: crypto.randomUUID(),
          shareId: share.id,
          recipientId: recipient?.id ?? null,
          path: what.path,
          at: now,
          ip: req.ip,
          userAgent: req.userAgent?.slice(0, 300) ?? null,
        })
        .run();
      tx.update(fileShare)
        .set({ downloadCount: sql`${fileShare.downloadCount} + 1`, lastDownloadAt: now })
        .where(eq(fileShare.id, share.id))
        .run();
      if (recipient) {
        const cur = tx.select().from(fileShareRecipient).where(eq(fileShareRecipient.id, recipient.id)).get();
        const first = !!cur && !cur.firstDownloadAt;
        tx.update(fileShareRecipient)
          .set({ downloadCount: sql`${fileShareRecipient.downloadCount} + 1`, ...(first ? { firstDownloadAt: now } : {}) })
          .where(eq(fileShareRecipient.id, recipient.id))
          .run();
        notifyNow = first && share.notifyOnDownload;
      } else if (share.notifyOnDownload) {
        const cur = tx.select({ at: fileShare.lastNotifiedAt }).from(fileShare).where(eq(fileShare.id, share.id)).get();
        if (!cur?.at || now.getTime() - cur.at.getTime() >= GENERIC_NOTIFY_INTERVAL_MS) {
          tx.update(fileShare).set({ lastNotifiedAt: now }).where(eq(fileShare.id, share.id)).run();
          notifyNow = true;
        }
      }
    });
  } catch (e) {
    console.error("[shares] registrazione download non riuscita", e instanceof Error ? e.message : e);
    return;
  }
  if (!notifyNow) return;
  try {
    deps
      .notify({
        userIds: [share.createdById],
        text: (locale) => {
          const t = tFor(notifyText, locale);
          return {
            title: t("share.title", { title: share.title }),
            body: recipient?.email
              ? what.labelKey
                ? t(what.labelKey === "all" ? "share.namedAll" : "share.namedMany", { who: recipient.email })
                : t("share.body", { who: recipient.email, what: what.label })
              : what.labelKey
                ? t(what.labelKey === "all" ? "share.anonymousAll" : "share.anonymousMany")
                : t("share.anonymousFile", { what: what.label }),
          };
        },
        url: `/file/condivisioni/${share.id}`,
        tag: `share-download-${share.id}-${recipient?.id ?? "link"}`,
      })
      .catch((e) => console.error("[shares] notifica download non riuscita", e instanceof Error ? e.message : e));
  } catch (e) {
    console.error("[shares] notifica download non riuscita", e instanceof Error ? e.message : e);
  }
}

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** Normalizes a client-sent path; null when it is not a path this share serves. */
function sharedPathOrNull(share: FileShare, raw: string): string | null {
  let p: string;
  try {
    p = normalizeDrivePath(raw);
  } catch {
    return null;
  }
  return isPathShared(share.paths, p) ? p : null;
}

// ---------------------------------------------------------------------------------------------
// One file
// ---------------------------------------------------------------------------------------------

/**
 * `GET|HEAD /api/t/<token>/file?path=`: serves one file of the share (Range supported). Only a
 * path equal to a shared one or inside it is served. A `GET` that starts at byte 0 and covers the
 * whole file counts as a download; `HEAD` and later ranges (resumes, players) never do.
 */
export async function serveShareFile(
  db: Db,
  deps: Deps,
  token: string,
  rawPath: string | null,
  req: ShareRequestInfo,
): Promise<Response> {
  const access = checkShareAccess(db, token, req.cookie, deps.now());
  if (!access.ok) return fail(access.status, access.error);
  const { share, recipient } = access;
  const p = rawPath ? sharedPathOrNull(share, rawPath) : null;
  if (!p) return fail(404, "File non trovato");

  try {
    const driver = getDriver(share.storage);
    const entry = await driver.stat(p);
    if (!entry) return fail(404, "File non trovato");
    if (entry.type !== "file") return fail(400, "È una cartella: scaricala come ZIP");

    const size = entry.size;
    const range = size == null ? ({ kind: "none" } as RangeResult) : parseRange(req.range, size);
    if (range.kind === "invalid") return fail(416, "Intervallo non valido", { "Content-Range": `bytes */${size}` });

    const headers: Record<string, string> = {
      ...baseHeaders(),
      "Content-Type": safeContentType(entry.mime),
      "Content-Disposition": contentDisposition(entry.name || baseName(p)),
      "Accept-Ranges": "bytes",
    };
    const partial = range.kind === "range" ? range.range : undefined;
    if (partial && size != null) {
      headers["Content-Range"] = `bytes ${partial.start}-${partial.end}/${size}`;
      headers["Content-Length"] = String(partial.end - partial.start + 1);
    } else if (size != null) {
      headers["Content-Length"] = String(size);
    }
    const status = partial ? 206 : 200;
    if (req.method === "HEAD") return new Response(null, { status, headers });

    const stream = await driver.read(p, partial);
    const wholeFile = !partial || (size != null && partial.start === 0 && partial.end >= size - 1);
    if (req.method === "GET" && wholeFile) {
      recordShareDownload(db, deps, share, recipient, { path: p, label: entry.name || baseName(p) }, req);
    }
    return new Response(toWeb(stream, req.signal), { status, headers });
  } catch (e) {
    if (e instanceof DriveNotFoundError) return fail(404, "File non trovato");
    console.error("[shares] download non riuscito", e instanceof Error ? e.message : e);
    return fail(e instanceof UserError ? 503 : 500, e instanceof UserError ? e.message : "Download non riuscito: riprova tra poco");
  }
}

// ---------------------------------------------------------------------------------------------
// Zip
// ---------------------------------------------------------------------------------------------

function zipName(title: string): string {
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${clean || "file"}.zip`;
}

/**
 * `GET|HEAD /api/t/<token>/zip`: everything shared as one streamed ZIP, or only `rawPaths` (items
 * inside the share, e.g. one of its folders). One download per request.
 */
export async function serveShareZip(
  db: Db,
  deps: Deps,
  token: string,
  rawPaths: string[],
  req: ShareRequestInfo,
): Promise<Response> {
  const access = checkShareAccess(db, token, req.cookie, deps.now());
  if (!access.ok) return fail(access.status, access.error);
  const { share, recipient } = access;
  const wanted = rawPaths.length > 0 ? rawPaths.map((r) => sharedPathOrNull(share, r)) : share.paths.map((p) => p as string | null);
  if (wanted.length > 200 || wanted.some((p) => p === null)) return fail(404, "File non trovato");
  const paths = [...new Set(wanted as string[])];

  try {
    const driver = getDriver(share.storage);
    const present: string[] = [];
    for (const p of paths) if (await driver.stat(p)) present.push(p);
    if (present.length === 0) return fail(404, "File non trovato");

    const headers = {
      ...baseHeaders(),
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(zipName(rawPaths.length === 1 ? baseName(present[0]) : share.title)),
    };
    if (req.method === "HEAD") return new Response(null, { status: 200, headers });

    const stream = zipStream(driver, present);
    recordShareDownload(
      db,
      deps,
      share,
      recipient,
      // i18n: data (Italian wording kept for `label`; the notification uses `labelKey`)
      rawPaths.length === 0 ? { path: null, label: "tutti i file", labelKey: "all" as const } : { path: present.length === 1 ? present[0] : null, label: present.length === 1 ? baseName(present[0]) : "più elementi", ...(present.length === 1 ? {} : { labelKey: "many" as const }) },
      req,
    );
    return new Response(toWeb(stream, req.signal), { status: 200, headers });
  } catch (e) {
    if (e instanceof DriveNotFoundError) return fail(404, "File non trovato");
    console.error("[shares] zip non riuscito", e instanceof Error ? e.message : e);
    return fail(e instanceof UserError ? 503 : 500, e instanceof UserError ? e.message : "Download non riuscito: riprova tra poco");
  }
}
