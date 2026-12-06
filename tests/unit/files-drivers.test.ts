import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { LocalDriver } from "@/server/files/local-driver";
import { DriveNotFoundError, normalizeDrivePath, sanitizeEntryName } from "@/server/files/paths";
import type { StorageDriver } from "@/server/files/types";
import { parseMultistatus, WebDavDriver } from "@/server/files/webdav-driver";
import { UserError } from "@/server/errors";
import { startFakeWebDav, type FakeWebDav, type FakeWebDavOptions } from "../helpers/fake-webdav";

async function readAll(r: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

/** Streams `bytes` bytes of a repeating pattern without ever holding them all. */
function patternStream(bytes: number): Readable {
  const block = Buffer.alloc(64 * 1024);
  for (let i = 0; i < block.length; i++) block[i] = i % 251;
  let left = bytes;
  return new Readable({
    read() {
      if (left <= 0) return void this.push(null);
      const n = Math.min(left, block.length);
      left -= n;
      this.push(n === block.length ? block : block.subarray(0, n));
    },
  });
}

async function collectWalk(d: StorageDriver, p: string): Promise<string[]> {
  const out: string[] = [];
  for await (const e of d.walk(p)) out.push(e.path);
  return out.sort();
}

/** `outside`: where a decoded "%2e%2e" would have landed (the parent of the root folder). */
type Harness = { driver: StorageDriver; cleanup: () => Promise<void>; outside: string };

/** The same battery for every driver. */
function driverSuite(name: string, make: () => Promise<Harness>) {
  describe(`${name}: StorageDriver`, () => {
    let h: Harness;
    let d: StorageDriver;
    beforeAll(async () => {
      h = await make();
      d = h.driver;
    });
    afterAll(() => h.cleanup());

    it("starts empty and reports itself reachable", async () => {
      expect(await d.check()).toEqual({ ok: true });
      expect(await d.list("")).toEqual([]);
      expect(await d.stat("")).toMatchObject({ type: "dir", path: "" });
      expect(await d.stat("manca.txt")).toBeNull();
    });

    it("writes, lists and stats files with Unicode names and spaces", async () => {
      await d.mkdir("Progetti");
      await d.write("Progetti/Preventivo città – n° 1.pdf", Readable.from([Buffer.from("ciao mondo")]), 10);
      await d.write("Progetti/a&b <c>.txt", Readable.from([Buffer.from("x")]));
      const list = await d.list("Progetti");
      expect(list.map((e) => e.name).sort()).toEqual(["Preventivo città – n° 1.pdf", "a&b <c>.txt"].sort());
      const pdf = list.find((e) => e.name.endsWith(".pdf"))!;
      expect(pdf).toMatchObject({ type: "file", size: 10, path: "Progetti/Preventivo città – n° 1.pdf", mime: "application/pdf" });
      expect(pdf.modifiedAt).toBeInstanceOf(Date);
      expect(await d.stat("Progetti")).toMatchObject({ type: "dir", size: null, mime: null });
      expect((await d.list("")).map((e) => e.name)).toEqual(["Progetti"]);
    });

    it("reads whole files and byte ranges", async () => {
      await d.write("range.bin", Readable.from([Buffer.from("0123456789")]), 10);
      expect((await readAll(await d.read("range.bin"))).toString()).toBe("0123456789");
      expect((await readAll(await d.read("range.bin", { start: 2, end: 5 }))).toString()).toBe("2345");
      expect((await readAll(await d.read("range.bin", { start: 7, end: 100 }))).toString()).toBe("789");
      await expect(d.read("range.bin", { start: 50, end: 60 })).rejects.toBeInstanceOf(UserError);
      await expect(d.read("nope.bin")).rejects.toBeInstanceOf(DriveNotFoundError);
      await expect(d.read("Progetti")).rejects.toBeInstanceOf(DriveNotFoundError);
    });

    it("replaces an existing file", async () => {
      await d.write("replace.txt", Readable.from([Buffer.from("old content")]));
      await d.write("replace.txt", Readable.from([Buffer.from("new")]));
      expect((await readAll(await d.read("replace.txt"))).toString()).toBe("new");
      expect((await d.stat("replace.txt"))?.size).toBe(3);
    });

    it("streams a 20 MB file in and out without corruption", async () => {
      const size = 20 * 1024 * 1024;
      await d.write("grande.bin", patternStream(size), size);
      expect((await d.stat("grande.bin"))?.size).toBe(size);
      const back = await readAll(await d.read("grande.bin", { start: size - 1000, end: size - 1 }));
      expect(back.length).toBe(1000);
      const expected = Buffer.alloc(1000);
      for (let i = 0; i < 1000; i++) expected[i] = (size - 1000 + i) % 65536 % 251;
      // the pattern repeats every 64 KiB block of `i % 251`, and 64 KiB is not a multiple of 251
      const block = Buffer.alloc(64 * 1024);
      for (let i = 0; i < block.length; i++) block[i] = i % 251;
      for (let i = 0; i < 1000; i++) expected[i] = block[(size - 1000 + i) % block.length];
      expect(back.equals(expected)).toBe(true);
    });

    it("refuses a body shorter than the announced size, leaving no file", async () => {
      await expect(d.write("troncato.bin", Readable.from([Buffer.from("abc")]), 10)).rejects.toThrow();
      expect(await d.stat("troncato.bin")).toBeNull();
    });

    it("refuses to write where the parent folder does not exist", async () => {
      await expect(d.write("niente/file.txt", Readable.from([Buffer.from("x")]))).rejects.toBeInstanceOf(UserError);
    });

    it("mkdir is recursive and idempotent; a file in the way is an error", async () => {
      await d.mkdir("a/b/c");
      await d.mkdir("a/b/c");
      expect(await d.stat("a/b/c")).toMatchObject({ type: "dir" });
      await d.write("a/file.txt", Readable.from([Buffer.from("x")]));
      await expect(d.mkdir("a/file.txt")).rejects.toBeInstanceOf(UserError);
      await expect(d.mkdir("a/file.txt/sotto")).rejects.toThrow();
    });

    it("moves and renames, never overwriting", async () => {
      await d.mkdir("mv");
      await d.write("mv/uno.txt", Readable.from([Buffer.from("1")]));
      await d.write("mv/due.txt", Readable.from([Buffer.from("2")]));
      await d.move("mv/uno.txt", "mv/tre.txt");
      expect(await d.stat("mv/uno.txt")).toBeNull();
      expect((await readAll(await d.read("mv/tre.txt"))).toString()).toBe("1");
      await expect(d.move("mv/tre.txt", "mv/due.txt")).rejects.toBeInstanceOf(UserError);
      expect((await readAll(await d.read("mv/due.txt"))).toString()).toBe("2");
      await expect(d.move("mv/manca.txt", "mv/x.txt")).rejects.toBeInstanceOf(DriveNotFoundError);
      await expect(d.move("mv/tre.txt", "mv/niente/x.txt")).rejects.toBeInstanceOf(UserError);
    });

    it("moves a folder with its content, but not into itself or the root", async () => {
      await d.mkdir("src/inner");
      await d.write("src/inner/f.txt", Readable.from([Buffer.from("f")]));
      await d.mkdir("dest");
      await d.move("src", "dest/src");
      expect(await d.stat("src")).toBeNull();
      expect(await d.stat("dest/src/inner/f.txt")).toMatchObject({ size: 1 });
      await expect(d.move("dest", "dest/src/dentro")).rejects.toBeInstanceOf(UserError);
      await expect(d.move("", "altro")).rejects.toBeInstanceOf(UserError);
    });

    it("removes files and folders recursively; a missing path is not an error", async () => {
      await d.mkdir("del/x/y");
      await d.write("del/x/y/f.txt", Readable.from([Buffer.from("f")]));
      await d.remove("del");
      expect(await d.stat("del")).toBeNull();
      await d.remove("del");
      await d.remove("mai-esistito.txt");
      await expect(d.remove("")).rejects.toBeInstanceOf(UserError);
    });

    it("walks every file, recursively; a file path yields itself; a missing one nothing", async () => {
      await d.mkdir("w/uno/due");
      await d.mkdir("w/vuota");
      await d.write("w/a.txt", Readable.from([Buffer.from("a")]));
      await d.write("w/uno/b.txt", Readable.from([Buffer.from("b")]));
      await d.write("w/uno/due/c.txt", Readable.from([Buffer.from("c")]));
      expect(await collectWalk(d, "w")).toEqual(["w/a.txt", "w/uno/b.txt", "w/uno/due/c.txt"]);
      expect(await collectWalk(d, "w/a.txt")).toEqual(["w/a.txt"]);
      expect(await collectWalk(d, "w/manca")).toEqual([]);
    });

    it("rejects malicious paths before touching anything", async () => {
      const bad = ["../x", "a/../../x", "..", "a/..", "a\\b", "a\0b", "\n"];
      for (const p of bad) {
        await expect(d.stat(p), p).rejects.toBeInstanceOf(UserError);
        await expect(d.list(p), p).rejects.toBeInstanceOf(UserError);
        await expect(d.remove(p), p).rejects.toBeInstanceOf(UserError);
        await expect(d.write(p, Readable.from([Buffer.from("x")])), p).rejects.toBeInstanceOf(UserError);
        await expect(d.move("range.bin", p), p).rejects.toBeInstanceOf(UserError);
      }
    });

    it("treats percent sequences as literal names, never as dots", async () => {
      await d.write("%2e%2e", Readable.from([Buffer.from("lit")]));
      await d.mkdir("%2e%2e%2f");
      expect((await readAll(await d.read("%2e%2e"))).toString()).toBe("lit");
      expect(await d.stat("%2e%2e%2f")).toMatchObject({ type: "dir" });
      expect((await d.list("")).map((e) => e.name)).toContain("%2e%2e");
      const { stat } = await import("node:fs/promises");
      for (const name of ["%2e%2e", "%2e%2e%2f", ".."]) {
        const hit = await stat(path.join(h.outside, name)).then(() => true, () => false);
        // ".." always exists as a directory entry: only the literal names must not
        if (name !== "..") expect(hit, name).toBe(false);
      }
    });

    it("reports space (numbers or nulls)", async () => {
      const s = await d.space();
      for (const v of [s.usedBytes, s.freeBytes]) expect(v === null || (Number.isFinite(v) && v >= 0)).toBe(true);
    });
  });
}

driverSuite("LocalDriver", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "drv-local-"));
  const root = path.join(dir, "root");
  return {
    driver: new LocalDriver(root),
    cleanup: () => rm(dir, { recursive: true, force: true }),
    outside: dir,
  };
});

