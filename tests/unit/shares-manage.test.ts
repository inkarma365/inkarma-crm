import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { fileShare, fileShareDownload, fileShareRecipient } from "@/db/schema";
import {
  addRecipients,
  createShare,
  deleteShare,
  extendShare,
  getShareDetail,
  listShares,
  resendShareEmail,
  resolveShareToken,
  revealRecipientLink,
  revealShareLink,
  revokeShare,
  shareStatus,
  shareUrl,
  type CreateShareInput,
} from "@/server/files/shares";
import { addCustomer, addUser, kit, resetKit, TEST_SECRETS_KEY, tokenOf } from "./shares-kit";
import { createTestDb } from "../helpers/db";
import { SENT, testDeps } from "../helpers/deps";

vi.mock("@/server/files/storage", async () => (await import("./shares-kit")).storageMock());
vi.mock("@/server/files/zip", async () => (await import("./shares-kit")).zipMock());

let db: Db;
const T0 = new Date("2026-12-02T09:00:00Z");
const day = (n: number) => new Date(T0.getTime() + n * 86_400_000);

function base(over: Partial<CreateShareInput> = {}): CreateShareInput {
  return { kind: "link", storage: "locale", paths: ["Clienti/Rossi"], title: "Bozze", expiresAt: day(7), ...over };
}

beforeEach(() => {
  process.env.SECRETS_KEY = TEST_SECRETS_KEY;
  resetKit();
  kit.locale.put("Clienti/Rossi/logo.png", "PNG").put("Documenti/offerta.pdf", "PDF");
  db = createTestDb();
  addUser(db, "u1", "Mario Rossi");
  addUser(db, "u2", "Anna Bianchi");
});

describe("resolveShareToken", () => {
  it("finds a share by its generic token", async () => {
    const { deps } = testDeps();
    const { share, url } = await createShare(db, base(), "u1", deps);
    const r = resolveShareToken(db, tokenOf(url), T0);
    expect(r).toMatchObject({ ok: true, recipient: null });
    expect(r.ok && r.share.id).toBe(share.id);
  });

  it("finds the share and the recipient by a personal token", async () => {
    const { deps, sent } = testDeps();
    const { share, recipients } = await createShare(db, base({ recipients: ["a@example.it"] }), "u1", deps);
    const personal = /\/t\/([\w-]{43})/.exec(sent[0].text)![1];
    const r = resolveShareToken(db, personal, T0);
    expect(r.ok && r.share.id).toBe(share.id);
    expect(r.ok && r.recipient?.id).toBe(recipients[0].id);
  });

  it("answers non_trovato for unknown or malformed tokens", async () => {
    const { deps } = testDeps();
    await createShare(db, base(), "u1", deps);
    for (const t of ["", "abc", "x".repeat(43), "../../etc/passwd", "a b".repeat(20), "x".repeat(200)]) {
      expect(resolveShareToken(db, t, T0)).toEqual({ ok: false, reason: "non_trovato" });
    }
  });

  it("answers scaduto at and after the expiry time, not before", async () => {
    const { deps } = testDeps();
    const { url } = await createShare(db, base({ expiresAt: day(1) }), "u1", deps);
    const token = tokenOf(url);
    expect(resolveShareToken(db, token, new Date(day(1).getTime() - 1)).ok).toBe(true);
    expect(resolveShareToken(db, token, day(1))).toEqual({ ok: false, reason: "scaduto" });
    expect(resolveShareToken(db, token, day(30))).toEqual({ ok: false, reason: "scaduto" });
  });

  it("never expires without an expiry date", async () => {
    const { deps } = testDeps();
    const { url } = await createShare(db, base({ expiresAt: null }), "u1", deps);
    expect(resolveShareToken(db, tokenOf(url), new Date("2099-01-01")).ok).toBe(true);
  });

  it("answers revocato, also for personal links", async () => {
    const { deps, sent } = testDeps();
    const { share, url } = await createShare(db, base({ recipients: ["a@example.it"] }), "u1", deps);
    revokeShare(db, share.id, T0);
    expect(resolveShareToken(db, tokenOf(url), T0)).toEqual({ ok: false, reason: "revocato" });
    expect(resolveShareToken(db, /\/t\/([\w-]{43})/.exec(sent[0].text)![1], T0)).toEqual({ ok: false, reason: "revocato" });
  });

  it("answers file_eliminati once the files are gone", async () => {
    const { deps } = testDeps();
    const { share, url } = await createShare(db, base(), "u1", deps);
    db.update(fileShare).set({ filesDeletedAt: T0 }).where(eq(fileShare.id, share.id)).run();
    expect(resolveShareToken(db, tokenOf(url), T0)).toEqual({ ok: false, reason: "file_eliminati" });
  });

  it("answers scaduto once the maintenance marked it, even if the date was extended in the DB only", async () => {
    const { deps } = testDeps();
    const { share, url } = await createShare(db, base(), "u1", deps);
    db.update(fileShare).set({ expiredAt: T0 }).where(eq(fileShare.id, share.id)).run();
    expect(resolveShareToken(db, tokenOf(url), T0)).toEqual({ ok: false, reason: "scaduto" });
  });
});

