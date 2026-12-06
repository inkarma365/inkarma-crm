import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readdir, readFile, rm, stat, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { UserError } from "@/server/errors";
import { completeUpload, cancelUpload, cleanupTempUploads, createUpload, receiveChunk, UPLOAD_CHUNK_SIZE, UploadIncompleteError, uploadsTmpDir, UploadNotFoundError } from "@/server/files/uploads";
import { configuredStorages, getDriver } from "@/server/files/storage";
import { startFakeWebDav, type FakeWebDav } from "../helpers/fake-webdav";

const MB = 1024 * 1024;
const ENV_KEYS = ["DATA_DIR", "FILES_LOCAL_ROOT", "FILES_MAX_UPLOAD_MB", "HETZNER_WEBDAV_URL", "HETZNER_WEBDAV_USER", "HETZNER_WEBDAV_PASS", "HETZNER_WEBDAV_ROOT"] as const;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

let dir: string;
let fake: FakeWebDav;

beforeAll(async () => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  dir = await mkdtemp(path.join(tmpdir(), "uploads-test-"));
  fake = await startFakeWebDav();
});
afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await fake.close();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => {
  process.env.DATA_DIR = path.join(dir, "data");
  process.env.FILES_LOCAL_ROOT = path.join(dir, "files");
  delete process.env.FILES_MAX_UPLOAD_MB;
  process.env.HETZNER_WEBDAV_URL = fake.url;
  process.env.HETZNER_WEBDAV_USER = fake.user;
  process.env.HETZNER_WEBDAV_PASS = fake.pass;
  process.env.HETZNER_WEBDAV_ROOT = "/crm-file";
});
afterEach(async () => {
  // no upload survives its test
  for (const s of (globalThis as unknown as { __driveUploads?: Map<string, unknown> }).__driveUploads?.keys() ?? []) {
    (globalThis as unknown as { __driveUploads: Map<string, unknown> }).__driveUploads.delete(s);
  }
  await rm(path.join(dir, "data"), { recursive: true, force: true });
});

const U = "user-1";

function content(size: number): Buffer {
  const b = Buffer.alloc(size);
  for (let i = 0; i < size; i++) b[i] = (i * 31 + (i >> 8)) & 0xff;
  return b;
}
const piece = (data: Buffer, i: number) => Readable.from([data.subarray(i * UPLOAD_CHUNK_SIZE, (i + 1) * UPLOAD_CHUNK_SIZE)]);

describe("storage configuration", () => {
  it("lists both storages and flags Hetzner as not configured without the variables", () => {
    expect(configuredStorages()).toEqual([
      { id: "locale", label: "Disco del server", configured: true },
      { id: "hetzner", label: "Hetzner Storage Box", configured: true },
    ]);
    delete process.env.HETZNER_WEBDAV_PASS;
    expect(configuredStorages().find((s) => s.id === "hetzner")?.configured).toBe(false);
    expect(() => getDriver("hetzner")).toThrow(UserError);
  });

  it("caches a driver per configuration", () => {
    expect(getDriver("locale")).toBe(getDriver("locale"));
    expect(getDriver("hetzner")).toBe(getDriver("hetzner"));
    const before = getDriver("locale");
    process.env.FILES_LOCAL_ROOT = path.join(dir, "altra");
    expect(getDriver("locale")).not.toBe(before);
  });
});