const variants: [string, FakeWebDavOptions, string][] = [
  ["prefix D:", { prefix: "D" }, "/crm-file"],
  ["prefix d:", { prefix: "d" }, "/crm-file"],
  ["default namespace", { prefix: "" }, "/crm-file/"],
  ["base path, nested root, server ignores Range", { prefix: "D", basePath: "/dav", ignoreRange: true }, "/box/crm file"],
];
for (const [label, opts, root] of variants) {
  driverSuite(`WebDavDriver (${label})`, async () => {
    const fake = await startFakeWebDav(opts);
    return {
      driver: new WebDavDriver({ url: fake.url, user: fake.user, pass: fake.pass, root }),
      cleanup: () => fake.close(),
      outside: fake.dir,
    };
  });
}

describe("LocalDriver: symbolic links", () => {
  let dir: string;
  let driver: LocalDriver;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "drv-link-"));
    await mkdir(path.join(dir, "root"));
    await mkdir(path.join(dir, "outside"));
    await writeFile(path.join(dir, "outside", "segreto.txt"), "segreto");
    await symlink(path.join(dir, "outside"), path.join(dir, "root", "fuga"));
    await symlink(path.join(dir, "outside", "segreto.txt"), path.join(dir, "root", "file-link.txt"));
    await symlink(path.join(dir, "outside", "non-esiste.txt"), path.join(dir, "root", "pendente.txt"));
    await writeFile(path.join(dir, "root", "reale.txt"), "ok");
    driver = new LocalDriver(path.join(dir, "root"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("does not list links and cannot be led out through them", async () => {
    expect((await driver.list("")).map((e) => e.name)).toEqual(["reale.txt"]);
    await expect(driver.list("fuga")).rejects.toBeInstanceOf(UserError);
    await expect(driver.read("fuga/segreto.txt")).rejects.toBeInstanceOf(UserError);
    await expect(driver.stat("file-link.txt")).resolves.toBeNull();
    await expect(driver.read("file-link.txt")).rejects.toBeInstanceOf(DriveNotFoundError);
    await expect(driver.write("fuga/nuovo.txt", Readable.from([Buffer.from("x")]))).rejects.toBeInstanceOf(UserError);
    await expect(driver.write("pendente.txt", Readable.from([Buffer.from("x")]))).rejects.toBeInstanceOf(UserError);
    await expect(driver.mkdir("fuga/sotto")).rejects.toBeInstanceOf(UserError);
    await expect(driver.remove("fuga/segreto.txt")).rejects.toBeInstanceOf(UserError);
    await expect(driver.move("reale.txt", "fuga/reale.txt")).rejects.toBeInstanceOf(UserError);
    const { readFile, stat } = await import("node:fs/promises");
    expect(await readFile(path.join(dir, "outside", "segreto.txt"), "utf8")).toBe("segreto");
    await expect(stat(path.join(dir, "outside", "nuovo.txt"))).rejects.toThrow();
  });

  it("removing a link removes the link, not its target", async () => {
    await driver.remove("file-link.txt");
    const { readFile } = await import("node:fs/promises");
    expect(await readFile(path.join(dir, "outside", "segreto.txt"), "utf8")).toBe("segreto");
  });
});

