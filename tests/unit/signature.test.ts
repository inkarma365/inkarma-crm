import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { readPdf } from "../helpers/pdf-text";
import { attachment, job, note, user } from "@/db/schema";
import { NAME_ERROR } from "@/domain/person-name";
import { exportBox, inkBounds, EXPORT_MAX } from "@/lib/signature-export";
import { renderReceipt } from "@/pdf/receipt";
import { saveAttachment, readAttachment } from "@/server/attachments";
import { createCustomer, type CustomerInput } from "@/server/customers";
import { UserError } from "@/server/errors";
import { createJob, intakeInput } from "@/server/jobs";
import { projectInput } from "../helpers/project";
import { loadJobPage } from "@/server/job-page";
import * as png from "@/server/png";
import { inspectPng } from "@/server/png";
import {
  ALREADY_SIGNED,
  linkHashCondition,
  SIGN_LINK_CLOSED,
  SIGNATURE_DATA_URL_MAX,
  createSignLink,
  decodeSignaturePng,
  loadSignPage,
  markPaperSigned,
  saveScreenSignature,
  SIGN_LINK_DAYS,
  SIGNATURE_MAX_BYTES,
  SIGNATURE_NOT_PNG,
  SIGNATURE_TOO_LARGE,
  signByToken,
} from "@/server/signature";

