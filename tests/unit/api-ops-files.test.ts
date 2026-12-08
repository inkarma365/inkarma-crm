import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setupApi } from "../helpers/api";
import { expectNoDenylisted } from "../helpers/api-denylist";

let base: string;
let root: string;
let outside: string;
const prev = process.env.FILES_LOCAL_ROOT;

beforeAll(() => {
  base = mkdtempSync(path.join(tmpdir(), "crm-api-files-"));
  root = path.join(base, "root");
  outside = path.join(base, "outside");
  mkdirSync(root);
  mkdirSync(outside);
  process.env.FILES_LOCAL_ROOT = root;
});
afterAll(() => {
  if (prev === undefined) delete process.env.FILES_LOCAL_ROOT;
  else process.env.FILES_LOCAL_ROOT = prev;
  rmSync(base, { recursive: true, force: true });
});
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root);
  writeFileSync(path.join(outside, "segreto.txt"), "segreto");
});

const RW = ["files:read", "files:write"];
const up = (api: ReturnType<typeof setupApi>, p: string, content: string | Buffer = "ciao", extra: Record<string, string> = {}, key?: string) =>
  api.call("/files/upload", {
    method: "POST",
    query: { storage: "locale", path: p, ...extra },
    rawBody: { content: content as BodyInit, contentType: "application/octet-stream" },
    ...(key ? { key } : {}),
  });

describe("files.upload", () => {
  it("creates the file (201), then 409 on the same path without touching the content", async () => {
    const api = setupApi({ scopes: RW });
    const r = await up(api, "uno.txt", "primo");
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ path: "uno.txt", type: "file", size: 5, untrusted: { name: "uno.txt" } });
    const again = await up(api, "uno.txt", "secondo");
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("conflict");
    expect(readFileSync(path.join(root, "uno.txt"), "utf8")).toBe("primo");
  });

  it("409 on a folder with that name; 404 when the parent folder is missing", async () => {
    const api = setupApi({ scopes: RW });
    mkdirSync(path.join(root, "cart"));
    expect((await up(api, "cart")).status).toBe(409);
    expect((await up(api, "manca/x.txt")).status).toBe(404);
    expect(existsSync(path.join(root, "manca"))).toBe(false);
  });

  it("uploads into a subfolder", async () => {
    const api = setupApi({ scopes: RW });
    mkdirSync(path.join(root, "sub"));
    expect((await up(api, "sub/x.txt")).status).toBe(201);
    expect(readFileSync(path.join(root, "sub", "x.txt"), "utf8")).toBe("ciao");
  });

  it("refuses traversal, absolute-looking, encoded, backslash and NUL paths: nothing is written", async () => {
    const api = setupApi({ scopes: RW });
    for (const bad of ["../fuori.txt", "a/../../fuori.txt", "a\\..\\fuori.txt", "a\0b.txt", "x/..", ".."]) {
      const r = await up(api, bad);
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
    // absolute paths are relative to the drive root: "/etc/x" is "etc/x" and the folder does not exist
    expect((await up(api, "/etc/passwd-nuovo")).status).toBe(404);
    // encoded dots stay a literal name inside the root
    expect((await up(api, "%2e%2e%2ffuori.txt")).status).toBe(201);
    expect(existsSync(path.join(root, "%2e%2e%2ffuori.txt"))).toBe(true);
    expect(existsSync(path.join(base, "fuori.txt"))).toBe(false);
    expect(existsSync(path.join(outside, "fuori.txt"))).toBe(false);
    expect((await up(api, "")).status).toBe(422);
  });

  it("a symbolic link cannot lead out of the drive root", async () => {
    const api = setupApi({ scopes: RW });
    symlinkSync(outside, path.join(root, "fuga"));
    const r = await up(api, "fuga/nuovo.txt");
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(existsSync(path.join(outside, "nuovo.txt"))).toBe(false);
    // the link is invisible to the listing and the download
    const l = await api.call("/files", { query: { storage: "locale" } });
    expect(l.body.items.map((e: { path: string }) => e.path)).not.toContain("fuga");
    expect((await api.call("/files/download", { query: { storage: "locale", path: "fuga/segreto.txt" } })).status).toBeGreaterThanOrEqual(400);
  });

  it("429 when the upload does not fit the daily quota; nothing is written", async () => {
    const api = setupApi({ scopes: RW });
    const small = api.addKey(RW, { quotas: { upload_bytes: 5 } });
    const r = await up(api, "grande.txt", "123456", {}, small.plaintext);
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("quota_exceeded");
    expect(existsSync(path.join(root, "grande.txt"))).toBe(false);
    expect((await up(api, "ok.txt", "12345", {}, small.plaintext)).status).toBe(201);
    // the quota is gone: the next one is refused, and a refused 409 never burned any
    expect((await up(api, "altro.txt", "1", {}, small.plaintext)).status).toBe(429);
  });

  it("a 409 does not consume quota", async () => {
    const api = setupApi({ scopes: RW });
    writeFileSync(path.join(root, "esiste.txt"), "x");
    const key = api.addKey(RW, { quotas: { upload_bytes: 3 } });
    expect((await up(api, "esiste.txt", "abc", {}, key.plaintext)).status).toBe(409);
    expect((await up(api, "nuovo.txt", "abc", {}, key.plaintext)).status).toBe(201);
  });

  it("refuses a body over 9 MB with 413 and an unknown storage with 422", async () => {
    const api = setupApi({ scopes: RW });
    const r = await up(api, "enorme.bin", Buffer.alloc(9 * 1024 * 1024 + 1));
    expect(r.status).toBe(413);
    expect(existsSync(path.join(root, "enorme.bin"))).toBe(false);
    const bad = await api.call("/files/upload", {
      method: "POST",
      query: { storage: "nas", path: "x" },
      rawBody: { content: "x", contentType: "text/plain" },
    });
    expect(bad.status).toBe(422);
  });

  it("needs files:write (403 with files:read only)", async () => {
    const api = setupApi({ scopes: ["files:read"] });
    const r = await up(api, "x.txt");
    expect(r.status).toBe(403);
    expect(existsSync(path.join(root, "x.txt"))).toBe(false);
  });
});

