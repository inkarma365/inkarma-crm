// Storage on a WebDAV server (Hetzner Storage Box). Plain `fetch`, no dependencies. The configured
// root folder is always the prefix of every request and the hrefs the server returns are mapped
// back to relative paths (anything outside the root is dropped). Credentials only live in the
// Authorization header: they never appear in URLs, logs or error messages. Agent F1.
import { Readable, Transform } from "node:stream";
import { UserError } from "@/server/errors";
import { baseName, DriveExistsError, DriveNotFoundError, guessMime, normalizeDrivePath } from "./paths";
import type { ByteRange, DriveEntry, SpaceInfo, StorageDriver } from "./types";

export type WebDavConfig = { url: string; user: string; pass: string; root: string };

/** Short operations (PROPFIND, MKCOL, MOVE, DELETE, the start of a GET/PUT): no answer in time = unreachable. */
const SHORT_TIMEOUT_MS = 15_000;

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop>' +
  "<D:resourcetype/><D:getcontentlength/><D:getlastmodified/><D:quota-used-bytes/><D:quota-available-bytes/>" +
  "</D:prop></D:propfind>";

type Prop = {
  /** Decoded path segments of the href (base and root prefix included). */
  segments: string[];
  isDir: boolean;
  size: number | null;
  modifiedAt: Date | null;
  quotaUsed: number | null;
  quotaAvailable: number | null;
};

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function unescapeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e: string) => {
      if (e[0] === "#") {
        const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
      }
      return XML_ENTITIES[e] ?? m;
    });
}

