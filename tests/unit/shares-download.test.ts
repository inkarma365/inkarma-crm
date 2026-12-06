import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { fileShare, fileShareDownload, fileShareRecipient } from "@/db/schema";
import { createShare, revokeShare, type CreateShareInput, type FileShare } from "@/server/files/shares";
import { signUnlockCookie, unlockCookieName } from "@/server/files/shares-access";
import { contentDisposition, parseRange, serveShareFile, serveShareZip, type ShareRequestInfo } from "@/server/files/shares-download";
import { addUser, kit, resetKit, TEST_SECRETS_KEY, tokenOf } from "./shares-kit";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

vi.mock("@/server/files/storage", async () => (await import("./shares-kit")).storageMock());
vi.mock("@/server/files/zip", async () => (await import("./shares-kit")).zipMock());

let db: Db;
let clock: Date;
const T0 = new Date("2026-12-02T09:00:00Z");
const HOUR = 3600_000;

const mk = () => testDeps({ now: () => clock });

function info(over: Partial<ShareRequestInfo> = {}): ShareRequestInfo {
  return { method: "GET", range: null, cookie: null, ip: "203.0.113.5", userAgent: "TestAgent/1.0", ...over };
}

function base(over: Partial<CreateShareInput> = {}): CreateShareInput {
  return { kind: "link", storage: "locale", paths: ["Clienti/Rossi"], title: "Bozze di marzo", expiresAt: new Date(T0.getTime() + 7 * 86_400_000), ...over };
}

const downloads = () => db.select().from(fileShareDownload).all();
const shareRow = (id: string): FileShare => db.select().from(fileShare).where(eq(fileShare.id, id)).get()!;

beforeEach(() => {
  process.env.SECRETS_KEY = TEST_SECRETS_KEY;
  resetKit();
  clock = T0;
  kit.locale
    .put("Clienti/Rossi/logo.png", "0123456789")
    .put("Clienti/Rossi/bozze/a.pdf", "PDF-A")
    .put("Clienti/Rossi/relazione è finale.pdf", "REL")
    .put("Clienti/RossiX/segreto.txt", "NO")
    .put("Documenti/offerta.pdf", "OFFERTA");
  db = createTestDb();
  addUser(db, "u1", "Mario Rossi");
});

describe("parseRange", () => {
  it("parses single ranges", () => {
    expect(parseRange(null, 10)).toEqual({ kind: "none" });
    expect(parseRange("bytes=0-", 10)).toEqual({ kind: "range", range: { start: 0, end: 9 } });
    expect(parseRange("bytes=2-4", 10)).toEqual({ kind: "range", range: { start: 2, end: 4 } });
    expect(parseRange("bytes=2-999", 10)).toEqual({ kind: "range", range: { start: 2, end: 9 } });
    expect(parseRange("bytes=-3", 10)).toEqual({ kind: "range", range: { start: 7, end: 9 } });
    expect(parseRange("bytes=-99", 10)).toEqual({ kind: "range", range: { start: 0, end: 9 } });
  });
  it("flags impossible ranges and ignores what it does not understand", () => {
    expect(parseRange("bytes=10-", 10)).toEqual({ kind: "invalid" });
    expect(parseRange("bytes=5-2", 10)).toEqual({ kind: "invalid" });
    expect(parseRange("bytes=-0", 10)).toEqual({ kind: "invalid" });
    expect(parseRange("bytes=0-", 0)).toEqual({ kind: "invalid" });
    expect(parseRange("bytes=0-1,3-4", 10)).toEqual({ kind: "none" });
    expect(parseRange("items=0-1", 10)).toEqual({ kind: "none" });
    expect(parseRange("bytes=-", 10)).toEqual({ kind: "none" });
  });
});

describe("contentDisposition", () => {
  it("is an attachment with an ASCII fallback and the UTF-8 name", () => {
    expect(contentDisposition("relazione è finale.pdf")).toBe(
      `attachment; filename="relazione _ finale.pdf"; filename*=UTF-8''relazione%20%C3%A8%20finale.pdf`,
    );
    expect(contentDisposition(`a"b\\c%d'e.txt`)).toBe(`attachment; filename="a_b_c_d'e.txt"; filename*=UTF-8''a%22b%5Cc%25d%27e.txt`);
  });
});

