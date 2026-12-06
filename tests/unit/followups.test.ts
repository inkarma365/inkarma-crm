import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { projectInput } from "../helpers/project";
import { customer as customerTable, job, user } from "@/db/schema";
import { CONDITIONS_CHANGED, currentConditions } from "@/server/conditions";
import { createCustomer, type CustomerInput } from "@/server/customers";
import { loadProjectSheetData } from "@/server/documents";
import { createJob, intakeInput } from "@/server/jobs";
import { loadJobPage } from "@/server/job-page";
import { sendQuote } from "@/server/quote";
import { getSettings, updateSettings } from "@/server/settings";
import { createSignLink, loadSignPage, markPaperSigned, saveScreenSignature, signByToken } from "@/server/signature";
import { changeStatus, STALE_STATUS } from "@/server/status";

const BASE = "https://crm.example.test";
let dataDir = "";
beforeAll(() => {
  process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-followups-"));
  process.env.DATA_DIR = dataDir;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makePng(w: number, h: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.abs(y - x / 3) < 3) raw.set([20, 20, 30, 255], y * (1 + w * 4) + 1 + x * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const SIGN = `data:image/png;base64,${makePng(240, 80).toString("base64")}`;
const DAY = 86_400_000;

function setup(c: Partial<CustomerInput> = {}) {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna Operatrice", email: "anna@x.it", role: "user" }).run();
  const customer = createCustomer(db, { name: "Mario Rossi", phone: "+39 347 123 4567", email: "mario@example.com", ...c });
  const { deps } = testDeps({ baseUrl: BASE });
  const { job: j } = createJob(
    db,
    intakeInput.parse(projectInput(customer.id)),
    "u1",
    deps,
  );
  return { db, customer, job: j };
}
type S = ReturnType<typeof setup>;
const getJob = (s: S) => s.db.select().from(job).where(eq(job.id, s.job.id)).get()!;
const getCustomer = (s: S) => s.db.select().from(customerTable).where(eq(customerTable.id, s.customer.id)).get()!;
const at = (ms: number) => testDeps({ baseUrl: BASE, now: () => new Date(ms) });
const T0 = new Date("2026-12-02T09:00:00Z").getTime();

// ---------------------------------------------------------------------------------------------
// I1: the conditions the customer signed are snapshotted
// ---------------------------------------------------------------------------------------------

describe("conditions snapshot (I1)", () => {
  it("currentConditions renders the company name and hashes the text (sha256)", () => {
    const s = setup();
    const c = currentConditions(getSettings(s.db), "web");
    expect(c.text).toContain("inKarma");
    expect(c.text).not.toContain("{{");
    expect(c.hash).toBe(createHash("sha256").update(c.text).digest("hex"));
  });

  it("screen signature: snapshot stored; the project sheet keeps the signed text after the settings change", () => {
    const s = setup();
    const before = currentConditions(getSettings(s.db), "web");
    const sig = saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: SIGN, signerName: "Mario Rossi" }, "u1", new Date(T0));
    expect(sig.conditionsSnapshot).toEqual({ workspace: "web", text: before.text, hash: before.hash, at: T0 });
    expect(getJob(s).signature?.conditionsSnapshot?.hash).toBe(before.hash);

    updateSettings(s.db, { conditions: { web: "NUOVE CONDIZIONI DI MARZO per {{ragioneSociale}}" } });
    const doc = loadProjectSheetData(s.db, s.job.id, BASE)!;
    expect(doc.conditions).toBe(before.text);
    expect(doc.conditions).not.toContain("NUOVE CONDIZIONI");
    // the unsigned copy (re-sign link email) shows what the customer is asked to sign now
    const unsigned = loadProjectSheetData(s.db, s.job.id, BASE, { unsigned: true })!;
    expect(unsigned.conditions).toContain("NUOVE CONDIZIONI DI MARZO per inKarma");
    expect(unsigned.job.signature).toBeNull();
  });

  it("an unsigned project prints the current text", () => {
    const s = setup();
    updateSettings(s.db, { conditions: { web: "Testo attuale di {{ragioneSociale}}" } });
    expect(loadProjectSheetData(s.db, s.job.id, BASE)!.conditions).toBe("Testo attuale di inKarma");
  });

  it("paper signature snapshots the text current when it is marked", () => {
    const s = setup();
    const sig = markPaperSigned(s.db, { jobId: s.job.id }, "u1", new Date(T0));
    expect(sig.conditionsSnapshot?.text).toBe(currentConditions(getSettings(s.db), "web").text);
  });

  it("link: the page exposes the hash; signing with it snapshots exactly what was shown", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    const page = loadSignPage(s.db, token, deps.now());
    if (page.state !== "active") throw new Error(page.state);
    expect(page.conditionsHash).toBe(createHash("sha256").update(page.conditions).digest("hex"));
    expect(
      signByToken(s.db, { token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null, conditionsHash: page.conditionsHash }, deps),
    ).toBe("ok");
    expect(getJob(s).signature?.conditionsSnapshot).toMatchObject({ text: page.conditions, hash: page.conditionsHash });
  });

  it("link: conditions changed after the page was loaded → Italian error, nothing written, link still valid", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    const page = loadSignPage(s.db, token, deps.now());
    if (page.state !== "active") throw new Error(page.state);
    updateSettings(s.db, { conditions: { web: "Condizioni riviste dal legale" } });
    const input = { token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null };
    expect(() => signByToken(s.db, { ...input, conditionsHash: page.conditionsHash }, deps)).toThrow(CONDITIONS_CHANGED);
    expect(() => signByToken(s.db, { ...input, conditionsHash: "" }, deps)).toThrow(CONDITIONS_CHANGED);
    expect(getJob(s).signature).toBeNull();
    expect(getJob(s).signToken).toBe(token);
    const reloaded = loadSignPage(s.db, token, deps.now());
    if (reloaded.state !== "active") throw new Error(reloaded.state);
    expect(reloaded.conditions).toBe("Condizioni riviste dal legale");
    expect(signByToken(s.db, { ...input, conditionsHash: reloaded.conditionsHash }, deps)).toBe("ok");
  });
});