describe("WebDavDriver: configuration and answers", () => {
  let fake: FakeWebDav;
  afterAll(async () => fake?.close());

  it("drops hrefs outside the root, with dot segments or encoded slashes", async () => {
    fake = await startFakeWebDav({
      extraHrefs: ["/altro/fuori.txt", "/crm/../etc/passwd", "/crm/a%2F..%2Fb", "/crm/%2e%2e/x", "http://evil.example/crm/x.txt", "/crm/ok-ma-no.txt"],
    });
    // the fake serves the base itself as the root of the listing: with root "/crm" nothing real exists
    const d = new WebDavDriver({ url: fake.url, user: fake.user, pass: fake.pass, root: "/crm" });
    const list = await d.list("");
    expect(list.map((e) => e.path)).toEqual(["ok-ma-no.txt"]);
  });

  it("answers wrong credentials with an Italian error that does not leak them", async () => {
    const f2 = await startFakeWebDav();
    try {
      const d = new WebDavDriver({ url: f2.url, user: "tester", pass: "sbagliata-123", root: "/crm" });
      const err = await d.list("").catch((e) => e);
      expect(err).toBeInstanceOf(UserError);
      expect(err.message).toBe("Credenziali Hetzner non valide");
      expect(await d.check()).toEqual({ ok: false, error: "Credenziali Hetzner non valide" });
      expect(JSON.stringify(err.message)).not.toContain("sbagliata");
    } finally {
      await f2.close();
    }
  });

  it("reports an unreachable server without the address or the credentials", async () => {
    const d = new WebDavDriver({ url: "http://127.0.0.1:1", user: "utente-x", pass: "password-y", root: "/crm" });
    const r = await d.check();
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toMatch(/non raggiungibile/);
      expect(r.error).not.toMatch(/127\.0\.0\.1|utente-x|password-y/);
    }
  });

  it("reads the quota of RFC 4331 and tolerates its absence", async () => {
    const f3 = await startFakeWebDav({ quota: { used: 1234, available: 98765 } });
    try {
      const d = new WebDavDriver({ url: f3.url, user: f3.user, pass: f3.pass, root: "/q" });
      await d.mkdir("");
      expect(await d.space()).toEqual({ usedBytes: 1234, freeBytes: 98765 });
    } finally {
      await f3.close();
    }
    const f4 = await startFakeWebDav();
    try {
      const d = new WebDavDriver({ url: f4.url, user: f4.user, pass: f4.pass, root: "/q" });
      await d.mkdir("");
      expect(await d.space()).toEqual({ usedBytes: null, freeBytes: null });
    } finally {
      await f4.close();
    }
  });

  it("uses MKCOL for the root on first use and sends encoded segments only inside the root", async () => {
    const f5 = await startFakeWebDav();
    try {
      const d = new WebDavDriver({ url: f5.url, user: f5.user, pass: f5.pass, root: "/crm-file" });
      await d.mkdir("Cartella con spazi/è");
      const paths = f5.requests.map((r) => r.path);
      expect(paths.every((p) => p.startsWith("/crm-file"))).toBe(true);
      expect(await d.stat("Cartella con spazi/è")).toMatchObject({ type: "dir", name: "è" });
    } finally {
      await f5.close();
    }
  });
});