describe("serveShareFile", () => {
  it("serves a file with safe headers and records the download", async () => {
    const { deps } = mk();
    const { url, share } = await createShare(db, base(), "u1", deps);
    const res = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("0123456789");
    expect(res.headers.get("content-length")).toBe("10");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="logo.png"; filename*=UTF-8''logo.png`);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toContain("noindex");
    const rows = downloads();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ shareId: share.id, recipientId: null, path: "Clienti/Rossi/logo.png", ip: "203.0.113.5", userAgent: "TestAgent/1.0" });
    expect(rows[0].at.toISOString()).toBe(T0.toISOString());
    expect(shareRow(share.id)).toMatchObject({ downloadCount: 1 });
    expect(shareRow(share.id).lastDownloadAt?.toISOString()).toBe(T0.toISOString());
  });

  it("serves files inside subfolders and non-ASCII names", async () => {
    const { deps } = mk();
    const { url } = await createShare(db, base(), "u1", deps);
    const a = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/bozze/a.pdf", info());
    expect(await a.text()).toBe("PDF-A");
    const b = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/relazione è finale.pdf", info());
    expect(b.headers.get("content-disposition")).toContain("filename*=UTF-8''relazione%20%C3%A8%20finale.pdf");
    await b.text();
  });

  it("serves an HTML file as plain bytes, never as a page", async () => {
    const { deps } = mk();
    kit.locale.put("Clienti/Rossi/pagina.html", "<script>alert(1)</script>");
    const { url } = await createShare(db, base(), "u1", deps);
    const res = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/pagina.html", info());
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    await res.text();
  });

  describe("paths outside the share are never served", () => {
    it.each([
      ["parent folder", "Clienti"],
      ["sibling", "Clienti/RossiX/segreto.txt"],
      ["other folder", "Documenti/offerta.pdf"],
      ["dot-dot escape", "Clienti/Rossi/../RossiX/segreto.txt"],
      ["dot-dot to root", "Clienti/Rossi/../../Documenti/offerta.pdf"],
      ["leading dot-dot", "../Clienti/Rossi/logo.png"],
      ["backslash", "Clienti\\Rossi\\..\\RossiX\\segreto.txt"],
      ["NUL byte", "Clienti/Rossi/logo.png\u0000.txt"],
      ["root", ""],
      ["slash", "/"],
      ["missing file", "Clienti/Rossi/nope.txt"],
    ])("%s", async (_name, p) => {
      const { deps } = mk();
      const { url } = await createShare(db, base(), "u1", deps);
      const res = await serveShareFile(db, deps, tokenOf(url), p, info());
      expect(res.status).toBe(404);
      expect(kit.locale.reads).toEqual([]);
      expect(downloads()).toEqual([]);
    });

    it("answers 404 without a path and 400 for a folder inside the share", async () => {
      const { deps } = mk();
      const { url } = await createShare(db, base(), "u1", deps);
      expect((await serveShareFile(db, deps, tokenOf(url), null, info())).status).toBe(404);
      const dir = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/bozze", info());
      expect(dir.status).toBe(400);
      expect(downloads()).toEqual([]);
    });

    it("a share of one file does not open its siblings", async () => {
      const { deps } = mk();
      const { url } = await createShare(db, base({ paths: ["Clienti/Rossi/logo.png"] }), "u1", deps);
      expect((await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/bozze/a.pdf", info())).status).toBe(404);
      expect((await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info())).status).toBe(200);
    });
  });

  describe("link state", () => {
    it("unknown token: 404", async () => {
      const { deps } = mk();
      await createShare(db, base(), "u1", deps);
      expect((await serveShareFile(db, deps, "x".repeat(43), "Clienti/Rossi/logo.png", info())).status).toBe(404);
    });
    it("revoked, expired and deleted files: 410 and no download", async () => {
      const { deps } = mk();
      const a = await createShare(db, base(), "u1", deps);
      revokeShare(db, a.share.id, T0);
      expect((await serveShareFile(db, deps, tokenOf(a.url), "Clienti/Rossi/logo.png", info())).status).toBe(410);
      const b = await createShare(db, base(), "u1", deps);
      clock = new Date(T0.getTime() + 8 * 86_400_000);
      expect((await serveShareFile(db, deps, tokenOf(b.url), "Clienti/Rossi/logo.png", info())).status).toBe(410);
      clock = T0;
      const c = await createShare(db, base(), "u1", deps);
      db.update(fileShare).set({ filesDeletedAt: T0 }).where(eq(fileShare.id, c.share.id)).run();
      expect((await serveShareFile(db, deps, tokenOf(c.url), "Clienti/Rossi/logo.png", info())).status).toBe(410);
      expect(downloads()).toEqual([]);
    });
    it("a storage that fails answers an error, not a crash", async () => {
      const { deps } = mk();
      const { url } = await createShare(db, base(), "u1", deps);
      kit.locale.read = async () => {
        throw new Error("Hetzner giù");
      };
      const res = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info());
      expect(res.status).toBe(500);
      expect(JSON.stringify(await res.json())).not.toContain("Hetzner");
      expect(downloads()).toEqual([]);
    });
  });

  describe("what counts as a download", () => {
    it("counts a GET without Range and a GET `bytes=0-`", async () => {
      const { deps } = mk();
      const { url, share } = await createShare(db, base(), "u1", deps);
      await (await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info())).text();
      const res = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info({ range: "bytes=0-" }));
      expect(res.status).toBe(206);
      expect(res.headers.get("content-range")).toBe("bytes 0-9/10");
      await res.text();
      expect(shareRow(share.id).downloadCount).toBe(2);
    });

    it("does not count HEAD, resumed ranges or partial probes, but serves them", async () => {
      const { deps } = mk();
      const { url, share } = await createShare(db, base(), "u1", deps);
      const head = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info({ method: "HEAD" }));
      expect(head.status).toBe(200);
      expect(head.headers.get("content-length")).toBe("10");
      expect(await head.text()).toBe("");
      expect(kit.locale.reads).toEqual([]);

      const resume = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info({ range: "bytes=4-" }));
      expect(resume.status).toBe(206);
      expect(resume.headers.get("content-range")).toBe("bytes 4-9/10");
      expect(resume.headers.get("content-length")).toBe("6");
      expect(await resume.text()).toBe("456789");

      const probe = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info({ range: "bytes=0-1" }));
      expect(probe.status).toBe(206);
      expect(await probe.text()).toBe("01");

      const tail = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info({ range: "bytes=-2" }));
      expect(await tail.text()).toBe("89");

      expect(downloads()).toEqual([]);
      expect(shareRow(share.id).downloadCount).toBe(0);
      expect(kit.locale.reads.map((r) => r.range)).toEqual([{ start: 4, end: 9 }, { start: 0, end: 1 }, { start: 8, end: 9 }]);
    });

    it("refuses an impossible range with 416 and counts nothing", async () => {
      const { deps } = mk();
      const { url } = await createShare(db, base(), "u1", deps);
      const res = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info({ range: "bytes=50-" }));
      expect(res.status).toBe(416);
      expect(res.headers.get("content-range")).toBe("bytes */10");
      expect(downloads()).toEqual([]);
    });
  });

  describe("password", () => {
    const withPassword = () => createShare(db, base({ password: "parola-segreta" }), "u1", mk().deps);

    it("needs the unlock cookie", async () => {
      const { deps } = mk();
      const { url, share } = await withPassword();
      const none = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info());
      expect(none.status).toBe(401);
      expect(JSON.stringify(await none.json())).toContain("password");
      const ok = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info({ cookie: `x=1; ${unlockCookieName(share.id)}=${signUnlockCookie(share.id, T0)}` }));
      expect(ok.status).toBe(200);
      await ok.text();
      expect(downloads()).toHaveLength(1);
    });

    it("rejects an expired, tampered or foreign cookie", async () => {
      const { deps } = mk();
      const { url, share } = await withPassword();
      const other = await createShare(db, base({ password: "altra-parola" }), "u1", deps);
      const name = unlockCookieName(share.id);
      const good = signUnlockCookie(share.id, T0);
      const try_ = async (cookie: string) => (await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info({ cookie }))).status;
      expect(await try_(`${name}=${signUnlockCookie(share.id, new Date(T0.getTime() - 13 * HOUR))}`)).toBe(401);
      expect(await try_(`${name}=${good.slice(0, -2)}xx`)).toBe(401);
      expect(await try_(`${name}=${signUnlockCookie(other.share.id, T0)}`)).toBe(401);
      expect(await try_(`${unlockCookieName(other.share.id)}=${signUnlockCookie(other.share.id, T0)}`)).toBe(401);
      expect(downloads()).toEqual([]);
    });

    it("also protects the zip", async () => {
      const { deps } = mk();
      const { url } = await withPassword();
      expect((await serveShareZip(db, deps, tokenOf(url), [], info())).status).toBe(401);
    });
  });
});

describe("notifications", () => {
  const body = (n: { body: string }) => n.body;

  it("notifies the sender on a recipient's first download only", async () => {
    const { deps, sent, notified } = mk();
    const { share } = await createShare(db, base({ recipients: ["anna@example.it", "bruno@example.it"] }), "u1", deps);
    const tokA = /\/t\/([\w-]{43})/.exec(sent[0].text)![1];
    const tokB = /\/t\/([\w-]{43})/.exec(sent[1].text)![1];

    await (await serveShareFile(db, deps, tokA, "Clienti/Rossi/logo.png", info())).text();
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({
      userIds: ["u1"],
      title: "File scaricati: Bozze di marzo",
      url: `/file/condivisioni/${share.id}`,
    });
    expect(body(notified[0])).toBe("anna@example.it ha scaricato logo.png");

    await (await serveShareFile(db, deps, tokA, "Clienti/Rossi/bozze/a.pdf", info())).text();
    expect(notified).toHaveLength(1); // same recipient again

    await (await serveShareZip(db, deps, tokB, [], info())).text();
    expect(notified).toHaveLength(2);
    expect(body(notified[1])).toBe("bruno@example.it ha scaricato tutti i file");

    const rows = db.select().from(fileShareRecipient).where(eq(fileShareRecipient.shareId, share.id)).all();
    expect(rows.find((r) => r.email === "anna@example.it")).toMatchObject({ downloadCount: 2 });
    expect(rows.find((r) => r.email === "bruno@example.it")).toMatchObject({ downloadCount: 1 });
    expect(rows.every((r) => r.firstDownloadAt?.toISOString() === T0.toISOString())).toBe(true);
    expect(downloads().map((d) => d.recipientId).filter(Boolean)).toHaveLength(3);
    expect(shareRow(share.id).downloadCount).toBe(3);
  });

  it("does not notify for HEAD or partial requests of a recipient", async () => {
    const { deps, sent, notified } = mk();
    await createShare(db, base({ recipients: ["anna@example.it"] }), "u1", deps);
    const tok = /\/t\/([\w-]{43})/.exec(sent[0].text)![1];
    await serveShareFile(db, deps, tok, "Clienti/Rossi/logo.png", info({ method: "HEAD" }));
    await (await serveShareFile(db, deps, tok, "Clienti/Rossi/logo.png", info({ range: "bytes=5-" }))).text();
    expect(notified).toEqual([]);
    await (await serveShareFile(db, deps, tok, "Clienti/Rossi/logo.png", info())).text();
    expect(notified).toHaveLength(1);
  });

  it("throttles the generic link to one notification per hour", async () => {
    const { deps, notified } = mk();
    const { url, share } = await createShare(db, base(), "u1", deps);
    const get = async () => (await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info())).text();
    await get();
    expect(notified).toHaveLength(1);
    expect(body(notified[0])).toBe("Qualcuno con il link ha scaricato logo.png");
    clock = new Date(T0.getTime() + 59 * 60_000);
    await get();
    expect(notified).toHaveLength(1);
    clock = new Date(T0.getTime() + HOUR);
    await get();
    expect(notified).toHaveLength(2);
    expect(shareRow(share.id).lastNotifiedAt?.toISOString()).toBe(clock.toISOString());
    expect(shareRow(share.id).downloadCount).toBe(3);
  });

  it("notifies nothing when «avvisami» is off, but still counts", async () => {
    const { deps, sent, notified } = mk();
    const { url, share } = await createShare(db, base({ notifyOnDownload: false, recipients: ["anna@example.it"] }), "u1", deps);
    await (await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info())).text();
    await (await serveShareFile(db, deps, /\/t\/([\w-]{43})/.exec(sent[0].text)![1], "Clienti/Rossi/logo.png", info())).text();
    expect(notified).toEqual([]);
    expect(shareRow(share.id).downloadCount).toBe(2);
    expect(shareRow(share.id).lastNotifiedAt).toBeNull();
  });

  it("never fails a download because the notification failed (rejection or throw)", async () => {
    const { deps } = mk();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { url } = await createShare(db, base(), "u1", deps);
    deps.notify = async () => {
      throw new Error("push giù");
    };
    const a = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info());
    expect(a.status).toBe(200);
    expect(await a.text()).toBe("0123456789");
    clock = new Date(T0.getTime() + 2 * HOUR);
    deps.notify = () => {
      throw new Error("sincrono");
    };
    const b = await serveShareFile(db, deps, tokenOf(url), "Clienti/Rossi/logo.png", info());
    expect(b.status).toBe(200);
    await b.text();
    await new Promise((r) => setTimeout(r, 5));
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(downloads()).toHaveLength(2);
  });
});

describe("serveShareZip", () => {
  it("zips everything shared, named after the title, and counts one download", async () => {
    const { deps, notified } = mk();
    const { url, share } = await createShare(db, base({ paths: ["Clienti/Rossi", "Documenti/offerta.pdf"] }), "u1", deps);
    const res = await serveShareZip(db, deps, tokenOf(url), [], info());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="Bozze di marzo.zip"; filename*=UTF-8''Bozze%20di%20marzo.zip`);
    expect(await res.text()).toBe("ZIP:Clienti/Rossi|Documenti/offerta.pdf");
    expect(downloads()).toHaveLength(1);
    expect(downloads()[0].path).toBeNull();
    expect(shareRow(share.id).downloadCount).toBe(1);
    expect(notified[0].body).toBe("Qualcuno con il link ha scaricato tutti i file");
  });

  it("zips one folder of the share on request, and nothing outside it", async () => {
    const { deps } = mk();
    const { url } = await createShare(db, base(), "u1", deps);
    const ok = await serveShareZip(db, deps, tokenOf(url), ["Clienti/Rossi/bozze"], info());
    expect(ok.headers.get("content-disposition")).toContain('filename="bozze.zip"');
    expect(await ok.text()).toBe("ZIP:Clienti/Rossi/bozze");
    expect(downloads()[0].path).toBe("Clienti/Rossi/bozze");

    for (const bad of [["Clienti"], ["Clienti/RossiX"], ["Clienti/Rossi/../RossiX"], ["Clienti/Rossi", "Documenti"], [".."], ["Clienti/Rossi/nope"]]) {
      const res = await serveShareZip(db, deps, tokenOf(url), bad, info());
      expect(res.status).toBe(404);
    }
    expect(downloads()).toHaveLength(1);
  });

  it("HEAD answers headers only and counts nothing; closed links answer 410", async () => {
    const { deps, notified } = mk();
    const { url, share } = await createShare(db, base(), "u1", deps);
    const head = await serveShareZip(db, deps, tokenOf(url), [], info({ method: "HEAD" }));
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect(downloads()).toEqual([]);
    expect(notified).toEqual([]);
    revokeShare(db, share.id, T0);
    expect((await serveShareZip(db, deps, tokenOf(url), [], info())).status).toBe(410);
  });

  it("zips only what still exists", async () => {
    const { deps } = mk();
    const { url } = await createShare(db, base({ paths: ["Clienti/Rossi", "Documenti/offerta.pdf"] }), "u1", deps);
    kit.locale.files.delete("Documenti/offerta.pdf");
    expect(await (await serveShareZip(db, deps, tokenOf(url), [], info())).text()).toBe("ZIP:Clienti/Rossi");
    kit.locale.files.clear();
    kit.locale.dirs.clear();
    expect((await serveShareZip(db, deps, tokenOf(url), [], info())).status).toBe(404);
  });
});