const BASE = "https://crm.example.test";
let dataDir = "";
beforeAll(() => {
  process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-sign-"));
  process.env.DATA_DIR = dataDir;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

// ---------------------------------------------------------------------------------------------
// PNG helpers (what a browser canvas produces: 8-bit RGBA, filter 0 rows)
// ---------------------------------------------------------------------------------------------

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** RGBA PNG; `pixel(x, y)` returns [r, g, b, a]. */
function makePng(w: number, h: number, pixel: (x: number, y: number) => number[] = () => [0, 0, 0, 255]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    for (let x = 0; x < w; x++) raw.set(pixel(x, y), y * (1 + w * 4) + 1 + x * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const dataUrl = (b: Buffer, mime = "image/png") => `data:${mime};base64,${b.toString("base64")}`;
/** A plausible signature: a dark diagonal band on a transparent background. */
const SIGN_PNG = makePng(240, 80, (x, y) => (Math.abs(y - x / 3) < 3 ? [20, 20, 30, 255] : [0, 0, 0, 0]));
const SIGN = dataUrl(SIGN_PNG);

function setup(c: Partial<CustomerInput> = {}, cat: "siti_web" | "marketing" = "siti_web") {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna Operatrice", email: "anna@x.it", role: "user" }).run();
  const customer = createCustomer(db, { name: "Mario Rossi", phone: "+39 347 123 4567", email: "mario@example.com", ...c });
  const { deps } = testDeps({ baseUrl: BASE });
  const { job: j } = createJob(
    db,
    intakeInput.parse(projectInput(customer.id, { categoryIds: [cat], serviceIds: [cat === "siti_web" ? "sito_vetrina" : "seo"] })),
    "u1",
    deps,
  );
  return { db, customer, job: j };
}
type S = ReturnType<typeof setup>;
const getJob = (s: S) => s.db.select().from(job).where(eq(job.id, s.job.id)).get()!;
const notes = (s: S) => s.db.select().from(note).where(eq(note.jobId, s.job.id)).all();
const DAY = 86_400_000;

// ---------------------------------------------------------------------------------------------

describe("decodeSignaturePng", () => {
  it("accepts a PNG data URL and returns the bytes", () => {
    expect(decodeSignaturePng(SIGN).equals(SIGN_PNG)).toBe(true);
  });

  it("rejects anything that is not a PNG data URL", () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    for (const bad of [
      dataUrl(jpeg, "image/jpeg"),
      `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`,
      "https://example.com/firma.png",
      `data:image/png,${SIGN_PNG.toString("latin1")}`, // not base64
      `data:image/png;base64,${SIGN_PNG.toString("base64")}!!`, // bad alphabet
      dataUrl(jpeg), // declared PNG, JPEG bytes (magic)
      dataUrl(Buffer.concat([SIGN_PNG.subarray(0, 40), Buffer.alloc(10)])), // truncated PNG
      42,
      null,
    ]) {
      expect(() => decodeSignaturePng(bad), String(bad).slice(0, 40)).toThrow(SIGNATURE_NOT_PNG);
    }
  });

  it("rejects more than 300 KB decoded", () => {
    // random pixels do not compress: a 320×320 RGBA PNG is ~400 KB
    const noise = randomBytes(320 * 320 * 4);
    const big = makePng(320, 320, (x, y) => [...noise.subarray((y * 320 + x) * 4, (y * 320 + x) * 4 + 4)]);
    expect(big.length).toBeGreaterThan(SIGNATURE_MAX_BYTES);
    expect(() => decodeSignaturePng(dataUrl(big))).toThrow(SIGNATURE_TOO_LARGE);
    expect(SIGNATURE_MAX_BYTES).toBe(300 * 1024);
  });

  it("refuses oversized dimensions from the header, before decoding or inflating", () => {
    const spy = vi.spyOn(png, "inspectPng");
    try {
      // 4000×4000 zeros: 62 KB as PNG, 64 MB once inflated
      expect(() => decodeSignaturePng(dataUrl(makePng(4000, 4000, () => [0, 0, 0, 0])))).toThrow(SIGNATURE_NOT_PNG);
      expect(() => decodeSignaturePng(dataUrl(makePng(1601, 10)))).toThrow(SIGNATURE_NOT_PNG);
      expect(() => decodeSignaturePng(dataUrl(makePng(10, 801)))).toThrow(SIGNATURE_NOT_PNG);
      expect(spy).not.toHaveBeenCalled();
      // the largest export (900×300) and the cap itself are fine
      expect(decodeSignaturePng(dataUrl(makePng(900, 300))).length).toBeGreaterThan(0);
      expect(decodeSignaturePng(dataUrl(makePng(1600, 800, () => [0, 0, 0, 0]))).length).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
    }
    expect(inspectPng(makePng(1601, 10), { w: 1600, h: 800 })).toBeNull();
  });

  it("refuses an over-long string arithmetically, without decoding", () => {
    const from = vi.spyOn(Buffer, "from");
    try {
      expect(() => decodeSignaturePng("data:image/png;base64," + "A".repeat(SIGNATURE_DATA_URL_MAX))).toThrow(SIGNATURE_TOO_LARGE);
      expect(from).not.toHaveBeenCalled();
    } finally {
      from.mockRestore();
    }
  });

  it("inspectPng checks structure, CRCs and pixel data length", () => {
    expect(inspectPng(SIGN_PNG)).toEqual({ width: 240, height: 80 });
    const badCrc = Buffer.from(SIGN_PNG);
    badCrc[SIGN_PNG.length - 20] ^= 0xff; // inside IDAT
    expect(inspectPng(badCrc)).toBeNull();
    expect(inspectPng(Buffer.from("not a png"))).toBeNull();
  });
});

describe("saveScreenSignature", () => {
  it("stores the firma attachment and job.signature {mode schermo, name, dataUrl, signedAt}", () => {
    const s = setup();
    const now = new Date("2026-12-02T09:30:00Z");
    const sig = saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: SIGN, signerName: "  Mario   Rossi " }, "u1", now);
    expect(sig).toMatchObject({ mode: "schermo", name: "Mario Rossi", dataUrl: SIGN, signedAt: now.getTime(), byUserId: "u1" });
    const stored = getJob(s).signature!;
    expect(stored).toEqual(sig);
    const a = readAttachment(s.db, stored.attachmentId!)!;
    expect(a.attachment).toMatchObject({ kind: "firma", mime: "image/png", jobId: s.job.id, size: SIGN_PNG.length });
    expect(existsSync(a.absPath)).toBe(true);
  });

  it("rejects a non-PNG data URL, more than 300 KB and an empty name, writing nothing", () => {
    const s = setup();
    const jpeg = dataUrl(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]), "image/jpeg");
    expect(() => saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: jpeg, signerName: "Mario Rossi" }, "u1")).toThrow(
      SIGNATURE_NOT_PNG,
    );
    const big = dataUrl(Buffer.concat([SIGN_PNG.subarray(0, 8), Buffer.alloc(SIGNATURE_MAX_BYTES)]));
    expect(() => saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: big, signerName: "Mario Rossi" }, "u1")).toThrow(
      SIGNATURE_TOO_LARGE,
    );
    for (const name of ["", "   ", "M", "​​", "12"]) {
      expect(() => saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: SIGN, signerName: name }, "u1")).toThrow(NAME_ERROR);
    }
    expect(getJob(s).signature).toBeNull();
    expect(s.db.select().from(attachment).where(eq(attachment.jobId, s.job.id)).all()).toHaveLength(0);
  });

  it("unknown job → UserError", () => {
    const s = setup();
    expect(() => saveScreenSignature(s.db, { jobId: "nope", pngDataUrl: SIGN, signerName: "Mario Rossi" }, "u1")).toThrow(UserError);
  });

  it("re-signing needs replace; the previous signature is archived as a note and its attachment kept", () => {
    const s = setup();
    const first = saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: SIGN, signerName: "Mario Rossi" }, "u1", new Date("2026-12-02T09:30:00Z"));
    expect(() => saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: SIGN, signerName: "Luca Bianchi" }, "u1")).toThrow(ALREADY_SIGNED);
    expect(getJob(s).signature!.name).toBe("Mario Rossi");

    const second = saveScreenSignature(
      s.db,
      { jobId: s.job.id, pngDataUrl: SIGN, signerName: "Luca Bianchi", replace: true },
      "u1",
      new Date("2026-12-02T10:00:00Z"),
    );
    expect(getJob(s).signature!.name).toBe("Luca Bianchi");
    expect(second.attachmentId).not.toBe(first.attachmentId);
    expect(readAttachment(s.db, first.attachmentId!)).not.toBeNull();
    const archived = notes(s)
      .map((n) => n.body)
      .filter((b) => b.startsWith("Firma precedente"));
    expect(archived).toHaveLength(1);
    expect(archived[0]).toContain("Firma precedente sostituita");
    expect(archived[0]).toContain("sullo schermo da Mario Rossi il 02/12/2026 alle 10:30");
    expect(archived[0]).toContain("Anna Operatrice");
    // M-4: each signature leaves a timeline note, written with it
    expect(notes(s).filter((n) => n.body.startsWith("Scheda progetto firmata")).map((n) => [n.body, n.authorId])).toEqual([
      ["Scheda progetto firmata su schermo da Mario Rossi", "u1"],
      ["Scheda progetto firmata su schermo da Luca Bianchi", "u1"],
    ]);
  });
});

