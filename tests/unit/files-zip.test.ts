import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import { crc32, inflateRawSync } from "node:zlib";
import { LocalDriver } from "@/server/files/local-driver";
import { zipStream } from "@/server/files/zip";

const run = promisify(execFile);

async function toBuffer(s: AsyncIterable<Buffer>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of s) chunks.push(c);
  return Buffer.concat(chunks);
}

type ReadEntry = { name: string; method: number; flags: number; data: Buffer; crcOk: boolean; dirAttr: boolean };

/** A minimal reader (classic zip only, through the central directory): independent of the writer. */
function readZip(zip: Buffer): ReadEntry[] {
  let eocd = -1;
  for (let i = zip.length - 22; i >= 0; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  expect(eocd).toBeGreaterThanOrEqual(0);
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  const out: ReadEntry[] = [];
  for (let n = 0; n < count; n++) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const flags = zip.readUInt16LE(at + 8);
    const method = zip.readUInt16LE(at + 10);
    const crc = zip.readUInt32LE(at + 16);
    const csize = zip.readUInt32LE(at + 20);
    const usize = zip.readUInt32LE(at + 24);
    const nameLen = zip.readUInt16LE(at + 28);
    const extraLen = zip.readUInt16LE(at + 30);
    const commentLen = zip.readUInt16LE(at + 32);
    const attr = zip.readUInt32LE(at + 38);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    expect(zip.readUInt32LE(local)).toBe(0x04034b50);
    const lName = zip.readUInt16LE(local + 26);
    const lExtra = zip.readUInt16LE(local + 28);
    const start = local + 30 + lName + lExtra;
    const raw = zip.subarray(start, start + csize);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    expect(data.length).toBe(usize);
    out.push({ name, method, flags, data, crcOk: crc32(data) === crc, dirAttr: (attr & 0x10) !== 0 });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe("zipStream", () => {
  let dir: string;
  let driver: LocalDriver;
  const big = randomBytes(300_000); // incompressible
  const text = Buffer.from("riga di testo ripetuta\n".repeat(5000));

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "zip-test-"));
    const root = path.join(dir, "root");
    await mkdir(path.join(root, "Clienti/Rossi/vuota"), { recursive: true });
    await mkdir(path.join(root, "Altro"), { recursive: true });
    await writeFile(path.join(root, "Clienti/Rossi/nota è città.txt"), text);
    await writeFile(path.join(root, "Clienti/Rossi/foto.jpg"), big);
    await writeFile(path.join(root, "Clienti/vuoto.bin"), "");
    await writeFile(path.join(root, "Altro/x.csv"), "a,b\n1,2\n");
    await writeFile(path.join(root, "singolo.txt"), "ciao");
    driver = new LocalDriver(root);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("zips a folder: names relative to its parent, UTF-8, empty folders, store vs deflate, CRCs", async () => {
    const zip = await toBuffer(zipStream(driver, ["Clienti"]));
    const entries = readZip(zip);
    const names = entries.map((e) => e.name).sort();
    expect(names).toEqual(["Clienti/Rossi/foto.jpg", "Clienti/Rossi/nota è città.txt", "Clienti/Rossi/vuota/", "Clienti/vuoto.bin"]);
    for (const e of entries) {
      expect(e.crcOk, e.name).toBe(true);
      expect(e.flags & 0x0800, e.name).toBe(0x0800);
    }
    const by = Object.fromEntries(entries.map((e) => [e.name, e]));
    expect(by["Clienti/Rossi/nota è città.txt"].method).toBe(8);
    expect(by["Clienti/Rossi/nota è città.txt"].data.equals(text)).toBe(true);
    expect(by["Clienti/Rossi/foto.jpg"].method).toBe(0);
    expect(by["Clienti/Rossi/foto.jpg"].data.equals(big)).toBe(true);
    expect(by["Clienti/Rossi/vuota/"].dirAttr).toBe(true);
    expect(by["Clienti/vuoto.bin"].data.length).toBe(0);
  });

  it("mixes files and folders from different places keeping their structure", async () => {
    const entries = readZip(await toBuffer(zipStream(driver, ["Altro", "singolo.txt", "Altro/x.csv", "Altro", "Clienti/Rossi/foto.jpg"])));
    // common parent is the root: nested and duplicate selections are not repeated
    expect(entries.map((e) => e.name).sort()).toEqual(["Altro/x.csv", "Clienti/Rossi/foto.jpg", "singolo.txt"]);
  });

  it("a single file or folders from one parent get bare names", async () => {
    expect(readZip(await toBuffer(zipStream(driver, ["Clienti/Rossi/foto.jpg"]))).map((e) => e.name)).toEqual(["foto.jpg"]);
    const two = readZip(await toBuffer(zipStream(driver, ["Clienti/Rossi/vuota", "Clienti/Rossi/nota è città.txt"]))).map((e) => e.name).sort();
    expect(two).toEqual(["nota è città.txt", "vuota/"]);
  });

  it("fails the stream when a path does not exist", async () => {
    await expect(toBuffer(zipStream(driver, ["manca"]))).rejects.toThrow();
  });

  it("streams a big file without holding it (20 MB, deflate and store)", async () => {
    const root = path.join(dir, "root");
    await writeFile(path.join(root, "grande.txt"), Buffer.alloc(20 * 1024 * 1024, "abcdefghij\n"));
    await writeFile(path.join(root, "grande.mp4"), Buffer.alloc(20 * 1024 * 1024, 7));
    const entries = readZip(await toBuffer(zipStream(driver, ["grande.txt", "grande.mp4"])));
    expect(entries.map((e) => [e.name, e.method, e.crcOk, e.data.length]).sort()).toEqual([
      ["grande.mp4", 0, true, 20 * 1024 * 1024],
      ["grande.txt", 8, true, 20 * 1024 * 1024],
    ]);
  });

  describe("with unzip / python zipfile", () => {
    async function hasTool(cmd: string, args: string[]): Promise<boolean> {
      return run(cmd, args).then(() => true, () => false);
    }
    let unzip = false;
    let python = false;
    beforeAll(async () => {
      unzip = await hasTool("unzip", ["-v"]);
      python = await hasTool("python3", ["-V"]);
    });

    for (const force of [false, true]) {
      it(`the archive opens and tests clean (${force ? "ZIP64 structures" : "classic"})`, async (ctx) => {
        if (!unzip && !python) ctx.skip();
        const zip = await toBuffer(zipStream(driver, ["Clienti", "Altro"], { forceZip64: force }));
        const file = path.join(dir, force ? "z64.zip" : "z.zip");
        await writeFile(file, zip);
        if (unzip) {
          const r = await run("unzip", ["-t", file]);
          expect(r.stdout).toMatch(/No errors detected/);
        }
        if (python) {
          const code = [
            "import sys, zipfile",
            "z = zipfile.ZipFile(sys.argv[1])",
            "bad = z.testzip()",
            "assert bad is None, bad",
            "print('|'.join(sorted(z.namelist())))",
          ].join("\n");
          const r = await run("python3", ["-I", "-c", code, file]);
          expect(r.stdout.trim()).toBe(
            ["Altro/x.csv", "Clienti/Rossi/foto.jpg", "Clienti/Rossi/nota è città.txt", "Clienti/Rossi/vuota/", "Clienti/vuoto.bin"].join("|"),
          );
        }
      });
    }
  });
});
