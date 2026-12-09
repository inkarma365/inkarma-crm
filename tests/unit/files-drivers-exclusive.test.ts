import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LocalDriver } from "@/server/files/local-driver";
import { DriveExistsError, DriveNotFoundError } from "@/server/files/paths";
import type { StorageDriver } from "@/server/files/types";
import { WebDavDriver } from "@/server/files/webdav-driver";
import { startFakeWebDav } from "../helpers/fake-webdav";

const body = (s: string) => Readable.from([Buffer.from(s)]);

async function text(d: StorageDriver, p: string): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of await d.read(p)) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString();
}

/** "No overwrite" contract, the same for both drivers. */
function suite(name: string, make: () => Promise<{ driver: StorageDriver; cleanup: () => Promise<void> }>) {
  describe(`${name}: exclusive operations`, () => {
    let d: StorageDriver;
    let cleanup: () => Promise<void>;
    beforeAll(async () => {
      ({ driver: d, cleanup } = await make());
      await d.mkdir("");
    });
    afterAll(() => cleanup());

    it("write exclusive creates, then refuses to replace and keeps the old content", async () => {
      await d.write("uno.txt", body("primo"), 5, { exclusive: true });
      await expect(d.write("uno.txt", body("secondo"), 7, { exclusive: true })).rejects.toBeInstanceOf(DriveExistsError);
      expect(await text(d, "uno.txt")).toBe("primo");
      // the non-exclusive call keeps replacing (the file browser relies on it)
      await d.write("uno.txt", body("terzo"), 5);
      expect(await text(d, "uno.txt")).toBe("terzo");
      expect((await d.list("")).map((e) => e.name)).toEqual(["uno.txt"]);
    });

    it("write exclusive onto a folder is a DriveExistsError", async () => {
      await d.mkdir("cart");
      await expect(d.write("cart", body("x"), 1, { exclusive: true })).rejects.toBeInstanceOf(DriveExistsError);
    });

    it("mkdir exclusive: not recursive, refuses an existing name", async () => {
      await d.mkdir("a", { exclusive: true });
      await expect(d.mkdir("a", { exclusive: true })).rejects.toBeInstanceOf(DriveExistsError);
      await expect(d.mkdir("manca/figlia", { exclusive: true })).rejects.toBeInstanceOf(DriveNotFoundError);
      await d.mkdir("a/b", { exclusive: true });
      expect(await d.stat("manca")).toBeNull();
    });

    it("move refuses an existing target with DriveExistsError, for a file and for a folder", async () => {
      await d.write("m1.txt", body("m1"), 2, { exclusive: true });
      await d.write("m2.txt", body("m2"), 2, { exclusive: true });
      await expect(d.move("m1.txt", "m2.txt")).rejects.toBeInstanceOf(DriveExistsError);
      expect(await text(d, "m2.txt")).toBe("m2");
      await expect(d.move("a", "cart")).rejects.toBeInstanceOf(DriveExistsError);
      await d.move("m1.txt", "a/m1.txt");
      expect(await text(d, "a/m1.txt")).toBe("m1");
      expect(await d.stat("m1.txt")).toBeNull();
    });
  });
}

suite("LocalDriver", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "drv-excl-"));
  return { driver: new LocalDriver(path.join(dir, "root")), cleanup: () => rm(dir, { recursive: true, force: true }) };
});

suite("WebDavDriver", async () => {
  const fake = await startFakeWebDav({ prefix: "D" });
  return { driver: new WebDavDriver({ url: fake.url, user: fake.user, pass: fake.pass, root: "/crm-file" }), cleanup: () => fake.close() };
});

describe("LocalDriver: exclusive write is atomic", () => {
  it("a file appearing after the first check is not replaced", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "drv-race-"));
    try {
      const root = path.join(dir, "root");
      await mkdir(root);
      const d = new LocalDriver(root);
      // the body is read slowly: the other file lands while the temporary copy is being written
      const slow = new Readable({
        read() {
          setTimeout(async () => {
            await writeFile(path.join(root, "gara.txt"), "vincitore");
            this.push(Buffer.from("perdente"));
            this.push(null);
          }, 20);
        },
      });
      await expect(d.write("gara.txt", slow, 8, { exclusive: true })).rejects.toBeInstanceOf(DriveExistsError);
      expect(await readFile(path.join(root, "gara.txt"), "utf8")).toBe("vincitore");
      expect((await d.list("")).map((e) => e.name)).toEqual(["gara.txt"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
