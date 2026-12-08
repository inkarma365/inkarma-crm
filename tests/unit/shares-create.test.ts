import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { fileShare, fileShareRecipient } from "@/db/schema";
import { decryptSecret } from "@/domain/crypto";
import { SMTP_MISSING } from "@/server/mailer";
import { buildShareEmail, createShare, prepareTransferFolder, type CreateShareInput } from "@/server/files/shares";
import { hashShareToken, verifySharePassword } from "@/server/files/shares-access";
import { addCustomer, addUser, kit, resetKit, TEST_SECRETS_KEY, tokenOf } from "./shares-kit";
import { createTestDb } from "../helpers/db";
import { SENT, testDeps } from "../helpers/deps";

vi.mock("@/server/files/storage", async () => (await import("./shares-kit")).storageMock());
vi.mock("@/server/files/zip", async () => (await import("./shares-kit")).zipMock());

let db: Db;
const FUTURE = new Date("2026-12-09T09:00:00Z"); // testDeps now = 2026-12-02T09:00:00Z

function base(over: Partial<CreateShareInput> = {}): CreateShareInput {
  return { kind: "link", storage: "locale", paths: ["Clienti/Rossi"], title: "Logo e bozze", expiresAt: FUTURE, ...over };
}

beforeEach(() => {
  process.env.SECRETS_KEY = TEST_SECRETS_KEY;
  resetKit();
  kit.locale.put("Clienti/Rossi/logo.png", "PNGDATA").put("Clienti/Rossi/bozze/a.pdf", "PDF-A").put("Documenti/offerta.pdf", "OFFERTA");
  db = createTestDb();
  addUser(db, "u1", "Mario Rossi");
});