describe("createSignLink", () => {
  it("32-byte token valid 14 days; emails the link with the project sheet attached; notes it", async () => {
    const s = setup();
    const { deps, sent } = testDeps({ baseUrl: BASE });
    const r = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    expect(r.token).toMatch(/^[\w-]{43}$/);
    expect(Buffer.from(r.token, "base64url")).toHaveLength(32);
    expect(r.url).toBe(`${BASE}/firma/${r.token}`);
    expect(r.expiresAt.getTime()).toBe(deps.now().getTime() + SIGN_LINK_DAYS * DAY);
    expect(SIGN_LINK_DAYS).toBe(14);
    const j = getJob(s);
    expect(j.signToken).toBe(r.token);
    expect(j.signTokenExpiresAt!.getTime()).toBe(r.expiresAt.getTime());

    expect(r.emailedTo).toBe("mario@example.com");
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("mario@example.com");
    expect(sent[0].subject).toContain(s.job.code);
    expect(sent[0].text).toContain(r.url);
    expect(sent[0].text).toContain("16/12/2026"); // valid until (Europe/Rome)
    expect(sent[0].html).toContain(`href="${r.url}"`);
    expect(sent[0].html).toContain("Firma la scheda progetto");
    expect(sent[0].attachments).toHaveLength(1);
    expect(sent[0].attachments![0].filename).toBe(`${s.job.code}-scheda-progetto.pdf`);
    const pdf = readPdf(sent[0].attachments![0].content);
    expect(pdf.flat).toContain(s.job.code);
    expect(r.whatsappUrl).toMatch(/^https:\/\/wa\.me\/393471234567\?text=/);
    expect(decodeURIComponent(r.whatsappUrl!)).toContain(r.url);
    expect(notes(s).map((n) => n.body)).toEqual([expect.stringContaining("Link per la firma inviato a mario@example.com")]);
  });

  it("re-sign: the attached receipt is unsigned (never shows the signature being replaced)", async () => {
    const s = setup();
    saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: SIGN, signerName: "Mario Rossi" }, "u1");
    const signedPdf = readPdf(await renderReceipt(s.db, s.job.id, { copies: "cliente", baseUrl: BASE }));
    expect(signedPdf.flat).toContain("Mario Rossi il");
    const { deps, sent } = testDeps({ baseUrl: BASE });
    await createSignLink(s.db, s.job.id, deps, { byUserId: "u1", replace: true });
    const pdf = readPdf(sent[0].attachments![0].content);
    expect(pdf.flat).toContain(s.job.code);
    expect(pdf.flat).not.toMatch(/Firmato (sullo schermo|online|su carta)/i);
    expect(pdf.flat).not.toContain("Mario Rossi il");
  });

  it("closed project (chiuso / annullato): no link, Italian error, nothing written", async () => {
    for (const status of ["chiuso", "annullato"] as const) {
      const s = setup();
      s.db.update(job).set({ status }).where(eq(job.id, s.job.id)).run();
      const { deps, sent } = testDeps({ baseUrl: BASE });
      await expect(createSignLink(s.db, s.job.id, deps, { byUserId: "u1" })).rejects.toThrow(SIGN_LINK_CLOSED);
      expect(getJob(s).signToken).toBeNull();
      expect(sent).toHaveLength(0);
      expect(notes(s)).toHaveLength(0);
      // screen and paper stay available
      expect(saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: SIGN, signerName: "Mario Rossi" }, "u1").mode).toBe("schermo");
    }
  });

  it("a new link replaces the previous token", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const a = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    const b = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    expect(b.token).not.toBe(a.token);
    expect(getJob(s).signToken).toBe(b.token);
    expect(signByToken(s.db, { token: a.token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null }, deps)).toBe("not_found");
  });

  it("no email: the link is still created (WhatsApp / copy), nothing sent", async () => {
    const s = setup({ email: "" });
    const { deps, sent } = testDeps({ baseUrl: BASE });
    const r = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    expect(sent).toHaveLength(0);
    expect(r.emailedTo).toBeNull();
    expect(r.emailError).toBeNull();
    expect(getJob(s).signToken).toBe(r.token);
    expect(r.whatsappUrl).not.toBeNull();
    expect(notes(s)[0].body).toContain("Link per la firma creato");
  });

  it("invalid phone: no WhatsApp url; a failing mailer keeps the link and reports the error", async () => {
    const s = setup({ phone: "12" });
    const { deps } = testDeps({
      baseUrl: BASE,
      mailer: {
        send: async () => {
          throw new Error("smtp down");
        },
      },
    });
    const r = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    expect(r.whatsappUrl).toBeNull();
    expect(r.emailedTo).toBeNull();
    expect(r.emailError).toMatch(/non riuscito/);
    expect(getJob(s).signToken).toBe(r.token);
  });

  it("an already signed job needs replace", async () => {
    const s = setup();
    saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: SIGN, signerName: "Mario Rossi" }, "u1");
    const { deps } = testDeps({ baseUrl: BASE });
    await expect(createSignLink(s.db, s.job.id, deps, { byUserId: "u1" })).rejects.toThrow(ALREADY_SIGNED);
    await expect(createSignLink(s.db, s.job.id, deps, { byUserId: "u1", replace: true })).resolves.toMatchObject({
      url: expect.stringContaining("/firma/"),
    });
  });
});