// ---------------------------------------------------------------------------------------------
// M3: signing the project sheet records the privacy consent
// ---------------------------------------------------------------------------------------------

describe("privacy consent at signature (M3)", () => {
  it("sets privacyAcceptedAt to the signature time when missing", () => {
    const s = setup();
    expect(getCustomer(s).privacyAcceptedAt).toBeNull();
    saveScreenSignature(s.db, { jobId: s.job.id, pngDataUrl: SIGN, signerName: "Mario Rossi" }, "u1", new Date(T0));
    expect(getCustomer(s).privacyAcceptedAt?.getTime()).toBe(T0);
  });

  it("keeps an earlier consent date", () => {
    const s = setup({ privacyAccepted: true });
    const first = getCustomer(s).privacyAcceptedAt!.getTime();
    markPaperSigned(s.db, { jobId: s.job.id }, "u1", new Date(T0 + 5 * DAY));
    expect(getCustomer(s).privacyAcceptedAt!.getTime()).toBe(first);
  });
});

// ---------------------------------------------------------------------------------------------
// M4: closing a job clears the open sign link
// ---------------------------------------------------------------------------------------------

describe("terminal status clears the sign token (M4)", () => {
  it("annullato then reopened: the old link does not come back", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    await changeStatus(s.db, { jobId: s.job.id, to: "annullato", byUserId: "u1", sendEmail: false }, deps);
    expect(getJob(s)).toMatchObject({ signToken: null, signTokenExpiresAt: null });
    await changeStatus(s.db, { jobId: s.job.id, to: "in_sviluppo", byUserId: "u1", sendEmail: false }, deps);
    expect(loadSignPage(s.db, token, deps.now()).state).toBe("not_found");
    expect(signByToken(s.db, { token, pngDataUrl: SIGN, signerName: "Mario Rossi", ip: null }, deps)).toBe("not_found");
    expect(loadJobPage(s.db, s.job.id, BASE, deps.now())!.signLink).toBeNull();
  });

  it("non-terminal changes keep the link", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    const { token } = await createSignLink(s.db, s.job.id, deps, { byUserId: "u1" });
    await changeStatus(s.db, { jobId: s.job.id, to: "in_sviluppo", byUserId: "u1", sendEmail: false }, deps);
    expect(getJob(s).signToken).toBe(token);
  });
});

// ---------------------------------------------------------------------------------------------
// M11: a revised quote submitted twice
// ---------------------------------------------------------------------------------------------

describe("quote revision is version-checked (M11)", () => {
  it("two submits of the same revision: the second is stale, no second email", async () => {
    const s = setup();
    const { deps, sent } = testDeps({ baseUrl: BASE });
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 10_000, description: "Sito vetrina", byUserId: "u1", expectedVersion: 0 }, deps);
    sent.length = 0;
    const rev = { jobId: s.job.id, amountCents: 12_000, description: "Sito vetrina + manutenzione", byUserId: "u1", expectedFrom: "proposta_inviata" as const, expectedVersion: 1 };
    const r = await sendQuote(s.db, rev, deps);
    expect(r.version).toBe(2);
    await expect(sendQuote(s.db, rev, deps)).rejects.toThrow(STALE_STATUS);
    expect(getJob(s).quoteVersion).toBe(2);
    expect(sent).toHaveLength(1);
  });

  it("without expectedVersion (non-UI callers) behaves as before", async () => {
    const s = setup();
    const { deps } = testDeps({ baseUrl: BASE });
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 10_000, description: "Sito vetrina", byUserId: "u1" }, deps);
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 11_000, description: "Sito vetrina", byUserId: "u1" }, deps);
    expect(getJob(s).quoteVersion).toBe(2);
  });
});

// ---------------------------------------------------------------------------------------------
// M12: two operators create a sign link at the same time
// ---------------------------------------------------------------------------------------------

describe("sign link creation is updatedAt-checked (M12)", () => {
  it("the second operator, working from the same page state, is told to reload; the first link stays", async () => {
    const s = setup();
    const seen = getJob(s).updatedAt.getTime();
    const first = await createSignLink(s.db, s.job.id, at(T0 + 1000).deps, { byUserId: "u1", expectedUpdatedAt: seen });
    await expect(
      createSignLink(s.db, s.job.id, at(T0 + 1000).deps, { byUserId: "u1", expectedUpdatedAt: seen }),
    ).rejects.toThrow(STALE_STATUS);
    expect(getJob(s).signToken).toBe(first.token);
  });

  it("updatedAt always moves forward, even within the same millisecond", async () => {
    const s = setup();
    const seen = getJob(s).updatedAt.getTime();
    await createSignLink(s.db, s.job.id, at(seen).deps, { byUserId: "u1", expectedUpdatedAt: seen });
    expect(getJob(s).updatedAt.getTime()).toBeGreaterThan(seen);
  });
});