describe("revoke and extend", () => {
  it("revokes idempotently (the first time is kept)", async () => {
    const { deps } = testDeps();
    const { share } = await createShare(db, base(), "u1", deps);
    const a = revokeShare(db, share.id, T0);
    const b = revokeShare(db, share.id, day(1));
    expect(a.revokedAt?.toISOString()).toBe(T0.toISOString());
    expect(b.revokedAt?.toISOString()).toBe(T0.toISOString());
    expect(() => revokeShare(db, "nope")).toThrow(/non trovata/);
  });

  it("extends the expiry, reopens an expired link, or removes the expiry", async () => {
    const { deps } = testDeps();
    const { share, url } = await createShare(db, base({ expiresAt: day(1) }), "u1", deps);
    db.update(fileShare).set({ expiredAt: day(1) }).where(eq(fileShare.id, share.id)).run();
    expect(resolveShareToken(db, tokenOf(url), day(2)).ok).toBe(false);
    const e = extendShare(db, share.id, day(10), day(2));
    expect(e.expiresAt?.toISOString()).toBe(day(10).toISOString());
    expect(e.expiredAt).toBeNull();
    expect(resolveShareToken(db, tokenOf(url), day(2)).ok).toBe(true);
    expect(extendShare(db, share.id, null, day(2)).expiresAt).toBeNull();
  });

  it("refuses a past date and a share whose files are already deleted; revoked stays revoked", async () => {
    const { deps } = testDeps();
    const { share, url } = await createShare(db, base(), "u1", deps);
    expect(() => extendShare(db, share.id, day(-1), T0)).toThrow(/nel futuro/);
    revokeShare(db, share.id, T0);
    extendShare(db, share.id, day(20), T0);
    expect(resolveShareToken(db, tokenOf(url), T0)).toEqual({ ok: false, reason: "revocato" });
    db.update(fileShare).set({ filesDeletedAt: T0 }).where(eq(fileShare.id, share.id)).run();
    expect(() => extendShare(db, share.id, day(20), T0)).toThrow(/già stati eliminati/);
  });
});

describe("shareStatus", () => {
  it("revoked wins over expired", () => {
    const s = { revokedAt: T0, expiresAt: day(-1), expiredAt: null };
    expect(shareStatus(s, T0)).toBe("revocato");
    expect(shareStatus({ revokedAt: null, expiresAt: day(-1), expiredAt: null }, T0)).toBe("scaduto");
    expect(shareStatus({ revokedAt: null, expiresAt: null, expiredAt: T0 }, T0)).toBe("scaduto");
    expect(shareStatus({ revokedAt: null, expiresAt: day(1), expiredAt: null }, T0)).toBe("attivo");
    expect(shareStatus({ revokedAt: null, expiresAt: null, expiredAt: null }, T0)).toBe("attivo");
  });
});

describe("links", () => {
  it("reveals the generic and personal links again", async () => {
    const { deps, sent } = testDeps();
    const { share, url, recipients } = await createShare(db, base({ recipients: ["a@example.it"] }), "u1", deps);
    expect(revealShareLink(db, share.id, "https://crm.example.it")).toBe(`https://crm.example.it/t/${tokenOf(url)}`);
    const personal = /(http\S+\/t\/[\w-]{43})/.exec(sent[0].text)![1];
    expect(revealRecipientLink(db, recipients[0].id, "http://localhost:3000")).toBe(personal);
    expect(() => revealShareLink(db, "nope")).toThrow(/non trovata/);
    expect(shareUrl("tok", "https://x.it//")).toBe("https://x.it/t/tok");
  });
});