for (const storage of ["locale", "hetzner"] as const) {
  describe(`chunked upload to ${storage}`, () => {
    it("accepts pieces out of order and assembles the file", async () => {
      const data = content(2 * UPLOAD_CHUNK_SIZE + 1234);
      const { uploadId, chunkSize, totalChunks } = await createUpload({ storage, dir: "", name: "grande.bin", size: data.length }, U);
      expect(chunkSize).toBe(8 * MB);
      expect(totalChunks).toBe(3);
      expect(await receiveChunk(uploadId, U, 2, piece(data, 2))).toEqual({ received: 1, total: 3 });
      expect(await receiveChunk(uploadId, U, 0, piece(data, 0))).toEqual({ received: 2, total: 3 });
      expect(await receiveChunk(uploadId, U, 0, piece(data, 0))).toEqual({ received: 2, total: 3 }); // a retry
      expect(await receiveChunk(uploadId, U, 1, piece(data, 1))).toEqual({ received: 3, total: 3 });
      const done = await completeUpload(uploadId, U);
      expect(done).toEqual({ path: "grande.bin", name: "grande.bin" });
      const back = Buffer.concat(await collect(await getDriver(storage).read("grande.bin")));
      expect(back.equals(data)).toBe(true);
      // the temporary file is gone and the session too
      expect(await readdir(uploadsTmpDir())).toEqual([]);
      await expect(completeUpload(uploadId, U)).rejects.toBeInstanceOf(UploadNotFoundError);
      await getDriver(storage).remove("grande.bin");
    });

    it("gives a free name when the file exists, and uploads into a subfolder", async () => {
      const driver = getDriver(storage);
      await driver.mkdir("Clienti");
      const up = async () => {
        const { uploadId } = await createUpload({ storage, dir: "Clienti", name: "nota.txt", size: 5 }, U);
        await receiveChunk(uploadId, U, 0, Readable.from([Buffer.from("ciao!")]));
        return (await completeUpload(uploadId, U)).path;
      };
      expect(await up()).toBe("Clienti/nota.txt");
      expect(await up()).toBe("Clienti/nota (1).txt");
      expect(await up()).toBe("Clienti/nota (2).txt");
      await driver.remove("Clienti");
    });

    it("reports the missing pieces on complete and keeps the upload", async () => {
      const data = content(UPLOAD_CHUNK_SIZE + 10);
      const { uploadId } = await createUpload({ storage, dir: "", name: "x.bin", size: data.length }, U);
      await receiveChunk(uploadId, U, 1, piece(data, 1));
      const err = await completeUpload(uploadId, U).catch((e) => e);
      expect(err).toBeInstanceOf(UploadIncompleteError);
      expect(err.missing).toEqual([0]);
      await receiveChunk(uploadId, U, 0, piece(data, 0));
      await expect(completeUpload(uploadId, U)).resolves.toMatchObject({ path: "x.bin" });
      await getDriver(storage).remove("x.bin");
    });

    it("refuses pieces of the wrong size and does not count them", async () => {
      const data = content(UPLOAD_CHUNK_SIZE + 10);
      const { uploadId } = await createUpload({ storage, dir: "", name: "y.bin", size: data.length }, U);
      await expect(receiveChunk(uploadId, U, 0, Readable.from([data.subarray(0, 1000)]))).rejects.toThrow(/incompleto/);
      await expect(receiveChunk(uploadId, U, 0, Readable.from([content(UPLOAD_CHUNK_SIZE + 1)]))).rejects.toThrow(/più grande/);
      await expect(receiveChunk(uploadId, U, 1, Readable.from([content(11)]))).rejects.toThrow(/più grande/);
      await expect(receiveChunk(uploadId, U, 2, Readable.from([Buffer.from("x")]))).rejects.toThrow(/Numero del pezzo/);
      await expect(receiveChunk(uploadId, U, -1, Readable.from([Buffer.from("x")]))).rejects.toThrow(/Numero del pezzo/);
      const err = await completeUpload(uploadId, U).catch((e) => e);
      expect(err.missing).toEqual([0, 1]);
      await cancelUpload(uploadId, U);
    });

    it("handles an empty file", async () => {
      const { uploadId, totalChunks } = await createUpload({ storage, dir: "", name: "vuoto.txt", size: 0 }, U);
      expect(totalChunks).toBe(0);
      await completeUpload(uploadId, U);
      expect((await getDriver(storage).stat("vuoto.txt"))?.size).toBe(0);
      await getDriver(storage).remove("vuoto.txt");
    });
  });
}