describe("files.list", () => {
  it("lists with cursor pagination over the sorted names, and runs the denylist on the answer", async () => {
    const api = setupApi({ scopes: RW });
    for (const n of ["d.txt", "a.txt", "c.txt", "b.txt", "e.txt"]) writeFileSync(path.join(root, n), n);
    mkdirSync(path.join(root, "zeta"));
    const first = await api.call("/files", { query: { storage: "locale", limit: "4" } });
    expect(first.status).toBe(200);
    expect(first.body.items.map((e: { path: string }) => e.path)).toEqual(["a.txt", "b.txt", "c.txt", "d.txt"]);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await api.call("/files", { query: { storage: "locale", limit: "4", cursor: first.body.nextCursor } });
    expect(second.body.items.map((e: { path: string; type: string }) => `${e.path}:${e.type}`)).toEqual(["e.txt:file", "zeta:dir"]);
    expect(second.body.nextCursor).toBeNull();
    expect(first.body.items[0]).toEqual({
      path: "a.txt",
      type: "file",
      size: 5,
      modifiedAt: expect.any(String),
      mime: "text/plain",
      untrusted: { name: "a.txt" },
    });
    expectNoDenylisted(first.body);
    expectNoDenylisted(second.body);
  });

  it("lists a subfolder; 404 for a missing folder or a file; 400 for a bad cursor; 422 for traversal", async () => {
    const api = setupApi({ scopes: ["files:read"] });
    mkdirSync(path.join(root, "sub"));
    writeFileSync(path.join(root, "sub", "x.txt"), "x");
    writeFileSync(path.join(root, "f.txt"), "x");
    const r = await api.call("/files", { query: { storage: "locale", path: "sub" } });
    expect(r.body.items.map((e: { path: string }) => e.path)).toEqual(["sub/x.txt"]);
    expect((await api.call("/files", { query: { storage: "locale", path: "manca" } })).status).toBe(404);
    expect((await api.call("/files", { query: { storage: "locale", path: "f.txt" } })).status).toBe(404);
    expect((await api.call("/files", { query: { storage: "locale", cursor: "xx" } })).status).toBe(400);
    expect((await api.call("/files", { query: { storage: "locale", path: "../" } })).status).toBe(422);
    expect((await api.call("/files", { query: { storage: "locale", path: "a\0b" } })).status).toBe(422);
  });

  it("needs files:read", async () => {
    const api = setupApi({ scopes: ["files:write"] });
    expect((await api.call("/files", { query: { storage: "locale" } })).status).toBe(403);
  });
});