describe("parseMultistatus", () => {
  it("handles prefixes, attributes, entities and CDATA", () => {
    const xml = `<?xml version="1.0"?>
      <ns0:multistatus xmlns:ns0="DAV:">
        <ns0:response><ns0:href>/r/a%20b%26c.txt</ns0:href><ns0:propstat><ns0:prop>
          <ns0:resourcetype/><ns0:getcontentlength>42</ns0:getcontentlength>
          <ns0:getlastmodified>Wed, 01 Jan 2025 10:00:00 GMT</ns0:getlastmodified></ns0:prop></ns0:propstat></ns0:response>
        <ns0:response><ns0:href><![CDATA[/r/cartella/]]></ns0:href><ns0:propstat><ns0:prop>
          <ns0:resourcetype><ns0:collection xmlns:x="y"/></ns0:resourcetype></ns0:prop></ns0:propstat></ns0:response>
      </ns0:multistatus>`;
    const props = parseMultistatus(xml);
    expect(props).toHaveLength(2);
    expect(props[0]).toMatchObject({ segments: ["r", "a b&c.txt"], isDir: false, size: 42 });
    expect(props[0].modifiedAt?.toISOString()).toBe("2025-01-01T10:00:00.000Z");
    expect(props[1]).toMatchObject({ segments: ["r", "cartella"], isDir: true, size: null });
  });

  it("ignores garbage and malformed percent-encoding", () => {
    expect(parseMultistatus("not xml")).toEqual([]);
    expect(parseMultistatus("<D:response><D:href>/a/%E0%A4%A</D:href></D:response>")).toEqual([]);
  });
});