describe("signByToken", () => {
  it("first use ok, second used; stores mode link with IP and user agent and notifies the assignees", async () => {
    const s = setup();
    const { deps, notified } = testDeps({ baseUrl: BASE });
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    const input = { token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: "203.0.113.7", userAgent: "Mozilla/5.0 Test" };
    expect(signByToken(s.db, input, deps)).toBe("ok");
    const j = getJob(s);
    expect(j.signToken).toBeNull();
    expect(j.signTokenExpiresAt).toBeNull();
    expect(j.signature).toMatchObject({
      mode: "link",
      name: "Mario Rossi",
      dataUrl: SIGN,
      signedAt: deps.now().getTime(),
      ip: "203.0.113.7",
      userAgent: "Mozilla/5.0 Test",
      byUserId: null,
    });
    expect(readAttachment(s.db, j.signature!.attachmentId!)!.attachment.kind).toBe("firma");
    expect(notified).toEqual([
      { userIds: ["u1"], title: `Scheda progetto firmata · ${s.job.code}`, body: expect.stringContaining("Mario Rossi"), url: `/progetti/${s.job.id}` },
    ]);
    expect(notes(s).filter((n) => n.body.startsWith("Scheda progetto firmata")).map((n) => [n.body, n.authorId])).toEqual([
      ["Scheda progetto firmata online da Mario Rossi", "cliente"],
    ]);

    // double submit: nothing written a second time
    expect(signByToken(s.db, { ...input, signerName: "Luca Bianchi" }, deps)).toBe("used");
    expect(getJob(s).signature!.name).toBe("Mario Rossi");
    expect(s.db.select().from(attachment).where(and(eq(attachment.jobId, s.job.id), eq(attachment.kind, "firma"))).all()).toHaveLength(1);
    expect(notified).toHaveLength(1);
  });

  it("expired beyond 14 days; still valid just before", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const { token, expiresAt } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    const later = (ms: number) => testDeps({ baseUrl: BASE, now: () => new Date(ms) }).deps;
    const input = { token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null };
    expect(signByToken(s.db, input, later(deps.now().getTime() + 14 * DAY + 1))).toBe("expired");
    expect(getJob(s).signature).toBeNull();
    expect(signByToken(s.db, input, later(expiresAt.getTime() - 60_000))).toBe("ok");
  });

  it("unknown or malformed token → not_found; invalid input → UserError", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    expect(signByToken(s.db, { token: "x".repeat(43), pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null }, deps)).toBe("not_found");
    expect(signByToken(s.db, { token: "../../etc", pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null }, deps)).toBe("not_found");
    expect(() => signByToken(s.db, { token, pngDataUrl: SIGN, signerName: " ", ip: null }, deps)).toThrow(NAME_ERROR);
    expect(() => signByToken(s.db, { token, pngDataUrl: "data:image/gif;base64,R0lG", signerName: "Mario Rossi", ip: null }, deps)).toThrow(
      SIGNATURE_NOT_PNG,
    );
    expect(getJob(s).signToken).toBe(token);
  });

  it("resolves the token before touching the image: unknown, used or expired tokens never decode it", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    // a 4000×4000 all-zero PNG: ~60 KB compressed, 64 MB inflated
    const bomb = dataUrl(makePng(4000, 4000, () => [0, 0, 0, 0]));
    const spy = vi.spyOn(png, "inspectPng");
    const dims = vi.spyOn(png, "pngDimensions");
    try {
      expect(signByToken(s.db, { token: "a".repeat(43), pngDataUrl: bomb, signerName: "Mario Rossi", ip: null }, deps)).toBe("not_found");
      const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
      const late = testDeps({ baseUrl: BASE, now: () => new Date(deps.now().getTime() + 15 * DAY) }).deps;
      expect(signByToken(s.db, { token, pngDataUrl: bomb, signerName: "Mario Rossi", ip: null }, late)).toBe("expired");
      expect(spy).not.toHaveBeenCalled();
      expect(dims).not.toHaveBeenCalled();
      // an active token gets to the image check, which refuses the size from the header alone
      expect(() => signByToken(s.db, { token, pngDataUrl: bomb, signerName: "Mario Rossi", ip: null }, deps)).toThrow(SIGNATURE_NOT_PNG);
      expect(dims).toHaveBeenCalled();
      expect(spy).not.toHaveBeenCalled();
      expect(getJob(s).signToken).toBe(token);
      expect(signByToken(s.db, { token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null }, deps)).toBe("ok");
      spy.mockClear();
      expect(signByToken(s.db, { token, pngDataUrl: bomb, signerName: "Mario Rossi", ip: null }, deps)).toBe("used");
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      dims.mockRestore();
    }
  });

  it("a link on a job closed after it was sent counts as expired", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    const closedAt = new Date(deps.now().getTime() + DAY);
    s.db.update(job).set({ status: "annullato", statusChangedAt: closedAt }).where(eq(job.id, s.job.id)).run();
    const p = loadSignPage(s.db, token, deps.now());
    expect(p.state).toBe("expired");
    expect(p.state === "expired" && p.expiredAt.getTime()).toBe(closedAt.getTime());
    expect(signByToken(s.db, { token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null }, deps)).toBe("expired");
    expect(getJob(s).signature).toBeNull();
    expect(loadJobPage(s.db, s.job.id, BASE, deps.now())!.signLink).toMatchObject({ expired: true, closed: true });
  });

  it("“already signed” lookups use the link-hash index, not a table scan", () => {
    const s = setup();
    const plan = s.db.all<{ detail: string }>(
      sql`EXPLAIN QUERY PLAN SELECT id FROM ${job} WHERE ${linkHashCondition("z".repeat(43))}`,
    );
    expect(plan.map((r) => r.detail).join(" ")).toContain("job_signature_linkHash_idx");
  });

  it("signing a re-sign link archives the previous signature", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    markPaperSigned(s.db, { jobId: s.job.id }, "u1", new Date("2026-12-01T15:00:00Z"));
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1", replace: true });
    expect(signByToken(s.db, { token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null }, deps)).toBe("ok");
    expect(notes(s).some((n) => n.body.includes("Firma precedente sostituita") && n.body.includes("su carta"))).toBe(true);
  });
});