describe("files.download", () => {
  it("streams the bytes with a safe Content-Disposition and consumes download_bytes", async () => {
    const api = setupApi({ scopes: RW });
    writeFileSync(path.join(root, "caffè \"x\".txt"), "contenuto");
    const r = await api.call("/files/download", { query: { storage: "locale", path: "caffè \"x\".txt" } });
    expect(r.status).toBe(200);
    expect(await r.res.text()).toBe("contenuto");
    expect(r.headers.get("content-length")).toBe("9");
    const cd = r.headers.get("content-disposition") ?? "";
    expect(cd).toMatch(/^attachment; filename="caff_ _x_\.txt"; filename\*=UTF-8''caff%C3%A8%20_x_\.txt$/);
    expect(cd).not.toContain('"x"');
  });

  it("429 when the file does not fit the quota; 404 for missing, folder and link; 422 for traversal", async () => {
    const api = setupApi({ scopes: RW });
    writeFileSync(path.join(root, "f.txt"), "123456");
    mkdirSync(path.join(root, "cart"));
    symlinkSync(path.join(outside, "segreto.txt"), path.join(root, "link.txt"));
    const small = api.addKey(RW, { quotas: { download_bytes: 5 } });
    const q = (p: string, key?: string) => api.call("/files/download", { query: { storage: "locale", path: p }, ...(key ? { key } : {}) });
    const r = await q("f.txt", small.plaintext);
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("quota_exceeded");
    expect((await q("manca.txt")).status).toBe(404);
    expect((await q("cart")).status).toBe(404);
    expect((await q("link.txt")).status).toBe(404);
    expect((await q("../outside/segreto.txt")).status).toBe(422);
    expect((await q("")).status).toBe(422);
  });

  it("needs files:read", async () => {
    const api = setupApi({ scopes: ["files:write"] });
    writeFileSync(path.join(root, "f.txt"), "x");
    expect((await api.call("/files/download", { query: { storage: "locale", path: "f.txt" } })).status).toBe(403);
  });
});