describe("upload rules", () => {
  it("cancelling removes the temporary file; a stranger sees nothing", async () => {
    const { uploadId } = await createUpload({ storage: "locale", dir: "", name: "a.bin", size: 100 }, U);
    expect(await readdir(uploadsTmpDir())).toEqual([uploadId]);
    await expect(receiveChunk(uploadId, "other", 0, Readable.from([Buffer.alloc(100)]))).rejects.toBeInstanceOf(UploadNotFoundError);
    await expect(cancelUpload(uploadId, "other")).rejects.toBeInstanceOf(UploadNotFoundError);
    await cancelUpload(uploadId, U);
    expect(await readdir(uploadsTmpDir())).toEqual([]);
    await cancelUpload(uploadId, U); // again: nothing to do
    await expect(receiveChunk(uploadId, U, 0, Readable.from([Buffer.alloc(100)]))).rejects.toBeInstanceOf(UploadNotFoundError);
  });

  it("checks the storage, the folder, the name and the size at the start", async () => {
    delete process.env.HETZNER_WEBDAV_URL;
    await expect(createUpload({ storage: "hetzner", dir: "", name: "a", size: 1 }, U)).rejects.toThrow(/non è configurato/);
    await expect(createUpload({ storage: "locale", dir: "manca", name: "a", size: 1 }, U)).rejects.toThrow(/non esiste/);
    await expect(createUpload({ storage: "locale", dir: "../fuori", name: "a", size: 1 }, U)).rejects.toThrow(/non valido/);
    await expect(createUpload({ storage: "locale", dir: "", name: "..", size: 1 }, U)).rejects.toThrow(/Nome non valido/);
    for (const size of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 10]) {
      await expect(createUpload({ storage: "locale", dir: "", name: "a", size }, U), String(size)).rejects.toBeInstanceOf(UserError);
    }
    const f = getDriver("locale");
    await f.write("file.txt", Readable.from([Buffer.from("x")]));
    await expect(createUpload({ storage: "locale", dir: "file.txt", name: "a", size: 1 }, U)).rejects.toThrow(/non è una cartella/);
    await f.remove("file.txt");
  });

  it("enforces FILES_MAX_UPLOAD_MB and refuses when the disk is too small", async () => {
    process.env.FILES_MAX_UPLOAD_MB = "2";
    await createUpload({ storage: "locale", dir: "", name: "ok.bin", size: 2 * MB }, U).then((r) => cancelUpload(r.uploadId, U));
    await expect(createUpload({ storage: "locale", dir: "", name: "no.bin", size: 2 * MB + 1 }, U)).rejects.toThrow(/limite di 2 MB/);
    process.env.FILES_MAX_UPLOAD_MB = String(1024 * 1024 * 1024); // far more than any disk has
    await expect(createUpload({ storage: "locale", dir: "", name: "enorme.bin", size: 1024 * 1024 * 1024 * 1024 * 1024 }, U)).rejects.toThrow(/Spazio insufficiente/);
  });

  it("keeps the upload when the storage fails, so complete can be retried; no half file is left", async () => {
    const { uploadId } = await createUpload({ storage: "hetzner", dir: "", name: "r.txt", size: 3 }, U);
    await receiveChunk(uploadId, U, 0, Readable.from([Buffer.from("abc")]));
    process.env.HETZNER_WEBDAV_PASS = "sbagliata";
    await expect(completeUpload(uploadId, U)).rejects.toThrow(/Credenziali/);
    process.env.HETZNER_WEBDAV_PASS = fake.pass;
    await expect(completeUpload(uploadId, U)).resolves.toMatchObject({ path: "r.txt" });
    await getDriver("hetzner").remove("r.txt");
  });

  it("a failed re-send of an accepted piece makes it missing again", async () => {
    const { uploadId } = await createUpload({ storage: "locale", dir: "", name: "rs.txt", size: 4 }, U);
    await receiveChunk(uploadId, U, 0, Readable.from([Buffer.from("abcd")]));
    await expect(receiveChunk(uploadId, U, 0, Readable.from([Buffer.from("xy")]))).rejects.toThrow(/incompleto/);
    await expect(completeUpload(uploadId, U)).rejects.toBeInstanceOf(UploadIncompleteError);
    await receiveChunk(uploadId, U, 0, Readable.from([Buffer.from("abcd")]));
    await expect(completeUpload(uploadId, U)).resolves.toMatchObject({ path: "rs.txt" });
    expect(await readFile(path.join(dir, "files", "rs.txt"), "utf8")).toBe("abcd");
    await getDriver("locale").remove("rs.txt");
  });

  it("two uploads of the same name completing together get different names", async () => {
    const ids = await Promise.all(["uno", "due"].map(async (text) => {
      const { uploadId } = await createUpload({ storage: "locale", dir: "", name: "doppio.txt", size: 3 }, U);
      await receiveChunk(uploadId, U, 0, Readable.from([Buffer.from(text)]));
      return uploadId;
    }));
    const done = await Promise.all(ids.map((id) => completeUpload(id, U)));
    expect(done.map((d) => d.name).sort()).toEqual(["doppio (1).txt", "doppio.txt"]);
    const texts = await Promise.all(done.map((d) => readFile(path.join(dir, "files", d.path), "utf8")));
    expect(texts.sort()).toEqual(["due", "uno"]);
    for (const d of done) await getDriver("locale").remove(d.path);
  });

  it("cleanup removes sessions and orphan files older than 24 hours only", async () => {
    const fresh = await createUpload({ storage: "locale", dir: "", name: "fresca.bin", size: 10 }, U);
    const old = await createUpload({ storage: "locale", dir: "", name: "vecchia.bin", size: 10 }, U);
    const orphan = path.join(uploadsTmpDir(), "orfano");
    const young = path.join(uploadsTmpDir(), "giovane");
    await writeFile(orphan, "x");
    await writeFile(young, "x");
    const longAgo = new Date(Date.now() - 30 * 3600_000);
    await utimes(orphan, longAgo, longAgo);
    expect(await cleanupTempUploads(new Date())).toBe(1); // only the orphan
    const in25h = new Date(Date.now() + 25 * 3600_000);
    // everything is now older than 24 hours: both sessions and the young file
    expect(await cleanupTempUploads(in25h)).toBe(3);
    expect(await readdir(uploadsTmpDir())).toEqual([]);
    await expect(completeUpload(fresh.uploadId, U)).rejects.toBeInstanceOf(UploadNotFoundError);
    await expect(completeUpload(old.uploadId, U)).rejects.toBeInstanceOf(UploadNotFoundError);
    expect((await stat(uploadsTmpDir())).isDirectory()).toBe(true);
    void readFile;
  });
});

async function collect(r: Readable): Promise<Buffer[]> {
  const out: Buffer[] = [];
  for await (const c of r) out.push(c as Buffer);
  return out;
}