describe("markPaperSigned", () => {
  it("sets mode carta, with or without the scan", () => {
    const s = setup();
    const now = new Date("2026-12-02T11:00:00Z");
    const sig = markPaperSigned(s.db, { jobId: s.job.id }, "u1", now);
    expect(sig).toEqual({
      mode: "carta",
      signedAt: now.getTime(),
      byUserId: "u1",
      // Task 12b (I1): the conditions current when it is marked
      conditionsSnapshot: expect.objectContaining({ at: now.getTime() }),
    });
    expect(getJob(s).signature).toEqual(sig);
    expect(notes(s).map((n) => n.body)).toEqual(["Scheda progetto firmata su carta"]);

    const t = setup();
    const scan = saveAttachment(t.db, { jobId: t.job.id, kind: "scansione_firma", file: { buffer: Buffer.from("%PDF-1.4\n%%EOF"), mime: "application/pdf" } }, "u1");
    expect(markPaperSigned(t.db, { jobId: t.job.id, scanAttachmentId: scan.id }, "u1", now)).toMatchObject({
      mode: "carta",
      scanAttachmentId: scan.id,
    });
  });

  it("refuses a scan of another job or of another kind", () => {
    const s = setup();
    const other = setup();
    const foreign = saveAttachment(other.db, { jobId: other.job.id, kind: "scansione_firma", file: { buffer: SIGN_PNG, mime: "image/png" } }, "u1");
    expect(() => markPaperSigned(s.db, { jobId: s.job.id, scanAttachmentId: foreign.id }, "u1")).toThrow(UserError);
    const photo = saveAttachment(s.db, { jobId: s.job.id, kind: "foto", file: { buffer: SIGN_PNG, mime: "image/png" } }, "u1");
    expect(() => markPaperSigned(s.db, { jobId: s.job.id, scanAttachmentId: photo.id }, "u1")).toThrow(UserError);
    expect(getJob(s).signature).toBeNull();
  });

  it("closes a pending link: the customer then sees “already signed”", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    expect(loadSignPage(s.db, token, deps.now()).state).toBe("active");
    markPaperSigned(s.db, { jobId: s.job.id }, "u1", deps.now());
    expect(getJob(s).signToken).toBeNull();
    expect(loadSignPage(s.db, token, deps.now()).state).toBe("used");
    expect(signByToken(s.db, { token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null }, deps)).toBe("used");
  });
});

