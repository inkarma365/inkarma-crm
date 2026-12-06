import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { fileShare } from "@/db/schema";
import { createShare, extendShare, resolveShareToken, revokeShare, runShareMaintenance, type CreateShareInput, type FileShare } from "@/server/files/shares";
import { addUser, kit, resetKit, TEST_SECRETS_KEY, tokenOf } from "./shares-kit";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

vi.mock("@/server/files/storage", async () => (await import("./shares-kit")).storageMock());
vi.mock("@/server/files/zip", async () => (await import("./shares-kit")).zipMock());
const cleanupTempUploads = vi.hoisted(() => vi.fn(async (now: Date) => (void now, 0)));
vi.mock("@/server/files/uploads", () => ({ cleanupTempUploads }));

let db: Db;
let clock: Date;
const T0 = new Date("2026-12-02T09:00:00Z");
const day = (n: number) => new Date(T0.getTime() + n * 86_400_000);
const mk = () => testDeps({ now: () => clock });
const row = (id: string): FileShare => db.select().from(fileShare).where(eq(fileShare.id, id)).get()!;

function transfer(folder: string, over: Partial<CreateShareInput> = {}): CreateShareInput {
  return { kind: "trasferimento", storage: "locale", paths: [`Trasferimenti/${folder}`], title: folder, expiresAt: day(7), ...over };
}

beforeEach(() => {
  cleanupTempUploads.mockClear();
  process.env.SECRETS_KEY = TEST_SECRETS_KEY;
  resetKit();
  clock = T0;
  kit.locale
    .put("Trasferimenti/t1/a.zip", "A")
    .put("Trasferimenti/t1/b.zip", "B")
    .put("Trasferimenti/t2/c.zip", "C")
    .put("Clienti/Rossi/logo.png", "PNG");
  kit.hetzner.put("Trasferimenti/h1/film.mp4", "MP4");
  db = createTestDb();
  addUser(db, "u1", "Mario Rossi");
});