describe("createShare", () => {
  it("creates a link: generic token stored hashed and encrypted, never in clear", async () => {
    const { deps } = testDeps();
    const { share, url, recipients } = await createShare(db, base(), "u1", deps);
    const token = tokenOf(url);
    expect(url).toBe(`http://localhost:3000/t/${token}`);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(share.tokenHash).toBe(hashShareToken(token));
    expect(decryptSecret(share.tokenEnc, TEST_SECRETS_KEY, `share:${share.id}`)).toBe(token);
    expect(JSON.stringify(db.select().from(fileShare).all())).not.toContain(token);
    expect(share).toMatchObject({
      kind: "link",
      storage: "locale",
      title: "Logo e bozze",
      paths: ["Clienti/Rossi"],
      createdById: "u1",
      deleteFilesOnExpiry: false,
      notifyOnDownload: true,
      passwordHash: null,
      downloadCount: 0,
      revokedAt: null,
    });
    expect(share.expiresAt?.toISOString()).toBe(FUTURE.toISOString());
    expect(recipients).toEqual([]);
  });

  it("normalizes and de-duplicates the paths; a transfer deletes its files by default", async () => {
    const { deps } = testDeps();
    kit.locale.put("Trasferimenti/2026-12-02-x-abc123/a.zip", "A");
    const { share } = await createShare(
      db,
      base({ kind: "trasferimento", paths: ["Trasferimenti//2026-12-02-x-abc123/", "Trasferimenti/2026-12-02-x-abc123"] }),
      "u1",
      deps,
    );
    expect(share.paths).toEqual(["Trasferimenti/2026-12-02-x-abc123"]);
    expect(share.deleteFilesOnExpiry).toBe(true);
  });

  it("allows no expiry (null) and a customer link", async () => {
    const { deps } = testDeps();
    addCustomer(db, "c1", "Rossi Srl");
    const { share } = await createShare(db, base({ expiresAt: null, customerId: "c1", notifyOnDownload: false }), "u1", deps);
    expect(share.expiresAt).toBeNull();
    expect(share.customerId).toBe("c1");
    expect(share.notifyOnDownload).toBe(false);
  });

  it("stores a scrypt hash of the password, never the password", async () => {
    const { deps, sent } = testDeps();
    const { share } = await createShare(db, base({ password: "parola-segreta", recipients: ["a@example.it"] }), "u1", deps);
    expect(share.passwordHash).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(await verifySharePassword("parola-segreta", share.passwordHash!)).toBe(true);
    expect(JSON.stringify(db.select().from(fileShare).all())).not.toContain("parola-segreta");
    expect(sent).toHaveLength(1);
    expect(sent[0].text).not.toContain("parola-segreta");
    expect(sent[0].text).toContain("protetto da password: gliela comunicherà Mario Rossi");
    expect(sent[0].html).not.toContain("parola-segreta");
  });

  it("treats an empty password as none", async () => {
    const { deps } = testDeps();
    expect((await createShare(db, base({ password: "" }), "u1", deps)).share.passwordHash).toBeNull();
  });

  describe("recipients and emails", () => {
    it("emails each recipient a personal link, with HTML and plain text", async () => {
      const { deps, sent } = testDeps({ baseUrl: "https://crm.example.it/" });
      const { share, recipients } = await createShare(
        db,
        base({ message: "Ecco i file che mi avevi chiesto", recipients: ["Anna@Example.it", "bruno@example.it", "anna@example.it"] }),
        "u1",
        deps,
      );
      expect(recipients.map((r) => r.email)).toEqual(["anna@example.it", "bruno@example.it"]);
      expect(recipients.every((r) => r.emailStatus === "inviata" && r.sentAt && !r.emailError)).toBe(true);
      expect(sent.map((m) => m.to)).toEqual(["anna@example.it", "bruno@example.it"]);
      for (const m of sent) {
        expect(m.html).toContain("Scarica i file");
        expect(m.subject).toBe("inKarma: Le abbiamo condiviso 2 file");
        expect(m.text).toContain("Le abbiamo condiviso dei file: Logo e bozze");
        expect(m.text).toContain("Ecco i file che mi avevi chiesto");
        expect(m.text).toContain("• Rossi/logo.png (7 B)");
        expect(m.text).toContain("• Rossi/bozze/a.pdf (5 B)");
        expect(m.text).toContain("disponibile fino al 09/12/2026");
        expect(m.text).not.toContain("password");
      }
      // personal links: distinct, on deps.baseUrl, and each resolves to its own recipient row
      const links = sent.map((m) => /https:\/\/crm\.example\.it\/t\/[\w-]{43}/.exec(m.text)![0]);
      for (const [i, l] of links.entries()) expect(sent[i].html).toContain(`href="${l}"`);
      expect(new Set(links).size).toBe(2);
      const rows = db.select().from(fileShareRecipient).where(eq(fileShareRecipient.shareId, share.id)).all();
      for (const [i, l] of links.entries()) {
        const row = rows.find((r) => r.email === sent[i].to)!;
        expect(row.tokenHash).toBe(hashShareToken(tokenOf(l)));
        expect(decryptSecret(row.tokenEnc, TEST_SECRETS_KEY, `recipient:${row.id}`)).toBe(tokenOf(l));
      }
    });

    it("records a failed email and still creates the share", async () => {
      const { deps } = testDeps();
      let n = 0;
      deps.mailer.send = async () => {
        if (++n === 1) throw new Error("550 mailbox unavailable user@secret-host");
        return SENT;
      };
      const { share, recipients } = await createShare(db, base({ recipients: ["a@example.it", "b@example.it"] }), "u1", deps);
      expect(share.id).toBeTruthy();
      expect(recipients[0]).toMatchObject({ emailStatus: "errore" });
      expect(recipients[0].emailError).toBe("Invio dell'email non riuscito: copia il link e mandalo tu");
      expect(recipients[0].emailError).not.toContain("secret-host");
      expect(recipients[1]).toMatchObject({ emailStatus: "inviata", emailError: null });
    });

    it("explains a missing mail server", async () => {
      const { deps } = testDeps();
      deps.mailer.send = async () => {
        throw new Error(SMTP_MISSING);
      };
      const { recipients } = await createShare(db, base({ recipients: ["a@example.it"] }), "u1", deps);
      expect(recipients[0]).toMatchObject({ emailStatus: "errore", emailError: SMTP_MISSING });
    });

    it("sends nothing without recipients", async () => {
      const { deps, sent } = testDeps();
      await createShare(db, base(), "u1", deps);
      expect(sent).toEqual([]);
    });
  });

  describe("validation (Italian messages, nothing written)", () => {
    const fails = async (input: CreateShareInput, message: RegExp) => {
      const { deps, sent } = testDeps();
      await expect(createShare(db, input, "u1", deps)).rejects.toThrow(message);
      expect(db.select().from(fileShare).all()).toEqual([]);
      expect(sent).toEqual([]);
    };

    it("title", async () => {
      await fails(base({ title: "   " }), /titolo/);
      await fails(base({ title: "x".repeat(201) }), /titolo è troppo lungo/);
    });
    it("paths", async () => {
      await fails(base({ paths: [] }), /almeno un file/);
      await fails(base({ paths: ["Clienti/Nonesiste"] }), /non esiste più/);
      await fails(base({ paths: [""] }), /intero archivio/);
      await fails(base({ paths: ["/"] }), /intero archivio/);
      await fails(base({ paths: ["Clienti/../Documenti"] }), /Percorso non valido/);
    });
    it("expiry must be in the future", async () => {
      await fails(base({ expiresAt: new Date("2026-12-01T00:00:00Z") }), /nel futuro/);
      await fails(base({ expiresAt: new Date("2026-12-02T09:00:00Z") }), /nel futuro/);
      await fails(base({ expiresAt: new Date("nope") }), /nel futuro/);
    });
    it("password length", async () => {
      await fails(base({ password: "12345" }), /da 6 a 128/);
      await fails(base({ password: "x".repeat(129) }), /da 6 a 128/);
    });
    it("recipients", async () => {
      await fails(base({ recipients: ["non-una-email"] }), /Email non valida/);
      await fails(base({ recipients: Array.from({ length: 21 }, (_, i) => `u${i}@example.it`) }), /massimo 20/);
    });
    it("accepts exactly 20 recipients", async () => {
      const { deps } = testDeps();
      const r = await createShare(db, base({ recipients: Array.from({ length: 20 }, (_, i) => `u${i}@example.it`) }), "u1", deps);
      expect(r.recipients).toHaveLength(20);
    });
    it("customer must exist", async () => {
      await fails(base({ customerId: "nope" }), /Cliente non trovato/);
    });
    it("only transfers inside Trasferimenti/ delete files at expiry", async () => {
      await fails(base({ deleteFilesOnExpiry: true }), /Solo i trasferimenti/);
      await fails(base({ kind: "trasferimento", paths: ["Clienti/Rossi"] }), /devono stare nella cartella Trasferimenti/);
      await fails(base({ kind: "trasferimento", paths: ["Trasferimenti"] }), /devono stare nella cartella Trasferimenti|non esiste/);
    });
    it("storage must exist", async () => {
      await fails(base({ storage: "nas" as never }), /Archivio non valido/);
    });
  });

  it("works on the other storage too", async () => {
    const { deps } = testDeps();
    kit.hetzner.put("Video/film.mp4", "MP4");
    const { share } = await createShare(db, base({ storage: "hetzner", paths: ["Video/film.mp4"] }), "u1", deps);
    expect(share.storage).toBe("hetzner");
    await expect(createShare(db, base({ storage: "locale", paths: ["Video/film.mp4"] }), "u1", deps)).rejects.toThrow(/non esiste più/);
  });
});