describe("normalizeDrivePath / sanitizeEntryName", () => {
  it("normalizes slashes and dots", () => {
    expect(normalizeDrivePath("a//b/./c/")).toBe("a/b/c");
    expect(normalizeDrivePath("")).toBe("");
    expect(normalizeDrivePath("/")).toBe("");
    expect(normalizeDrivePath("/uno/due")).toBe("uno/due");
    expect(normalizeDrivePath("città/è")).toBe("città/è");
    expect(normalizeDrivePath("%2e%2e")).toBe("%2e%2e");
  });

  it("rejects traversal, controls, backslashes and oversized input", () => {
    for (const bad of ["..", "a/../b", "../a", "a\\b", "a\0b", "a\tb", "a\x7fb", "x".repeat(256), "ü".repeat(128), `${"a/".repeat(600)}z`]) {
      expect(() => normalizeDrivePath(bad), JSON.stringify(bad.slice(0, 20))).toThrow(UserError);
    }
    expect(normalizeDrivePath("x".repeat(255))).toHaveLength(255);
  });

  it("sanitizes entry names", () => {
    expect(sanitizeEntryName("  foto.jpg ")).toBe("foto.jpg");
    expect(sanitizeEntryName("a/b\\c.txt")).toBe("a_b_c.txt");
    expect(sanitizeEntryName("a\u0000b\nc")).toBe("abc");
    for (const bad of ["", "  ", ".", "..", "\u0000"]) expect(() => sanitizeEntryName(bad)).toThrow(UserError);
    const long = sanitizeEntryName(`${"é".repeat(200)}.pdf`);
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(255);
    expect(long.endsWith(".pdf")).toBe(true);
  });
});