describe("runShareMaintenance", () => {
  it("does nothing while nothing has expired", async () => {
    const { deps } = mk();
    await createShare(db, transfer("t1"), "u1", deps);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 0, deleted: 0 });
    expect(kit.locale.files.has("Trasferimenti/t1/a.zip")).toBe(true);
  });

  it("deletes the files of expired transfers, marks them, and leaves the others alone", async () => {
    const { deps } = mk();
    const a = await createShare(db, transfer("t1", { expiresAt: day(1) }), "u1", deps);
    const b = await createShare(db, transfer("t2", { expiresAt: day(30) }), "u1", deps);
    clock = day(2);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 1, deleted: 1 });
    expect(kit.locale.files.has("Trasferimenti/t1/a.zip")).toBe(false);
    expect(kit.locale.files.has("Trasferimenti/t1/b.zip")).toBe(false);
    expect(kit.locale.files.has("Trasferimenti/t2/c.zip")).toBe(true);
    expect(kit.locale.files.has("Clienti/Rossi/logo.png")).toBe(true);
    expect(row(a.share.id).expiredAt?.toISOString()).toBe(clock.toISOString());
    expect(row(a.share.id).filesDeletedAt?.toISOString()).toBe(clock.toISOString());
    expect(row(b.share.id)).toMatchObject({ expiredAt: null, filesDeletedAt: null });
    expect(resolveShareToken(db, tokenOf(a.url), clock)).toEqual({ ok: false, reason: "scaduto" });
  });

  it("never deletes a transfer extended while the run is busy, and guards the one being deleted", async () => {
    const { deps } = mk();
    const a = await createShare(db, transfer("t1", { expiresAt: day(1) }), "u1", deps);
    const b = await createShare(db, transfer("t2", { expiresAt: day(1) }), "u1", deps);
    clock = day(2);
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const remove = kit.locale.remove.bind(kit.locale);
    const spy = vi.spyOn(kit.locale, "remove").mockImplementation(async (p: string) => {
      if (p.startsWith("Trasferimenti/t1")) {
        started.resolve();
        await gate.promise;
      }
      return remove(p);
    });
    const run = runShareMaintenance(db, deps);
    await started.promise;
    // t1 is being deleted: no extension, no new link on its files
    expect(() => extendShare(db, a.share.id, day(30), clock)).toThrow(/fase di eliminazione/);
    await expect(
      createShare(db, { kind: "link", storage: "locale", paths: ["Trasferimenti/t1/a.zip"], title: "L", expiresAt: day(30) }, "u1", deps),
    ).rejects.toThrow(/fase di eliminazione/);
    // t2 is still waiting in the batch: the operator extends it
    extendShare(db, b.share.id, day(30), clock);
    gate.resolve();
    expect(await run).toEqual({ expired: 1, deleted: 1 });
    spy.mockRestore();
    expect(kit.locale.files.has("Trasferimenti/t2/c.zip")).toBe(true);
    expect(row(b.share.id)).toMatchObject({ expiredAt: null, filesDeletedAt: null });
    expect(row(a.share.id).filesDeletedAt?.toISOString()).toBe(clock.toISOString());
  });

  it("is idempotent", async () => {
    const { deps } = mk();
    await createShare(db, transfer("t1", { expiresAt: day(1) }), "u1", deps);
    clock = day(2);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 1, deleted: 1 });
    const removedBefore = kit.locale.removed.length;
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 0, deleted: 0 });
    expect(kit.locale.removed).toHaveLength(removedBefore);
  });

  it("expires plain links without deleting anything", async () => {
    const { deps } = mk();
    const s = await createShare(db, { kind: "link", storage: "locale", paths: ["Clienti/Rossi"], title: "L", expiresAt: day(1) }, "u1", deps);
    clock = day(2);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 1, deleted: 0 });
    expect(kit.locale.removed).toEqual([]);
    expect(kit.locale.files.has("Clienti/Rossi/logo.png")).toBe(true);
    expect(row(s.share.id)).toMatchObject({ filesDeletedAt: null });
  });

  it("keeps the files of a transfer set to keep them, and of shares without expiry", async () => {
    const { deps } = mk();
    const keep = await createShare(db, transfer("t1", { expiresAt: day(1), deleteFilesOnExpiry: false }), "u1", deps);
    await createShare(db, transfer("t2", { expiresAt: null }), "u1", deps);
    clock = day(400);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 1, deleted: 0 });
    expect(kit.locale.files.size).toBe(4);
    expect(row(keep.share.id).filesDeletedAt).toBeNull();
  });

  it("deletes revoked transfers' files at expiry too", async () => {
    const { deps } = mk();
    const s = await createShare(db, transfer("t1", { expiresAt: day(1) }), "u1", deps);
    revokeShare(db, s.share.id, T0);
    clock = day(2);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 1, deleted: 1 });
  });

  it("works per storage", async () => {
    const { deps } = mk();
    await createShare(db, transfer("h1", { storage: "hetzner", expiresAt: day(1) }), "u1", deps);
    clock = day(2);
    await runShareMaintenance(db, deps);
    expect(kit.hetzner.files.size).toBe(0);
    expect(kit.locale.files.size).toBe(4);
  });

  it("removes the transfer folder when the shared paths were its files", async () => {
    const { deps } = mk();
    await createShare(db, transfer("t1", { paths: ["Trasferimenti/t1/a.zip", "Trasferimenti/t1/b.zip"], expiresAt: day(1) }), "u1", deps);
    clock = day(2);
    await runShareMaintenance(db, deps);
    expect(kit.locale.dirs.has("Trasferimenti/t1")).toBe(false);
    expect(kit.locale.dirs.has("Trasferimenti/t2")).toBe(true);
  });

  describe("refuses to delete anything outside Trasferimenti/ (defence in depth)", () => {
    const poison = (paths: string[]) => {
      const { deps } = mk();
      return createShare(db, transfer("t1", { expiresAt: day(1) }), "u1", deps).then((s) => {
        // a row written behind the validation's back (old data, a bug, a manual edit)
        db.update(fileShare).set({ paths }).where(eq(fileShare.id, s.share.id)).run();
        return s;
      });
    };

    it.each([
      ["a folder outside", ["Clienti/Rossi"]],
      ["a path mixed in", ["Trasferimenti/t1", "Clienti/Rossi"]],
      ["the transfers root itself", ["Trasferimenti"]],
      ["a look-alike prefix", ["Trasferimenti2/x"]],
      ["an escape", ["Trasferimenti/../Clienti/Rossi"]],
      ["the storage root", [""]],
      ["no paths", []],
    ])("%s", async (_n, paths) => {
      const s = await poison(paths);
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      clock = day(2);
      const r = await runShareMaintenance(db, mk().deps);
      spy.mockRestore();
      expect(r).toEqual({ expired: 1, deleted: 0 });
      expect(kit.locale.removed).toEqual([]);
      expect(kit.locale.files.size).toBe(4);
      // the link is closed anyway, the files are not deleted
      expect(row(s.share.id)).toMatchObject({ filesDeletedAt: null });
      expect(row(s.share.id).expiredAt).not.toBeNull();
    });
  });

  it("an archive that fails does not block the others, and is retried later", async () => {
    const { deps } = mk();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = await createShare(db, transfer("t1", { expiresAt: day(1) }), "u1", deps);
    const good = await createShare(db, transfer("h1", { storage: "hetzner", expiresAt: day(1) }), "u1", deps);
    kit.locale.failRemove = true;
    clock = day(2);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 2, deleted: 1 });
    expect(row(good.share.id).filesDeletedAt).not.toBeNull();
    expect(row(bad.share.id).filesDeletedAt).toBeNull();
    expect(row(bad.share.id).expiredAt).not.toBeNull(); // closed even though the files remain
    expect(kit.hetzner.files.size).toBe(0);

    kit.locale.failRemove = false;
    clock = day(2.01);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 0, deleted: 1 });
    expect(row(bad.share.id).filesDeletedAt).not.toBeNull();
    expect(kit.locale.files.has("Trasferimenti/t1/a.zip")).toBe(false);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 0, deleted: 0 });
    spy.mockRestore();
  });

  it("waits while another active share still covers the files", async () => {
    const { deps } = mk();
    const t = await createShare(db, transfer("t1", { expiresAt: day(1) }), "u1", deps);
    const link = await createShare(
      db,
      { kind: "link", storage: "locale", paths: ["Trasferimenti/t1/a.zip"], title: "Link", expiresAt: day(10) },
      "u1",
      deps,
    );
    clock = day(2);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 1, deleted: 0 });
    expect(kit.locale.files.has("Trasferimenti/t1/a.zip")).toBe(true);
    clock = day(11);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 1, deleted: 1 });
    expect(kit.locale.files.has("Trasferimenti/t1/a.zip")).toBe(false);
    expect(row(t.share.id).filesDeletedAt).not.toBeNull();
    expect(row(link.share.id).expiredAt).not.toBeNull();
  });

  it("processes at most 50 shares per run", async () => {
    const { deps } = mk();
    for (let i = 0; i < 55; i++) {
      kit.locale.put(`Trasferimenti/b${i}/f.txt`, "x");
      await createShare(db, transfer(`b${i}`, { expiresAt: day(1) }), "u1", deps);
    }
    clock = day(2);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 50, deleted: 50 });
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 5, deleted: 5 });
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 0, deleted: 0 });
  });

  it("an extended share is not processed, and a reopened one is not deleted later", async () => {
    const { deps } = mk();
    const s = await createShare(db, transfer("t1", { expiresAt: day(1) }), "u1", deps);
    extendShare(db, s.share.id, day(20), T0);
    clock = day(2);
    expect(await runShareMaintenance(db, deps)).toEqual({ expired: 0, deleted: 0 });
    expect(kit.locale.files.has("Trasferimenti/t1/a.zip")).toBe(true);
    expect(resolveShareToken(db, tokenOf(s.url), clock).ok).toBe(true);
  });

  it("also cleans the temporary uploads, and survives that failing", async () => {
    const { deps } = mk();
    await createShare(db, transfer("t1", { expiresAt: day(1) }), "u1", deps);
    clock = day(2);
    await runShareMaintenance(db, deps);
    expect(cleanupTempUploads).toHaveBeenCalledWith(clock);
    cleanupTempUploads.mockRejectedValueOnce(new Error("disco pieno"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runShareMaintenance(db, deps)).resolves.toEqual({ expired: 0, deleted: 0 });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
