import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

const session = vi.hoisted(() => ({ user: { id: "u1", name: "T", email: "t@example.com", role: "user" } as unknown }));
vi.mock("@/lib/session", () => ({ getSessionUser: async () => session.user }));

import { GET as checkGET } from "@/app/api/drive/check/route";
import { GET as downloadGET, HEAD as downloadHEAD } from "@/app/api/drive/download/route";
import { GET as listGET } from "@/app/api/drive/list/route";
import { POST as uploadPOST } from "@/app/api/drive/upload/route";
import { DELETE as uploadDELETE, PUT as uploadPUT } from "@/app/api/drive/upload/[uploadId]/route";
import { POST as completePOST } from "@/app/api/drive/upload/[uploadId]/complete/route";
import { GET as zipGET, POST as zipPOST } from "@/app/api/drive/zip/route";
import { answersUnauthorizedJson, isPublicPath } from "@/lib/public-paths";
import { proxy } from "@/proxy";
import { contentDisposition, parseRange } from "@/server/files/http";
import { UPLOAD_CHUNK_SIZE } from "@/server/files/uploads";

let dir: string;
const ORIGINAL = { DATA_DIR: process.env.DATA_DIR, FILES_LOCAL_ROOT: process.env.FILES_LOCAL_ROOT, HETZNER_WEBDAV_URL: process.env.HETZNER_WEBDAV_URL };

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "routes-test-"));
  process.env.DATA_DIR = path.join(dir, "data");
  process.env.FILES_LOCAL_ROOT = path.join(dir, "files");
  delete process.env.HETZNER_WEBDAV_URL;
  await mkdir(path.join(dir, "files/Cartella"), { recursive: true });
  await writeFile(path.join(dir, "files/Cartella/Preventivo è.pdf"), "0123456789");
  await writeFile(path.join(dir, "files/pagina.html"), "<script>alert(1)</script>");
});
afterAll(async () => {
  for (const [k, v] of Object.entries(ORIGINAL)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => {
  session.user = { id: "u1", name: "T", email: "t@example.com", role: "user" };
});

const url = (p: string) => `http://localhost/api/drive/${p}`;
const get = (p: string, headers: Record<string, string> = {}) => new Request(url(p), { headers });

describe("session and headers", () => {
  it("every route answers 401 JSON without a session, uncached", async () => {
    session.user = null;
    const res = [
      await listGET(get("list?storage=locale")),
      await downloadGET(get("download?storage=locale&path=pagina.html")),
      await zipGET(get("zip?storage=locale&path=Cartella")),
      await checkGET(get("check?storage=locale")),
      await uploadPOST(new Request(url("upload"), { method: "POST", body: "{}" })),
      await uploadPUT(new Request(url("upload/x?index=0"), { method: "PUT", body: "x" }), { params: Promise.resolve({ uploadId: "x" }) }),
      await uploadDELETE(new Request(url("upload/x"), { method: "DELETE" }), { params: Promise.resolve({ uploadId: "x" }) }),
      await completePOST(new Request(url("upload/x/complete"), { method: "POST" }), { params: Promise.resolve({ uploadId: "x" }) }),
    ];
    for (const r of res) {
      expect(r.status).toBe(401);
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("the proxy lets an authenticated PUT of a full piece through and answers 401 JSON to an anonymous one", () => {
    // Next buffers a request body up to 10 MB in the proxy (experimental.proxyClientMaxBodySize default):
    // a piece must stay below it or it would reach the route truncated
    expect(UPLOAD_CHUNK_SIZE).toBeLessThan(10 * 1024 * 1024);
    const mk = (cookie: boolean) =>
      new NextRequest("http://localhost/api/drive/upload/abc?index=3", {
        method: "PUT",
        headers: { "content-length": String(UPLOAD_CHUNK_SIZE), ...(cookie ? { cookie: "better-auth.session_token=abc.def" } : {}) },
      });
    const authed = proxy(mk(true));
    expect(authed.status).toBe(200);
    expect(authed.headers.get("x-middleware-next")).toBe("1");
    const anon = proxy(mk(false));
    expect(anon.status).toBe(401);
    expect(isPublicPath("/api/drive/upload/abc")).toBe(false);
    expect(answersUnauthorizedJson("PUT", "/api/drive/upload/abc")).toBe(true);
    expect(answersUnauthorizedJson("DELETE", "/api/drive/upload/abc")).toBe(true);
  });
});

describe("list", () => {
  it("lists a folder with folders first and returns the space", async () => {
    const r = await listGET(get("list?storage=locale"));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.entries.map((e: { name: string; type: string }) => [e.name, e.type])).toEqual([["Cartella", "dir"], ["pagina.html", "file"]]);
    expect(body.space).toHaveProperty("freeBytes");
    expect((await listGET(get("list?storage=locale&path=Cartella"))).status).toBe(200);
  });

  it("answers errors in Italian: bad storage, malicious path, missing folder, Hetzner not configured", async () => {
    for (const [q, status, msg] of [
      ["list?storage=nope", 400, /Archivio non valido/],
      ["list?storage=locale&path=../x", 400, /Percorso non valido/],
      ["list?storage=locale&path=manca", 404, /non trovati/],
      ["list?storage=hetzner", 400, /non è configurato/],
    ] as const) {
      const r = await listGET(get(q));
      expect(r.status, q).toBe(status);
      expect((await r.json()).error, q).toMatch(msg);
    }
  });

  it("check reports a configured and an unconfigured storage", async () => {
    expect(await (await checkGET(get("check?storage=locale"))).json()).toEqual({ ok: true });
    expect(await (await checkGET(get("check?storage=hetzner"))).json()).toEqual({ ok: false, error: "Non configurato" });
  });
});

describe("download", () => {
  const dl = "download?storage=locale&path=" + encodeURIComponent("Cartella/Preventivo è.pdf");

  it("sends the whole file as an attachment with the hardening headers", async () => {
    const r = await downloadGET(get(dl));
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("0123456789");
    expect(r.headers.get("content-length")).toBe("10");
    expect(r.headers.get("accept-ranges")).toBe("bytes");
    expect(r.headers.get("content-disposition")).toBe(`attachment; filename="Preventivo _.pdf"; filename*=UTF-8''Preventivo%20%C3%A8.pdf`);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-security-policy")).toMatch(/sandbox/);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(r.headers.get("content-type")).toBe("application/pdf");
  });

  it("serves byte ranges (206), suffix ranges, open ends and 416", async () => {
    const cases: [string, number, string, string | null][] = [
      ["bytes=2-5", 206, "2345", "bytes 2-5/10"],
      ["bytes=7-", 206, "789", "bytes 7-9/10"],
      ["bytes=-3", 206, "789", "bytes 7-9/10"],
      ["bytes=8-100", 206, "89", "bytes 8-9/10"],
      ["bytes=0-0", 206, "0", "bytes 0-0/10"],
      ["bytes=0-1,4-5", 200, "0123456789", null], // several ranges: whole file
      ["items=0-1", 200, "0123456789", null],
      ["bytes=5-2", 200, "0123456789", null], // malformed: ignored
    ];
    for (const [range, status, text, cr] of cases) {
      const r = await downloadGET(get(dl, { Range: range }));
      expect(r.status, range).toBe(status);
      expect(await r.text(), range).toBe(text);
      expect(r.headers.get("content-range"), range).toBe(cr);
    }
    const bad = await downloadGET(get(dl, { Range: "bytes=10-20" }));
    expect(bad.status).toBe(416);
    expect(bad.headers.get("content-range")).toBe("bytes */10");
  });

  it("HEAD has headers and no body", async () => {
    const r = await downloadHEAD(get(dl));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-length")).toBe("10");
    expect(await r.text()).toBe("");
  });

  it("html is never shown inline; a folder is refused; a missing file is a 404", async () => {
    const html = await downloadGET(get("download?storage=locale&path=pagina.html&inline=1"));
    expect(html.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(html.headers.get("content-type")).toBe("text/html");
    const pdf = await downloadGET(get(dl + "&inline=1"));
    expect(pdf.headers.get("content-disposition")).toMatch(/^inline/);
    expect((await downloadGET(get("download?storage=locale&path=Cartella"))).status).toBe(400);
    expect((await downloadGET(get("download?storage=locale&path=manca.txt"))).status).toBe(404);
    expect((await downloadGET(get("download?storage=locale&path=../../etc/passwd"))).status).toBe(400);
  });
});

describe("zip", () => {
  it("streams a zip with the right name and headers, 404 for a missing path, 400 for none", async () => {
    const r = await zipGET(get("zip?storage=locale&path=Cartella"));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/zip");
    expect(r.headers.get("content-disposition")).toContain('filename="Cartella.zip"');
    const bytes = Buffer.from(await r.arrayBuffer());
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
    expect((await zipGET(get("zip?storage=locale&path=Cartella&path=manca"))).status).toBe(404);
    expect((await zipGET(get("zip?storage=locale"))).status).toBe(400);
    const many = await zipGET(get("zip?storage=locale&path=Cartella&path=pagina.html"));
    expect(many.headers.get("content-disposition")).toMatch(/archivio-locale-\d{4}-\d{2}-\d{2}\.zip/);
    await many.arrayBuffer();
  });
});

describe("zip POST", () => {
  const post = (fields: [string, string][], headers: Record<string, string> = {}) =>
    new Request(url("zip"), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      body: new URLSearchParams(fields).toString(),
    });
  const names = (zip: Buffer) => {
    const out: string[] = [];
    for (let i = 0; i + 46 <= zip.length; i++) {
      if (zip.readUInt32LE(i) === 0x02014b50) out.push(zip.subarray(i + 46, i + 46 + zip.readUInt16LE(i + 28)).toString("utf8"));
    }
    return out;
  };

  it("401 without a session, 403 from another site", async () => {
    session.user = null;
    expect((await zipPOST(post([["storage", "locale"], ["path", "Cartella"]]))).status).toBe(401);
    session.user = { id: "u1", name: "T", email: "t@example.com", role: "user" };
    expect((await zipPOST(post([["storage", "locale"], ["path", "Cartella"]], { origin: "https://evil.example" }))).status).toBe(403);
    expect((await zipPOST(post([["storage", "locale"], ["path", "Cartella"]], { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    const ok = await zipPOST(post([["storage", "locale"], ["path", "Cartella"]], { origin: "http://localhost", host: "localhost", "sec-fetch-site": "same-origin" }));
    expect(ok.status).toBe(200);
    await ok.arrayBuffer();
    // behind nginx: req.url is the internal address, the public host arrives in the headers
    const proxied = await zipPOST(post([["storage", "locale"], ["path", "Cartella"]], { origin: "https://crm.example.it", host: "127.0.0.1:3000", "x-forwarded-host": "crm.example.it" }));
    expect(proxied.status).toBe(200);
    await proxied.arrayBuffer();
    expect((await zipPOST(post([["storage", "locale"], ["path", "Cartella"]], { origin: "https://crm.example.it", host: "localhost" }))).status).toBe(403);
  });

  it("streams a multi-path zip", async () => {
    const r = await zipPOST(post([["storage", "locale"], ["path", "Cartella"], ["path", "pagina.html"]]));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/zip");
    expect(r.headers.get("content-disposition")).toMatch(/archivio-locale-\d{4}-\d{2}-\d{2}\.zip/);
    const zip = Buffer.from(await r.arrayBuffer());
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    expect(names(zip).sort()).toEqual(["Cartella/Preventivo è.pdf", "pagina.html"].sort());
  });

  it("allows the root, refuses empty and oversized selections", async () => {
    const root = await zipPOST(post([["storage", "locale"], ["path", ""]]));
    expect(root.status).toBe(200);
    expect(root.headers.get("content-disposition")).toContain("archivio-locale-");
    expect(names(Buffer.from(await root.arrayBuffer()))).toContain("pagina.html");
    expect((await zipPOST(post([["storage", "locale"]]))).status).toBe(400);
    const many: [string, string][] = [["storage", "locale"], ...Array.from({ length: 5001 }, (_, i): [string, string] => ["path", `f${i}`])];
    expect((await zipPOST(post(many))).status).toBe(400);
    const json = new Request(url("zip"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect((await zipPOST(json)).status).toBe(400);
  });
});

describe("upload routes", () => {
  const params = (uploadId: string) => ({ params: Promise.resolve({ uploadId }) });

  it("init → pieces → complete → the file is in the folder; the final answer carries the path", async () => {
    const data = Buffer.alloc(UPLOAD_CHUNK_SIZE + 5, 9);
    const init = await uploadPOST(new Request(url("upload"), { method: "POST", body: JSON.stringify({ storage: "locale", dir: "Cartella", name: "nuovo è.bin", size: data.length }) }));
    expect(init.status).toBe(200);
    const { uploadId, chunkSize } = await init.json();
    expect(chunkSize).toBe(UPLOAD_CHUNK_SIZE);
    const put = (i: number, body: Buffer, extra: Record<string, string> = {}) =>
      uploadPUT(new Request(url(`upload/${uploadId}?index=${i}`), { method: "PUT", body: new Uint8Array(body), headers: extra }), params(uploadId));
    // a piece of the wrong size is refused before reading
    const wrong = await put(0, Buffer.alloc(10));
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error).toMatch(/incompleto|dimensione/);
    // a declared length that is not the piece size is refused before reading
    const declared = await put(0, Buffer.alloc(10), { "content-length": "10" });
    expect(declared.status).toBe(400);
    expect((await put(1, data.subarray(UPLOAD_CHUNK_SIZE))).status).toBe(200);
    const early = await completePOST(new Request(url("x"), { method: "POST" }), params(uploadId));
    expect(early.status).toBe(409);
    expect((await early.json()).missing).toEqual([0]);
    expect(await (await put(0, data.subarray(0, UPLOAD_CHUNK_SIZE))).json()).toEqual({ received: 2, total: 2 });
    const done = await completePOST(new Request(url("x"), { method: "POST" }), params(uploadId));
    expect(await done.json()).toEqual({ path: "Cartella/nuovo è.bin", name: "nuovo è.bin" });
    const back = await downloadGET(get("download?storage=locale&path=" + encodeURIComponent("Cartella/nuovo è.bin")));
    expect(Buffer.from(await back.arrayBuffer()).equals(data)).toBe(true);
    // gone: a second complete and a cancel are 404 / ok
    expect((await completePOST(new Request(url("x"), { method: "POST" }), params(uploadId))).status).toBe(404);
  });

  it("rejects bad input and a stranger's upload", async () => {
    const bad = (body: unknown) => uploadPOST(new Request(url("upload"), { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
    expect((await bad("non json")).status).toBe(400);
    expect((await bad({ storage: "locale", dir: "", name: "", size: 5 })).status).toBe(400);
    expect((await bad({ storage: "locale", dir: "", name: "a", size: -1 })).status).toBe(400);
    expect((await bad({ storage: "locale", dir: "", name: "a", size: "5" })).status).toBe(400);
    expect((await bad({ storage: "locale", dir: "../x", name: "a", size: 5 })).status).toBe(400);
    const { uploadId } = await (await bad({ storage: "locale", dir: "", name: "mio.bin", size: 4 })).json();
    session.user = { id: "u2", name: "Altro", email: "a@example.com", role: "admin" };
    const r = await uploadPUT(new Request(url(`upload/${uploadId}?index=0`), { method: "PUT", body: new Uint8Array(4) }), params(uploadId));
    expect(r.status).toBe(404);
    expect((await uploadDELETE(new Request(url("x"), { method: "DELETE" }), params(uploadId))).status).toBe(404);
    session.user = { id: "u1", name: "T", email: "t@example.com", role: "user" };
    expect((await uploadPUT(new Request(url(`upload/${uploadId}?index=abc`), { method: "PUT", body: new Uint8Array(4) }), params(uploadId))).status).toBe(400);
    expect((await uploadDELETE(new Request(url("x"), { method: "DELETE" }), params(uploadId))).status).toBe(200);
  });
});

describe("http helpers", () => {
  it("parseRange edge cases", () => {
    expect(parseRange(null, 10)).toBeNull();
    expect(parseRange("bytes=0-", 0)).toBe("unsatisfiable");
    expect(parseRange("bytes=-0", 10)).toBe("unsatisfiable");
    expect(parseRange("bytes=-100", 10)).toEqual({ start: 0, end: 9 });
    expect(parseRange("bytes=-", 10)).toBeNull();
    expect(parseRange("bytes=a-b", 10)).toBeNull();
  });

  it("contentDisposition keeps quotes and CRLF out of the header", () => {
    const h = contentDisposition('a"b\r\nSet-Cookie: x=1.txt');
    expect(h).not.toMatch(/[\r\n]/);
    expect(h).toContain("filename*=UTF-8''a%22b%0D%0ASet-Cookie%3A%20x%3D1.txt");
    expect(h.split(";")[1]).not.toContain('"b');
  });
});