/** Text of the first `<prefix:name>…</prefix:name>` element (any or no namespace prefix), or null. */
function elementText(xml: string, name: string): string | null {
  const m = new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}\\s*>`, "i").exec(xml);
  return m ? unescapeXml(m[1].trim()) : null;
}

function numberOrNull(s: string | null): number | null {
  if (s === null || !/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/** Parses a 207 Multi-Status body into one record per `<response>`; tolerant to namespace prefixes. */
export function parseMultistatus(xml: string, origin?: string): Prop[] {
  const out: Prop[] = [];
  const re = /<(?:[\w.-]+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?response\s*>/gi;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const block = m[1];
    const href = elementText(block, "href");
    if (href === null) continue;
    const segments = hrefSegments(href, origin);
    if (!segments) continue;
    const resourcetype = elementText(block, "resourcetype");
    const mod = elementText(block, "getlastmodified");
    const when = mod ? new Date(mod) : null;
    out.push({
      segments,
      isDir: resourcetype !== null && /<(?:[\w.-]+:)?collection\b/i.test(resourcetype),
      size: numberOrNull(elementText(block, "getcontentlength")),
      modifiedAt: when && !Number.isNaN(when.getTime()) ? when : null,
      quotaUsed: numberOrNull(elementText(block, "quota-used-bytes")),
      quotaAvailable: numberOrNull(elementText(block, "quota-available-bytes")),
    });
  }
  return out;
}

/** Decoded segments of an href (absolute URL or path); null when malformed or when a segment is unsafe. */
function hrefSegments(href: string, origin?: string): string[] | null {
  let pathname = href;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(href)) {
    try {
      const u = new URL(href);
      // an href on another host is not ours, whatever its path says
      if (origin && u.origin !== origin) return null;
      pathname = u.pathname;
    } catch {
      return null;
    }
  }
  pathname = pathname.split(/[?#]/)[0];
  const out: string[] = [];
  for (const raw of pathname.split("/")) {
    if (raw === "") continue;
    let seg: string;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      return null;
    }
    // a decoded "/" or "\" or dot segment would walk out of the root
    if (seg === "." || seg === ".." || seg.includes("/") || seg.includes("\\") || seg.includes("\0")) return null;
    out.push(seg);
  }
  return out;
}

export class WebDavDriver implements StorageDriver {
  readonly id = "hetzner" as const;
  readonly label = "Hetzner Storage Box";
  private readonly origin: string;
  /** Segments of the URL path of the server (usually none) followed by the configured root folder. */
  private readonly prefix: string[];
  /** How many of those are the root folder (the part this driver may create). */
  private readonly rootLength: number;
  private readonly auth: string;
  private rootReady = false;

  constructor(cfg: WebDavConfig) {
    let u: URL;
    try {
      u = new URL(cfg.url);
    } catch {
      throw new UserError("Indirizzo di Hetzner non valido");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new UserError("Indirizzo di Hetzner non valido");
    this.origin = u.origin;
    const base = hrefSegments(u.pathname) ?? [];
    const root = normalizeDrivePath(cfg.root.replace(/^\/+/, "")).split("/").filter(Boolean);
    this.prefix = [...base, ...root];
    this.rootLength = root.length;
    this.auth = "Basic " + Buffer.from(`${cfg.user}:${cfg.pass}`, "utf8").toString("base64");
  }

  /** Absolute URL of a relative path (segments encoded one by one). */
  private urlOf(p: string, trailingSlash = false): string {
    const norm = normalizeDrivePath(p);
    const segs = [...this.prefix, ...(norm ? norm.split("/") : [])];
    const url = this.origin + "/" + segs.map(encodeURIComponent).join("/");
    return trailingSlash && !url.endsWith("/") ? url + "/" : url;
  }

  /** Relative path of an href's segments, or null when outside the root. */
  private relative(segments: string[]): string | null {
    if (segments.length < this.prefix.length) return null;
    for (let i = 0; i < this.prefix.length; i++) if (segments[i] !== this.prefix[i]) return null;
    return segments.slice(this.prefix.length).join("/");
  }

  /** One request; redirects are followed by hand and only inside the same origin. */
  private async request(
    method: string,
    url: string,
    init: { headers?: Record<string, string>; body?: BodyInit; timeout?: number | null; headerTimeout?: boolean; signal?: AbortSignal } = {},
  ): Promise<Response> {
    const timeout = init.timeout === undefined ? SHORT_TIMEOUT_MS : init.timeout;
    const signals: AbortSignal[] = [];
    // headerTimeout: the limit covers only the wait for the answer, not the transfer of a big body
    const timer = init.headerTimeout && timeout !== null ? new AbortController() : null;
    const timerId = timer ? setTimeout(() => timer.abort(new DOMException("timeout", "TimeoutError")), timeout!) : null;
    if (timer) signals.push(timer.signal);
    else if (timeout !== null) signals.push(AbortSignal.timeout(timeout));
    if (init.signal) signals.push(init.signal);
    let target = url;
    for (let hop = 0; hop < 4; hop++) {
      let res: Response;
      try {
        res = await fetch(target, {
          method,
          headers: { Authorization: this.auth, ...init.headers },
          body: init.body,
          redirect: "manual",
          signal: signals.length ? AbortSignal.any(signals) : undefined,
          // a streamed body needs half duplex; ignored without a body
          ...(init.body ? { duplex: "half" } : {}),
        } as RequestInit);
      } catch (e) {
        if (timerId) clearTimeout(timerId);
        throw this.networkError(e);
      }
      if (timerId) clearTimeout(timerId);
      // a stream body cannot be sent twice; the small XML bodies can
      if (res.status >= 300 && res.status < 400 && typeof init.body !== "object") {
        const loc = res.headers.get("location");
        await res.body?.cancel().catch(() => undefined);
        if (!loc) break;
        const next = new URL(loc, target);
        if (next.origin !== this.origin) break; // never send the credentials elsewhere
        target = next.toString();
        continue;
      }
      return res;
    }
    throw new UserError("Hetzner ha risposto in modo inatteso");
  }

  private networkError(e: unknown): UserError {
    const err = e as { name?: string; cause?: { code?: string } };
    if (err?.name === "TimeoutError") return new UserError("Hetzner non risponde: riprova tra poco");
    if (err?.name === "AbortError") return new UserError("Operazione interrotta");
    // only the error code is shown: messages of fetch errors can contain the address
    const c = err?.cause?.code;
    return new UserError(`Hetzner non raggiungibile${c ? ` (${c})` : ""}`);
  }

  /** Throws the Italian error for a failed answer; the body is discarded. */
  private async fail(res: Response, ok: number[] = []): Promise<void> {
    if (res.ok && (ok.length === 0 || ok.includes(res.status))) return;
    await res.body?.cancel().catch(() => undefined);
    throw this.statusError(res.status);
  }

  private statusError(status: number): UserError {
    if (status === 401 || status === 403) return new UserError("Credenziali Hetzner non valide");
    if (status === 404) return new DriveNotFoundError();
    if (status === 507) return new UserError("Spazio esaurito su Hetzner");
    if (status === 409) return new UserError("La cartella di destinazione non esiste");
    if (status === 412) return new DriveExistsError();
    if (status === 423) return new UserError("L'elemento è bloccato su Hetzner: riprova tra poco");
    if (status === 429 || status === 503) return new UserError("Hetzner è occupato: riprova tra poco");
    if (status === 416) return new UserError("Intervallo non valido");
    return new UserError(`Hetzner ha risposto con un errore (${status})`);
  }

  private async propfind(p: string, depth: 0 | 1): Promise<Prop[] | null> {
    const res = await this.request("PROPFIND", this.urlOf(p, depth === 1), {
      headers: { Depth: String(depth), "Content-Type": "application/xml; charset=utf-8" },
      body: PROPFIND_BODY,
    });
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    if (res.status !== 207 && res.status !== 200) {
      await this.fail(res);
    }
    return parseMultistatus(await res.text(), this.origin);
  }

  private toEntry(rel: string, prop: Prop): DriveEntry {
    const name = baseName(rel);
    return {
      name,
      path: rel,
      type: prop.isDir ? "dir" : "file",
      size: prop.isDir ? null : prop.size,
      modifiedAt: prop.modifiedAt,
      mime: prop.isDir ? null : guessMime(name),
    };
  }

  async check(): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      const r = await this.request("PROPFIND", this.urlOf("", true), {
        headers: { Depth: "0", "Content-Type": "application/xml; charset=utf-8" },
        body: PROPFIND_BODY,
      });
      if (r.status === 404) {
        await r.body?.cancel().catch(() => undefined);
        await this.ensureRoot();
        return { ok: true };
      }
      await this.fail(r);
      await r.body?.cancel().catch(() => undefined);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof UserError ? e.message : "Hetzner non raggiungibile" };
    }
  }

  async stat(p: string): Promise<DriveEntry | null> {
    const norm = normalizeDrivePath(p);
    let props = await this.propfind(norm, 0);
    if (!props && norm === "") {
      // the root folder always exists for the CRM: created on first use
      await this.ensureRoot();
      props = await this.propfind(norm, 0);
    }
    const self = props?.find((x) => this.relative(x.segments) === norm);
    return self ? this.toEntry(norm, self) : null;
  }

  async list(p: string): Promise<DriveEntry[]> {
    const norm = normalizeDrivePath(p);
    let props = await this.propfind(norm, 1);
    if (!props && norm === "") {
      // the root folder is created on first use
      await this.ensureRoot();
      props = await this.propfind(norm, 1);
    }
    if (!props) throw new DriveNotFoundError();
    const self = props.find((x) => this.relative(x.segments) === norm);
    if (self && !self.isDir) throw new UserError("Non è una cartella");
    const out: DriveEntry[] = [];
    const seen = new Set<string>();
    for (const prop of props) {
      const rel = this.relative(prop.segments);
      if (rel === null || rel === norm) continue;
      // direct children only, whatever the server sends back
      const parent = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
      if (parent !== norm || seen.has(rel)) continue;
      seen.add(rel);
      out.push(this.toEntry(rel, prop));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, "it"));
  }

  async read(p: string, range?: ByteRange): Promise<Readable> {
    const norm = normalizeDrivePath(p);
    if (range && (range.start < 0 || range.end < range.start)) throw new UserError("Intervallo non valido");
    const ac = new AbortController();
    const res = await this.request("GET", this.urlOf(norm), {
      headers: range ? { Range: `bytes=${range.start}-${range.end}` } : undefined,
      headerTimeout: true,
      signal: ac.signal,
    });
    if (res.status === 416) {
      await res.body?.cancel().catch(() => undefined);
      throw new UserError("Intervallo non valido");
    }
    await this.fail(res);
    if (!res.body) return Readable.from([]);
    const raw = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>);
    raw.once("close", () => ac.abort());
    // a server that ignores Range answers 200 with the whole file: cut the part here
    if (range && res.status === 200) {
      const total = Number(res.headers.get("content-length"));
      if (Number.isFinite(total) && range.start >= total) {
        raw.destroy();
        throw new UserError("Intervallo non valido");
      }
      return raw.pipe(sliceStream(range.start, range.end));
    }
    return raw;
  }

  async write(p: string, body: Readable, size?: number, opts: { exclusive?: boolean } = {}): Promise<void> {
    const norm = normalizeDrivePath(p);
    if (!norm) throw new UserError("Percorso non valido");
    const headers: Record<string, string> = { "Content-Type": "application/octet-stream" };
    if (opts.exclusive) {
      // not every server honours If-None-Match, so look first too (a race window remains there)
      if (await this.stat(norm)) {
        body.destroy();
        throw new DriveExistsError();
      }
      headers["If-None-Match"] = "*";
    }
    if (size !== undefined) headers["Content-Length"] = String(size);
    const ac = new AbortController();
    body.once("error", () => ac.abort());
    let sent = 0;
    body.on("data", (c: Buffer) => {
      sent += c.length;
    });
    // no overall timeout: a big file takes as long as it takes; only the connection can give up
    const res = await this.request("PUT", this.urlOf(norm), {
      headers,
      body: Readable.toWeb(body) as unknown as BodyInit,
      timeout: null,
      signal: ac.signal,
    });
    if (size !== undefined && sent !== size) {
      await res.body?.cancel().catch(() => undefined);
      throw new UserError("Il file è incompleto: caricamento interrotto");
    }
    await this.fail(res);
    await res.body?.cancel().catch(() => undefined);
  }

  /** Creates the root folder (and its parents below the server's base path). */
  private async ensureRoot(): Promise<void> {
    if (this.rootReady || this.rootLength === 0) return;
    const start = this.prefix.length - this.rootLength;
    for (let i = start; i < this.prefix.length; i++) {
      const url = this.origin + "/" + this.prefix.slice(0, i + 1).map(encodeURIComponent).join("/");
      await this.mkcol(url);
    }
    this.rootReady = true;
  }

  /** MKCOL; "405 already exists" is fine. Returns the status for the caller's checks. */
  private async mkcol(url: string): Promise<number> {
    const res = await this.request("MKCOL", url);
    await res.body?.cancel().catch(() => undefined);
    if (res.status === 201 || res.status === 405 || res.status === 200 || res.status === 204) return res.status;
    if (res.status === 409) return 409;
    throw this.statusError(res.status);
  }

  async mkdir(p: string, opts: { exclusive?: boolean } = {}): Promise<void> {
    const norm = normalizeDrivePath(p);
    if (!norm) {
      await this.ensureRoot();
      return;
    }
    if (opts.exclusive) {
      // MKCOL does not create parents (409) and refuses an existing target (405): exactly the contract
      const status = await this.mkcol(this.urlOf(norm));
      if (status === 201) return;
      if (status === 405) throw new DriveExistsError();
      if (status === 409) throw new DriveNotFoundError("La cartella di destinazione non esiste");
      throw this.statusError(status);
    }
    const segs = norm.split("/");
    // try the whole path first; only when a parent is missing walk down from the top
    let status = await this.mkcol(this.urlOf(norm));
    if (status === 409) {
      await this.ensureRoot();
      for (let i = 1; i <= segs.length; i++) status = await this.mkcol(this.urlOf(segs.slice(0, i).join("/")));
    }
    if (status !== 201) {
      // 405 also answers "a file is in the way", and 409 "a file is a parent": look at what is there
      const st = await this.stat(norm);
      if (!st) throw new UserError("Non è stato possibile creare la cartella");
      if (st.type !== "dir") throw new UserError("Esiste già un file con questo nome");
    }
  }

  async move(from: string, to: string): Promise<void> {
    const f = normalizeDrivePath(from);
    const t = normalizeDrivePath(to);
    if (!f || !t) throw new UserError("Non si può spostare la cartella principale");
    if (t === f || t.startsWith(`${f}/`)) throw new UserError("Non si può spostare una cartella dentro sé stessa");
    // not every server honours "Overwrite: F", so look first
    if (await this.stat(t)) throw new DriveExistsError();
    const src = await this.stat(f);
    if (!src) throw new DriveNotFoundError();
    const res = await this.request("MOVE", this.urlOf(f, src.type === "dir"), {
      headers: { Destination: this.urlOf(t, src.type === "dir"), Overwrite: "F" },
    });
    await this.fail(res);
    await res.body?.cancel().catch(() => undefined);
  }

  async remove(p: string): Promise<void> {
    const norm = normalizeDrivePath(p);
    if (!norm) throw new UserError("Non si può eliminare la cartella principale");
    const res = await this.request("DELETE", this.urlOf(norm));
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      return;
    }
    if (res.status === 207) {
      await res.body?.cancel().catch(() => undefined);
      throw new UserError("Non è stato possibile eliminare tutto: riprova");
    }
    await this.fail(res);
    await res.body?.cancel().catch(() => undefined);
  }

  async *walk(p: string): AsyncIterable<DriveEntry> {
    const norm = normalizeDrivePath(p);
    const st = await this.stat(norm);
    if (!st) return;
    if (st.type === "file") {
      yield st;
      return;
    }
    for (const e of await this.list(norm)) {
      if (e.type === "file") yield e;
      else yield* this.walk(e.path);
    }
  }

  async space(): Promise<SpaceInfo> {
    const props = await this.propfind("", 0);
    const root = props?.[0];
    return { usedBytes: root?.quotaUsed ?? null, freeBytes: root?.quotaAvailable ?? null };
  }
}

/** Keeps bytes `start..end` (inclusive) of a stream and ends it there. */
function sliceStream(start: number, end: number) {
  let pos = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      const from = Math.max(start - pos, 0);
      const to = Math.min(end + 1 - pos, chunk.length);
      pos += chunk.length;
      if (to > from) this.push(chunk.subarray(from, to));
      cb();
    },
  });
}