describe("listShares and getShareDetail", () => {
  it("filters by status and user, newest first, with recipient counts and names", async () => {
    let now = T0;
    const { deps } = testDeps({ now: () => now });
    addCustomer(db, "c1", "Rossi Srl");
    const a = await createShare(db, base({ title: "A", expiresAt: day(1), recipients: ["a@example.it", "b@example.it"] }), "u1", deps);
    now = day(0.001);
    const b = await createShare(db, base({ title: "B", expiresAt: null, customerId: "c1" }), "u2", deps);
    now = day(0.002);
    const c = await createShare(db, base({ title: "C" }), "u1", deps);
    revokeShare(db, c.share.id, T0);

    const at = day(3); // A is expired by now
    const all = listShares(db, { now: at });
    expect(all.map((s) => s.title)).toEqual(["C", "B", "A"]);
    expect(all.find((s) => s.title === "A")).toMatchObject({ status: "scaduto", recipientCount: 2, createdByName: "Mario Rossi", customerName: null });
    expect(all.find((s) => s.title === "B")).toMatchObject({ status: "attivo", recipientCount: 0, createdByName: "Anna Bianchi", customerName: "Rossi Srl" });
    expect(listShares(db, { status: "attivi", now: at }).map((s) => s.title)).toEqual(["B"]);
    expect(listShares(db, { status: "scaduti", now: at }).map((s) => s.title)).toEqual(["C", "A"]);
    expect(listShares(db, { createdById: "u2", now: at }).map((s) => s.title)).toEqual(["B"]);
    expect(listShares(db, { customerId: "c1", now: at }).map((s) => s.title)).toEqual(["B"]);
    expect(listShares(db, { now: at, limit: 1 })).toHaveLength(1);
    void a;
    void b;
  });

  it("returns the detail with recipients and the latest downloads", async () => {
    const { deps } = testDeps();
    const { share, recipients } = await createShare(db, base({ recipients: ["b@example.it", "a@example.it"] }), "u1", deps);
    const mk = (i: number, rid: string | null) =>
      db
        .insert(fileShareDownload)
        .values({ id: `d${i}`, shareId: share.id, recipientId: rid, path: "Clienti/Rossi/logo.png", at: day(i), ip: "1.2.3.4", userAgent: "UA" })
        .run();
    const rA = recipients.find((r) => r.email === "a@example.it")!;
    mk(1, rA.id);
    mk(2, null);
    const d = getShareDetail(db, share.id, T0)!;
    expect(d.status).toBe("attivo");
    expect(d.createdByName).toBe("Mario Rossi");
    expect(d.recipients.map((r) => r.email)).toEqual(["a@example.it", "b@example.it"]);
    expect(d.downloads.map((x) => [x.id, x.recipientEmail])).toEqual([
      ["d2", null],
      ["d1", "a@example.it"],
    ]);
    expect(getShareDetail(db, "nope")).toBeNull();
  });
});