describe("files.folders.create / rename / move", () => {
  const post = (api: ReturnType<typeof setupApi>, p: string, body: unknown) => api.call(p, { method: "POST", body });

  it("creates a folder (201), 409 when it exists, 404 without parent, 422 for traversal", async () => {
    const api = setupApi({ scopes: RW });
    const r = await post(api, "/files/folders", { storage: "locale", path: "nuova" });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ path: "nuova", type: "dir", mime: null });
    expect((await post(api, "/files/folders", { storage: "locale", path: "nuova" })).status).toBe(409);
    writeFileSync(path.join(root, "f.txt"), "x");
    expect((await post(api, "/files/folders", { storage: "locale", path: "f.txt" })).status).toBe(409);
    expect((await post(api, "/files/folders", { storage: "locale", path: "manca/figlia" })).status).toBe(404);
    expect((await post(api, "/files/folders", { storage: "locale", path: "../x" })).status).toBe(422);
    expect((await post(api, "/files/folders", { storage: "locale", path: "a\0" })).status).toBe(422);
    expect(existsSync(path.join(base, "x"))).toBe(false);
    expect(existsSync(path.join(root, "manca"))).toBe(false);
  });

  it("renames; 409 when the new name exists (the other file is intact); 404 when missing; bad names 422", async () => {
    const api = setupApi({ scopes: RW });
    writeFileSync(path.join(root, "a.txt"), "A");
    writeFileSync(path.join(root, "b.txt"), "B");
    const r = await post(api, "/files/rename", { storage: "locale", path: "a.txt", newName: "c.txt" });
    expect(r.status).toBe(200);
    expect(r.body.path).toBe("c.txt");
    expect(existsSync(path.join(root, "a.txt"))).toBe(false);
    expect((await post(api, "/files/rename", { storage: "locale", path: "c.txt", newName: "b.txt" })).status).toBe(409);
    expect(readFileSync(path.join(root, "b.txt"), "utf8")).toBe("B");
    expect(readFileSync(path.join(root, "c.txt"), "utf8")).toBe("A");
    expect((await post(api, "/files/rename", { storage: "locale", path: "manca.txt", newName: "z.txt" })).status).toBe(404);
    expect((await post(api, "/files/rename", { storage: "locale", path: "c.txt", newName: ".." })).status).toBe(422);
    expect((await post(api, "/files/rename", { storage: "locale", path: "", newName: "z" })).status).toBe(422);
    // a slash in the new name is flattened, never a move out of the folder
    const flat = await post(api, "/files/rename", { storage: "locale", path: "c.txt", newName: "../d.txt" });
    expect(flat.status).toBe(200);
    expect(flat.body.path).toBe(".._d.txt");
    expect(existsSync(path.join(base, "d.txt"))).toBe(false);
  });

  it("moves into a folder or the root; 409 on a clash; 404 for a missing item or folder; a folder not into itself", async () => {
    const api = setupApi({ scopes: RW });
    mkdirSync(path.join(root, "dest"));
    mkdirSync(path.join(root, "dest", "inner"));
    writeFileSync(path.join(root, "a.txt"), "A");
    writeFileSync(path.join(root, "dest", "a.txt"), "ALTRO");
    expect((await post(api, "/files/move", { storage: "locale", path: "a.txt", destination: "dest" })).status).toBe(409);
    expect(readFileSync(path.join(root, "dest", "a.txt"), "utf8")).toBe("ALTRO");
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("A");
    writeFileSync(path.join(root, "b.txt"), "B");
    const ok = await post(api, "/files/move", { storage: "locale", path: "b.txt", destination: "dest" });
    expect(ok.status).toBe(200);
    expect(ok.body.path).toBe("dest/b.txt");
    const back = await post(api, "/files/move", { storage: "locale", path: "dest/b.txt", destination: "" });
    expect(back.body.path).toBe("b.txt");
    expect((await post(api, "/files/move", { storage: "locale", path: "manca.txt", destination: "dest" })).status).toBe(404);
    expect((await post(api, "/files/move", { storage: "locale", path: "a.txt", destination: "manca" })).status).toBe(404);
    expect((await post(api, "/files/move", { storage: "locale", path: "a.txt", destination: "b.txt" })).status).toBe(404);
    expect((await post(api, "/files/move", { storage: "locale", path: "dest", destination: "dest/inner" })).status).toBe(422);
    expect((await post(api, "/files/move", { storage: "locale", path: "a.txt", destination: "../outside" })).status).toBe(422);
    expect((await post(api, "/files/move", { storage: "locale", path: "../a.txt", destination: "dest" })).status).toBe(422);
    expect(existsSync(path.join(outside, "a.txt"))).toBe(false);
  });

  it("every write needs files:write; a read-only key gets 403 and nothing changes", async () => {
    const api = setupApi({ scopes: ["files:read"] });
    writeFileSync(path.join(root, "a.txt"), "A");
    expect((await post(api, "/files/folders", { storage: "locale", path: "n" })).status).toBe(403);
    expect((await post(api, "/files/rename", { storage: "locale", path: "a.txt", newName: "z" })).status).toBe(403);
    expect((await post(api, "/files/move", { storage: "locale", path: "a.txt", destination: "" })).status).toBe(403);
    expect(existsSync(path.join(root, "n"))).toBe(false);
    expect(existsSync(path.join(root, "a.txt"))).toBe(true);
  });

  it("the denylist holds on every write answer", async () => {
    const api = setupApi({ scopes: RW });
    const a = await post(api, "/files/folders", { storage: "locale", path: "cartella" });
    const b = await up(api, "cartella/doc.pdf", "x");
    const c = await post(api, "/files/rename", { storage: "locale", path: "cartella/doc.pdf", newName: "doc2.pdf" });
    const d = await post(api, "/files/move", { storage: "locale", path: "cartella/doc2.pdf", destination: "" });
    for (const r of [a, b, c, d]) expectNoDenylisted(r.body);
  });
});
