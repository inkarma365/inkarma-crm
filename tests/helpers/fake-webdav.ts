// A small WebDAV server for the tests (no network beyond 127.0.0.1): PROPFIND, GET (+Range), PUT,
// MKCOL, MOVE and DELETE on a temporary folder, with Basic auth. Agent F1.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";

export type FakeWebDavOptions = {
  user?: string;
  pass?: string;
  /** Path of the server before the folders (like https://host/dav). Default "". */
  basePath?: string;
  /** XML namespace prefix of the answers: "D" (D:), "d" (d:) or "" (default namespace). */
  prefix?: "D" | "d" | "";
  /** Answers GET with the whole file and 200 even when Range is sent. */
  ignoreRange?: boolean;
  /** Extra hrefs appended to every PROPFIND answer (to check that outsiders are dropped). */
  extraHrefs?: string[];
  /** Quota numbers answered for the PROPFIND of the base (RFC 4331). */
  quota?: { used: number; available: number };
};

export type FakeWebDav = {
  url: string;
  user: string;
  pass: string;
  /** Folder served as the server's root (the base path points here). */
  dir: string;
  requests: { method: string; path: string }[];
  close(): Promise<void>;
};

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function startFakeWebDav(opts: FakeWebDavOptions = {}): Promise<FakeWebDav> {
  const user = opts.user ?? "tester";
  const pass = opts.pass ?? "s3cret-pass";
  const base = (opts.basePath ?? "").replace(/\/+$/, "");
  const dir = await mkdtemp(path.join(tmpdir(), "fake-webdav-"));
  const requests: { method: string; path: string }[] = [];
  const p = opts.prefix ?? "D";
  const t = (name: string) => (p ? `${p}:${name}` : name);
  const xmlns = p ? `xmlns:${p}="DAV:"` : `xmlns="DAV:"`;

  /** Server path (maybe encoded) → absolute file path inside `dir`, or null when it leaves it. */
  function fsPath(urlPath: string): string | null {
    let pathname = urlPath.split("?")[0];
    if (/^https?:\/\//.test(pathname)) pathname = new URL(pathname).pathname;
    if (base && pathname !== base && !pathname.startsWith(base + "/")) return null;
    const rest = pathname.slice(base.length);
    const segs: string[] = [];
    for (const raw of rest.split("/")) {
      if (!raw) continue;
      const seg = decodeURIComponent(raw);
      if (seg === ".." || seg === "." || seg.includes("/") || seg.includes("\\")) return null;
      segs.push(seg);
    }
    return path.join(dir, ...segs);
  }

  const hrefOf = (abs: string, isDir: boolean) => {
    const rel = path.relative(dir, abs).split(path.sep).filter(Boolean).map(encodeURIComponent).join("/");
    return `${base}/${rel}${isDir && rel ? "/" : ""}`;
  };

  async function responseXml(abs: string): Promise<string> {
    const st = await stat(abs);
    const isDir = st.isDirectory();
    const quota =
      isDir && opts.quota
        ? `<${t("quota-used-bytes")}>${opts.quota.used}</${t("quota-used-bytes")}><${t("quota-available-bytes")}>${opts.quota.available}</${t("quota-available-bytes")}>`
        : "";
    return (
      `<${t("response")}><${t("href")}>${esc(hrefOf(abs, isDir))}</${t("href")}><${t("propstat")}><${t("prop")}>` +
      (isDir ? `<${t("resourcetype")}><${t("collection")}/></${t("resourcetype")}>` : `<${t("resourcetype")}/>`) +
      (isDir ? "" : `<${t("getcontentlength")}>${st.size}</${t("getcontentlength")}>`) +
      `<${t("getlastmodified")}>${st.mtime.toUTCString()}</${t("getlastmodified")}>${quota}` +
      `</${t("prop")}><${t("status")}>HTTP/1.1 200 OK</${t("status")}></${t("propstat")}></${t("response")}>`
    );
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const auth = req.headers.authorization ?? "";
    if (auth !== "Basic " + Buffer.from(`${user}:${pass}`).toString("base64")) {
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="fake"' }).end();
      return;
    }
    const method = req.method ?? "GET";
    const urlPath = req.url ?? "/";
    requests.push({ method, path: decodeURIComponent(urlPath.split("?")[0]) });
    const abs = fsPath(urlPath);
    if (!abs) {
      res.writeHead(403).end();
      return;
    }
    const exists = await stat(abs).then((s) => s, () => null);

    if (method === "PROPFIND") {
      req.resume();
      if (!exists) return void res.writeHead(404).end();
      const parts = [await responseXml(abs)];
      if (req.headers.depth === "1" && exists.isDirectory()) {
        for (const name of await readdir(abs)) parts.push(await responseXml(path.join(abs, name)));
      }
      for (const h of opts.extraHrefs ?? []) {
        parts.push(`<${t("response")}><${t("href")}>${esc(h)}</${t("href")}><${t("propstat")}><${t("prop")}><${t("getcontentlength")}>1</${t("getcontentlength")}></${t("prop")}></${t("propstat")}></${t("response")}>`);
      }
      const xml = `<?xml version="1.0" encoding="utf-8"?><${t("multistatus")} ${xmlns}>${parts.join("")}</${t("multistatus")}>`;
      res.writeHead(207, { "Content-Type": "application/xml; charset=utf-8" }).end(xml);
      return;
    }

    if (method === "GET" || method === "HEAD") {
      if (!exists || exists.isDirectory()) return void res.writeHead(404).end();
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
      if (range && !opts.ignoreRange) {
        let start = range[1] === "" ? exists.size - Number(range[2]) : Number(range[1]);
        let end = range[1] === "" || range[2] === "" ? exists.size - 1 : Number(range[2]);
        end = Math.min(end, exists.size - 1);
        start = Math.max(start, 0);
        if (start > end || start >= exists.size) {
          return void res.writeHead(416, { "Content-Range": `bytes */${exists.size}` }).end();
        }
        res.writeHead(206, {
          "Content-Length": end - start + 1,
          "Content-Range": `bytes ${start}-${end}/${exists.size}`,
          "Accept-Ranges": "bytes",
        });
        if (method === "HEAD") return void res.end();
        await pipeline(createReadStream(abs, { start, end }), res).catch(() => undefined);
        return;
      }
      res.writeHead(200, { "Content-Length": exists.size, "Accept-Ranges": "bytes" });
      if (method === "HEAD") return void res.end();
      await pipeline(createReadStream(abs), res).catch(() => undefined);
      return;
    }

    if (method === "PUT") {
      if (exists?.isDirectory()) {
        req.resume();
        return void res.writeHead(405).end();
      }
      const parent = await stat(path.dirname(abs)).then((s) => s, () => null);
      if (!parent?.isDirectory()) {
        req.resume();
        return void res.writeHead(409).end();
      }
      const tmp = abs + ".uploading";
      try {
        await pipeline(req, createWriteStream(tmp));
      } catch {
        await rm(tmp, { force: true });
        return void res.writeHead(400).end();
      }
      await rename(tmp, abs);
      res.writeHead(exists ? 204 : 201).end();
      return;
    }

    if (method === "MKCOL") {
      req.resume();
      if (exists) return void res.writeHead(405).end();
      const parent = await stat(path.dirname(abs)).then((s) => s, () => null);
      if (!parent?.isDirectory()) return void res.writeHead(409).end();
      await mkdir(abs);
      res.writeHead(201).end();
      return;
    }

    if (method === "MOVE") {
      req.resume();
      const dest = fsPath(String(req.headers.destination ?? ""));
      if (!exists) return void res.writeHead(404).end();
      if (!dest) return void res.writeHead(403).end();
      const destStat = await stat(dest).then((s) => s, () => null);
      if (destStat && String(req.headers.overwrite).toUpperCase() === "F") return void res.writeHead(412).end();
      const parent = await stat(path.dirname(dest)).then((s) => s, () => null);
      if (!parent?.isDirectory()) return void res.writeHead(409).end();
      if (destStat) await rm(dest, { recursive: true, force: true });
      await rename(abs, dest);
      res.writeHead(destStat ? 204 : 201).end();
      return;
    }

    if (method === "DELETE") {
      req.resume();
      if (!exists) return void res.writeHead(404).end();
      await rm(abs, { recursive: true, force: true });
      res.writeHead(204).end();
      return;
    }

    req.resume();
    res.writeHead(405).end();
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
      void e;
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}${base}`,
    user,
    pass,
    dir,
    requests,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    },
  };
}