describe("resendShareEmail and addRecipients", () => {
  it("resends the same personal link and updates the status", async () => {
    const { deps, sent } = testDeps();
    let fail = true;
    deps.mailer.send = async (m) => {
      if (fail) throw new Error("smtp down");
      sent.push(m);
      return SENT;
    };
    const { recipients } = await createShare(db, base({ recipients: ["a@example.it"] }), "u1", deps);
    expect(recipients[0].emailStatus).toBe("errore");
    fail = false;
    const r = await resendShareEmail(db, recipients[0].id, deps);
    expect(r).toMatchObject({ emailStatus: "inviata", emailError: null });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain(revealRecipientLink(db, recipients[0].id));
  });

  it("refuses to resend for a revoked or expired share", async () => {
    const { deps } = testDeps();
    const { share, recipients } = await createShare(db, base({ recipients: ["a@example.it"] }), "u1", deps);
    revokeShare(db, share.id, T0);
    await expect(resendShareEmail(db, recipients[0].id, deps)).rejects.toThrow(/revocata/);
    await expect(resendShareEmail(db, "nope", deps)).rejects.toThrow(/Destinatario non trovato/);
    const late = testDeps({ now: () => day(30) }).deps;
    const s2 = await createShare(db, base({ expiresAt: day(31), recipients: ["z@example.it"] }), "u1", testDeps().deps);
    await expect(resendShareEmail(db, s2.recipients[0].id, late)).resolves.toBeTruthy();
    db.update(fileShare).set({ expiresAt: day(2) }).where(eq(fileShare.id, s2.share.id)).run();
    await expect(resendShareEmail(db, s2.recipients[0].id, late)).rejects.toThrow(/scaduta/);
  });

  it("adds recipients, skipping the ones already there, within the limit of 20", async () => {
    const { deps, sent } = testDeps();
    const { share } = await createShare(db, base({ recipients: ["a@example.it"] }), "u1", deps);
    sent.length = 0;
    const added = await addRecipients(db, share.id, ["A@example.it", "b@example.it"], deps);
    expect(added.map((r) => r.email)).toEqual(["b@example.it"]);
    expect(sent.map((m) => m.to)).toEqual(["b@example.it"]);
    await expect(addRecipients(db, share.id, ["a@example.it"], deps)).rejects.toThrow(/già nell'elenco/);
    await expect(addRecipients(db, share.id, Array.from({ length: 19 }, (_, i) => `x${i}@example.it`), deps)).rejects.toThrow(/massimo 20/);
    await expect(addRecipients(db, share.id, ["no"], deps)).rejects.toThrow(/Email non valida/);
    expect(db.select().from(fileShareRecipient).where(eq(fileShareRecipient.shareId, share.id)).all()).toHaveLength(2);
  });
});

describe("deleteShare", () => {
  it("deletes a link: recipients and downloads go, the files stay", async () => {
    const { deps } = testDeps();
    const { share } = await createShare(db, base({ recipients: ["a@example.it"] }), "u1", deps);
    db.insert(fileShareDownload).values({ id: "d", shareId: share.id, recipientId: null, path: null, at: T0 }).run();
    expect(await deleteShare(db, share.id, T0)).toEqual({ filesDeleted: false });
    expect(db.select().from(fileShare).all()).toEqual([]);
    expect(db.select().from(fileShareRecipient).all()).toEqual([]);
    expect(db.select().from(fileShareDownload).all()).toEqual([]);
    expect(kit.locale.files.has("Clienti/Rossi/logo.png")).toBe(true);
  });

  it("deletes a transfer's files too (and its empty folder)", async () => {
    const { deps } = testDeps();
    kit.locale.put("Trasferimenti/2026-12-02-x-abc123/a.zip", "A");
    const { share } = await createShare(db, base({ kind: "trasferimento", paths: ["Trasferimenti/2026-12-02-x-abc123/a.zip"] }), "u1", deps);
    expect(await deleteShare(db, share.id, T0)).toEqual({ filesDeleted: true });
    expect(kit.locale.files.size).toBe(2); // the two files outside Trasferimenti/
    expect(kit.locale.dirs.has("Trasferimenti/2026-12-02-x-abc123")).toBe(false);
    expect(db.select().from(fileShare).all()).toEqual([]);
  });

  it("keeps the share (and says so) when the files cannot be deleted", async () => {
    const { deps } = testDeps();
    kit.locale.put("Trasferimenti/x-1/a.zip", "A");
    const { share } = await createShare(db, base({ kind: "trasferimento", paths: ["Trasferimenti/x-1"] }), "u1", deps);
    kit.locale.failRemove = true;
    await expect(deleteShare(db, share.id, T0)).rejects.toThrow(/Non sono riuscito a eliminare i file/);
    expect(db.select().from(fileShare).all()).toHaveLength(1);
    expect(kit.locale.files.has("Trasferimenti/x-1/a.zip")).toBe(true);
  });

  it("keeps a transfer's files while another active share still covers them", async () => {
    const { deps } = testDeps();
    kit.locale.put("Trasferimenti/x-1/a.zip", "A");
    const t = await createShare(db, base({ kind: "trasferimento", paths: ["Trasferimenti/x-1"] }), "u1", deps);
    await createShare(db, base({ paths: ["Trasferimenti/x-1/a.zip"], title: "link interno" }), "u1", deps);
    expect(await deleteShare(db, t.share.id, T0)).toEqual({ filesDeleted: false });
    expect(kit.locale.files.has("Trasferimenti/x-1/a.zip")).toBe(true);
  });

  it("keeps the files of a transfer set to keep them", async () => {
    const { deps } = testDeps();
    kit.locale.put("Trasferimenti/x-1/a.zip", "A");
    const { share } = await createShare(db, base({ kind: "trasferimento", paths: ["Trasferimenti/x-1"], deleteFilesOnExpiry: false }), "u1", deps);
    expect(await deleteShare(db, share.id, T0)).toEqual({ filesDeleted: false });
    expect(kit.locale.files.has("Trasferimenti/x-1/a.zip")).toBe(true);
  });
});