describe("loadSignPage", () => {
  it("active: code, title, type and rendered conditions; never the brief, contacts or notes", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    const p = loadSignPage(s.db, token, deps.now());
    if (p.state !== "active") throw new Error(p.state);
    expect(p.code).toBe(s.job.code);
    expect(p.title).toBe("Sito vetrina");
    expect(p.servicesLabel).toBe("Sito vetrina");
    expect(p.conditions).toContain("inKarma"); // {{ragioneSociale}} filled in
    expect(p.conditions).not.toContain("{{");
    const json = JSON.stringify(p);
    for (const hidden of ["mario@example.com", "347", "Sito di cinque pagine", "Anna"]) {
      expect(json).not.toContain(hidden);
    }
  });

  it("expired / used / not_found", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    expect(loadSignPage(s.db, token, new Date(deps.now().getTime() + 15 * DAY)).state).toBe("expired");
    signByToken(s.db, { token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null }, deps);
    const used = loadSignPage(s.db, token, deps.now());
    expect(used.state).toBe("used");
    expect(used.state === "used" && used.signedAt.getTime()).toBe(deps.now().getTime());
    expect(loadSignPage(s.db, "y".repeat(43), deps.now()).state).toBe("not_found");
    expect(loadSignPage(s.db, "bad token", deps.now()).state).toBe("not_found");
  });
});