describe("buildShareEmail", () => {
  const summary = (n: number) => ({
    files: Array.from({ length: Math.min(n, 20) }, (_, i) => ({ name: `f${i}.txt`, size: 1024 })),
    count: n,
    totalBytes: n * 1024,
    truncated: false,
  });
  const input = (n: number, over = {}) => ({
    sender: "Mario Rossi",
    company: "inKarma",
    title: "Titolo",
    message: null,
    summary: summary(n),
    expiresAt: null,
    hasPassword: false,
    url: "https://x.it/t/abc",
    ...over,
  });

  it("lists at most 20 files then «e altri N», with the total size", () => {
    const { text, subject } = buildShareEmail(input(25));
    expect(subject).toBe("inKarma: Le abbiamo condiviso 25 file");
    expect(text.match(/^• /gm)).toHaveLength(20);
    expect(text).toContain("… e altri 5");
    expect(text).toContain("File (25, 25 KB):");
    expect(text).toContain("Il link non ha una scadenza.");
    expect(text).toContain("Il team di inKarma");
  });

  it("says nothing about a password when there is none, and never prints one", () => {
    expect(buildShareEmail(input(1)).text).not.toContain("password");
    expect(buildShareEmail(input(1, { hasPassword: true })).text).toContain("gliela comunicherà Mario Rossi");
  });
});

describe("prepareTransferFolder", () => {
  it("creates Trasferimenti/<date>-<slug>-<6 chars> on the storage", async () => {
    const p = await prepareTransferFolder("locale", "Foto matrimonio — Bianchi & Rossi!", new Date("2026-12-02T23:30:00Z"));
    // 23:30Z is already 03/12 in Rome
    expect(p).toMatch(/^Trasferimenti\/2026-12-03-foto-matrimonio-bianchi-rossi-[0-9a-f]{6}$/);
    expect((await kit.locale.stat(p))?.type).toBe("dir");
    const q = await prepareTransferFolder("hetzner", "???", new Date("2026-12-02T09:00:00Z"));
    expect(q).toMatch(/^Trasferimenti\/2026-12-02-trasferimento-[0-9a-f]{6}$/);
    expect(await kit.hetzner.stat(q)).not.toBeNull();
    expect(await prepareTransferFolder("locale", "x", new Date())).not.toBe(await prepareTransferFolder("locale", "x", new Date()));
  });
});
