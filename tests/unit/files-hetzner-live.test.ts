// Runs only when HETZNER_WEBDAV_URL is in the environment (it talks to the real Storage Box, inside
// <ROOT>/_test-<random>/, which is removed at the end). Never prints addresses or credentials.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { getDriver } from "@/server/files/storage";
import type { StorageDriver } from "@/server/files/types";
import { zipStream } from "@/server/files/zip";

async function readAll(r: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

describe.skipIf(!process.env.HETZNER_WEBDAV_URL)("Hetzner Storage Box (live)", () => {
  const base = `_test-${randomBytes(6).toString("hex")}`;
  let d: StorageDriver;

  beforeAll(() => {
    d = getDriver("hetzner");
  });
  afterAll(async () => {
    await d?.remove(base).catch(() => undefined);
  });

  it("is reachable with the configured credentials", async () => {
    const r = await d.check();
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    const s = await d.space();
    expect(s).toHaveProperty("freeBytes");
  });

  it("creates folders, writes, lists, reads ranges, moves and walks", async () => {
    await d.mkdir(`${base}/Cartella con spazi/è`);
    const data = randomBytes(1_000_000);
    await d.write(`${base}/Cartella con spazi/è/Preventivo città n° 1.bin`, Readable.from([data]), data.length);
    const list = await d.list(`${base}/Cartella con spazi/è`);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Preventivo città n° 1.bin", type: "file", size: data.length });
    const part = await readAll(await d.read(`${base}/Cartella con spazi/è/Preventivo città n° 1.bin`, { start: 100, end: 199 }));
    expect(part.equals(data.subarray(100, 200))).toBe(true);
    await d.move(`${base}/Cartella con spazi`, `${base}/Rinominata`);
    expect(await d.stat(`${base}/Cartella con spazi`)).toBeNull();
    const walked: string[] = [];
    for await (const e of d.walk(`${base}/Rinominata`)) walked.push(e.path);
    expect(walked).toEqual([`${base}/Rinominata/è/Preventivo città n° 1.bin`]);
  });

  it("streams 20 MB up and a zip down", async () => {
    const size = 20 * 1024 * 1024;
    const block = randomBytes(1024 * 1024);
    let left = size;
    const body = new Readable({
      read() {
        if (left <= 0) return void this.push(null);
        left -= block.length;
        this.push(block);
      },
    });
    await d.write(`${base}/grande.bin`, body, size);
    expect((await d.stat(`${base}/grande.bin`))?.size).toBe(size);
    const zip = await readAll(zipStream(d, [`${base}/grande.bin`, `${base}/Rinominata`]));
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    expect(zip.length).toBeGreaterThan(size);
  });
});