describe("job page and receipt", () => {
  it("loadJobPage exposes a signature summary without the data URL", async () => {
    const s = setup();
    saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: SIGN, signerName: "Mario Rossi" }, "u1");
    const page = loadJobPage(s.db, s.job.id, BASE)!;
    expect(page.signature).toMatchObject({ mode: "schermo", name: "Mario Rossi", recordedBy: "Anna Operatrice" });
    expect(page.signature!.imageId).toBeTruthy();
    expect(JSON.stringify(page)).not.toContain("data:image/png");
    expect(page.signLink).toBeNull();

    const t = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const link = await createSignLink(t.db, t.job.id, deps, { byUserId: "u1" });
    const tp = loadJobPage(t.db, t.job.id, BASE)!;
    expect(tp.signLink).toMatchObject({ url: link.url, expiresAt: link.expiresAt });
  });

  it("receipt: link signature reads “firmato online”, paper reads “Firmato su carta il …”", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    signByToken(s.db, { token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null }, deps);
    const online = readPdf(await renderReceipt(s.db, s.job.id, { copies: "cliente", baseUrl: BASE }));
    expect(online.flat).toContain("Firma del cliente — firmato online");
    expect(online.flat).toContain("Firmato online da Mario Rossi il 02/12/2026 alle 10:00");
    expect(online.everything).toMatch(/\/Subtype \/Image/);

    const t = setup();
    markPaperSigned(t.db, { jobId: t.job.id }, "u1", new Date("2026-12-02T15:00:00Z"));
    const paper = readPdf(await renderReceipt(t.db, t.job.id, { copies: "cliente", baseUrl: BASE }));
    expect(paper.flat).toContain("Firmato su carta il 02/12/2026");
    expect(paper.flat).not.toContain("firmato online");
    expect(paper.flat).not.toContain("Firmato sullo schermo");
  });
});

describe("signature export (browser canvas → PNG)", () => {
  it("inkBounds finds the inked rectangle; null when blank", () => {
    const w = 50;
    const h = 20;
    const data = new Uint8ClampedArray(w * h * 4);
    expect(inkBounds(data, w, h)).toBeNull();
    for (const [x, y] of [
      [10, 5],
      [30, 12],
    ]) data[(y * w + x) * 4 + 3] = 255;
    expect(inkBounds(data, w, h)).toEqual({ x: 10, y: 5, w: 21, h: 8 });
  });

  it("exportBox trims with padding and scales down within the max size", () => {
    // a 3× phone canvas (1029×600 device px) fully inked: scaled to fit EXPORT_MAX
    const big = exportBox({ x: 0, y: 0, w: 1029, h: 600 }, 1029, 600);
    expect(big.dw).toBeLessThanOrEqual(EXPORT_MAX.w);
    expect(big.dh).toBeLessThanOrEqual(EXPORT_MAX.h);
    expect(big.sx).toBe(0);
    expect(big.sw).toBe(1029);
    // small signature: trimmed (padding kept inside the canvas), not upscaled
    const small = exportBox({ x: 100, y: 50, w: 200, h: 60 }, 1029, 600);
    expect(small).toMatchObject({ sx: 84, sy: 34, sw: 232, sh: 92, dw: 232, dh: 92 });
  });

  it("the worst case export (max size, dense strokes) is well under 300 KB", () => {
    const { w, h } = EXPORT_MAX;
    // dense anti-aliased scribble over the whole box
    const png = makePng(w, h, (x, y) => {
      const d = Math.abs(((x * 7 + y * 13) % 23) - 11);
      return d < 3 ? [17, 24, 39, 255 - d * 70] : [0, 0, 0, 0];
    });
    expect(png.length).toBeLessThan(SIGNATURE_MAX_BYTES / 3);
  });
});
