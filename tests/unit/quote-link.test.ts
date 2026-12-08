import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { openDb, type Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { job, quoteLink, quoteView, user } from "@/db/schema";
import { isQuoteToken } from "@/domain/quote-token";
import { createCustomer } from "@/server/customers";
import { createJob, intakeInput } from "@/server/jobs";
import { sendQuote, respondToQuoteByLink, quotePdfFilename } from "@/server/quote";
import {
  listJobQuoteLinks,
  loadPublicQuote,
  purgeOldQuoteViews,
  QUOTE_OPEN_DEDUP_MS,
  quoteLinkByToken,
  quoteOpenAllowed,
  recordQuoteFetch,
  recordQuoteOpen,
} from "@/server/quote-link";
import { loadJobPage } from "@/server/job-page";
import { loadPublicJob } from "@/server/public-job";
import { updateSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { projectInput } from "../helpers/project";

const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0";
const BOT = "WhatsApp/2.23.20.0 A";
const CUSTOMER = { ip: "203.0.113.7", userAgent: PHONE };

function setup() {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  const customer = createCustomer(db, { name: "Mario Rossi", phone: "+39 347 123 4567", email: "mario@example.com" });
  const { job: j } = createJob(db, intakeInput.parse(projectInput(customer.id)), "u1", testDeps().deps);
  return { db, job: j };
}

async function sent(s: ReturnType<typeof setup>, over: { amountCents?: number; description?: string; attachPdf?: boolean; expectedVersion?: number } = {}) {
  const t = testDeps();
  const r = await sendQuote(
    s.db,
    { jobId: s.job.id, amountCents: over.amountCents ?? 25_000, description: over.description ?? "Sito vetrina completo", byUserId: "u1", ...over },
    t.deps,
  );
  return { ...r, ...t };
}

const at = (iso: string) => testDeps({ now: () => new Date(iso) });
const links = (db: Db) => db.select().from(quoteLink).all();
const views = (db: Db) => db.select().from(quoteView).all();
const assign = (s: ReturnType<typeof setup>) => s.db.$client.prepare("INSERT OR IGNORE INTO job_assignee (jobId, userId) VALUES (?, 'u1')").run(s.job.id);

describe("sendQuote creates the quote link", () => {
  it("in the same transaction, with a snapshot of the quote", async () => {
    const s = setup();
    const r = await sent(s);
    expect(isQuoteToken(r.token)).toBe(true);
    const [l] = links(s.db);
    expect(l).toMatchObject({ jobId: s.job.id, version: 1, token: r.token, amountCents: 25_000, description: "Sito vetrina completo", sentById: "u1", pdfAttached: false, openCount: 0, firstOpenedAt: null });
  });

  it("leaves no link when the send is refused", async () => {
    const s = setup();
    await expect(sent(s, { expectedVersion: 5 })).rejects.toThrow();
    expect(links(s.db)).toHaveLength(0);
    await expect(sent(s, { amountCents: -1 })).rejects.toThrow();
    expect(links(s.db)).toHaveLength(0);
    expect(s.db.select().from(job).where(eq(job.id, s.job.id)).get()!.quoteVersion).toBe(0);
  });

  it("a revision creates a second link; v1 stays readable and says it was replaced", async () => {
    const s = setup();
    const a = await sent(s);
    const b = await sent(s, { amountCents: 30_000, description: "Versione 2" });
    expect(links(s.db).map((l) => l.version).sort()).toEqual([1, 2]);
    const v1 = loadPublicQuote(s.db, a.token)!;
    expect(v1).toMatchObject({ superseded: true, canRespond: false, currentToken: b.token, amountCents: 25_000, description: "Sito vetrina completo", number: `${s.job.code}-v1` });
    const v2 = loadPublicQuote(s.db, b.token)!;
    expect(v2).toMatchObject({ superseded: false, canRespond: true, currentToken: null, amountCents: 30_000 });
    expect(loadPublicJob(s.db, s.job.publicToken)!.quoteLinkToken).toBe(b.token);
  });

  it("exposes nothing but the quote, the customer's own details and the company", async () => {
    const s = setup();
    const r = await sent(s);
    const q = loadPublicQuote(s.db, r.token)!;
    expect(JSON.stringify(q)).not.toMatch(/Anna|anna@x\.it|Sito di cinque pagine/);
    expect(q.customer.name).toBe("Mario Rossi");
    expect(loadPublicQuote(s.db, "a".repeat(26))).toBeNull();
    expect(loadPublicQuote(s.db, "../x")).toBeNull();
  });

  it("prints the validity from the settings, and none when 0", async () => {
    const s = setup();
    const r = await sent(s);
    const sentAt = quoteLinkByToken(s.db, r.token)!.sentAt.getTime();
    // end of the Rome day 30 days after the send (2026-12-02 → 01/01/2027, 23:59:59.999 Rome)
    expect(loadPublicQuote(s.db, r.token)!.validUntil!.toISOString()).toBe("2027-01-01T22:59:59.999Z");
    expect(sentAt).toBe(new Date("2026-12-02T09:00:00Z").getTime());
    expect(loadPublicQuote(s.db, r.token, { now: () => new Date("2027-01-02T09:00:00Z") })).toMatchObject({
      expired: true,
      amountNote: "",
      vatRate: 22,
      customerKind: "privato",
    });
    expect(loadPublicQuote(s.db, r.token, { now: () => new Date("2026-12-10T09:00:00Z") })!.expired).toBe(false);
    updateSettings(s.db, { quote: { validityDays: 0 } });
    expect(loadPublicQuote(s.db, r.token, { now: () => new Date("2030-01-01T00:00:00Z") })).toMatchObject({ validUntil: null, expired: false });
  });
});

describe("quote email", () => {
  it("uses the /preventivo- link, the quote button and {{link_progetto}}", async () => {
    const s = setup();
    updateSettings(s.db, { quoteTemplate: { body: "Ecco: {{link}} — progetto: {{link_progetto}}" } });
    const r = await sent(s);
    const m = r.sent[0];
    expect(m.text).toContain(`Ecco: http://localhost:3000/preventivo-${r.token} — progetto: http://localhost:3000/s/${s.job.publicToken}`);
    expect(m.html).toContain(`href="http://localhost:3000/preventivo-${r.token}"`);
    expect(m.html).toContain(">Apri il preventivo</a>");
    expect(m.attachments?.some((a) => a.contentType === "application/pdf")).toBeFalsy();
  });

  it("attaches the PDF only with attachPdf, and records the choice", async () => {
    const s = setup();
    const r = await sent(s, { attachPdf: true });
    const pdf = r.sent[0].attachments!.find((a) => a.contentType === "application/pdf")!;
    expect(pdf.filename).toBe(quotePdfFilename(s.job.code, 1));
    expect(pdf.content.subarray(0, 5).toString()).toBe("%PDF-");
    expect(links(s.db)[0].pdfAttached).toBe(true);
  });

  it("keeps the change but marks the email as failed when the PDF cannot be built", async () => {
    const s = setup();
    const t = testDeps();
    // the customer link is created, the mailer is never reached when attachments throw: simulate with a failing mailer
    const deps = { ...t.deps, mailer: { send: async () => { throw new Error("boom"); } } };
    const r = await sendQuote(s.db, { jobId: s.job.id, amountCents: 100, description: "x", byUserId: "u1", attachPdf: true }, deps);
    expect(r.emailStatus).toBe("errore");
    expect(links(s.db)).toHaveLength(1);
  });
});

describe("recordQuoteOpen", () => {
  it("ignores bots and staff, and unknown tokens: nothing written", async () => {
    const s = setup();
    const { token } = await sent(s);
    const { deps, notified } = testDeps();
    expect(recordQuoteOpen(s.db, token, { ip: "1.1.1.1", userAgent: BOT }, { kind: "open", source: "preventivo" }, deps)).toBe("ignored");
    expect(recordQuoteOpen(s.db, token, { ip: "1.1.1.1", userAgent: null }, { kind: "open", source: "preventivo" }, deps)).toBe("ignored");
    expect(recordQuoteOpen(s.db, token, { ...CUSTOMER, staff: true }, { kind: "open", source: "preventivo" }, deps)).toBe("ignored");
    expect(recordQuoteOpen(s.db, "z".repeat(26), CUSTOMER, { kind: "open", source: "preventivo" }, deps)).toBe("ignored");
    expect(views(s.db)).toHaveLength(0);
    expect(links(s.db)[0]).toMatchObject({ openCount: 0, firstOpenedAt: null });
    expect(notified).toHaveLength(0);
  });

  it("counts an open, keeps firstOpenedAt on the second and notifies the assignees once", async () => {
    const s = setup();
    assign(s);
    const { token } = await sent(s);
    const first = at("2026-12-08T10:00:00Z");
    expect(recordQuoteOpen(s.db, token, CUSTOMER, { kind: "open", source: "preventivo" }, first.deps)).toBe("recorded");
    expect(first.notified).toHaveLength(1);
    expect(first.notified[0]).toMatchObject({ userIds: ["u1"], title: `Preventivo aperto · ${s.job.code}`, url: `/progetti/${s.job.id}` });
    expect(first.notified[0].body.replace(/\s/g, " ")).toBe("v1 · 305,00 € IVA inclusa · iPhone · Safari");
    // the first open is push only: no email
    expect(first.notified[0].channels).toEqual({ email: false });

    const later = at("2026-12-08T12:00:00Z");
    expect(recordQuoteOpen(s.db, token, { ip: "198.51.100.2", userAgent: DESKTOP }, { kind: "open", source: "progetto" }, later.deps)).toBe("recorded");
    expect(later.notified).toHaveLength(0);
    const l = links(s.db)[0];
    expect(l.openCount).toBe(2);
    expect(l.firstOpenedAt!.toISOString()).toBe("2026-12-08T10:00:00.000Z");
    expect(l.lastOpenedAt!.toISOString()).toBe("2026-12-08T12:00:00.000Z");
    expect(views(s.db).map((v) => [v.kind, v.source, v.bot, v.ip])).toEqual([
      ["open", "preventivo", false, "203.0.113.7"],
      ["open", "progetto", false, "198.51.100.2"],
    ]);
  });

  it("dedups the same ip + device within 30 minutes: only lastOpenedAt moves", async () => {
    const s = setup();
    const { token } = await sent(s);
    recordQuoteOpen(s.db, token, CUSTOMER, { kind: "open", source: "preventivo" }, at("2026-12-08T10:00:00Z").deps);
    const soon = new Date(Date.parse("2026-12-08T10:00:00Z") + QUOTE_OPEN_DEDUP_MS - 1000);
    expect(recordQuoteOpen(s.db, token, CUSTOMER, { kind: "open", source: "preventivo" }, testDeps({ now: () => soon }).deps)).toBe("deduped");
    expect(links(s.db)[0]).toMatchObject({ openCount: 1 });
    expect(links(s.db)[0].lastOpenedAt!.getTime()).toBe(soon.getTime());
    expect(views(s.db)).toHaveLength(1);
    const after = new Date(Date.parse("2026-12-08T10:00:00Z") + QUOTE_OPEN_DEDUP_MS + 1000);
    expect(recordQuoteOpen(s.db, token, CUSTOMER, { kind: "open", source: "preventivo" }, testDeps({ now: () => after }).deps)).toBe("recorded");
    expect(links(s.db)[0].openCount).toBe(2);
  });

  it("a PDF download counts as the first open, increments only the PDF counter and does not notify twice", async () => {
    const s = setup();
    assign(s);
    const { token } = await sent(s);
    const a = at("2026-12-08T10:00:00Z");
    expect(recordQuoteOpen(s.db, token, CUSTOMER, { kind: "pdf", source: "preventivo" }, a.deps)).toBe("recorded");
    expect(a.notified).toHaveLength(1);
    expect(links(s.db)[0]).toMatchObject({ openCount: 0, pdfDownloadCount: 1 });
    expect(links(s.db)[0].firstOpenedAt).not.toBeNull();
    // same visitor then opens the page: another kind, not a duplicate, and not a first open
    const b = at("2026-12-08T10:05:00Z");
    recordQuoteOpen(s.db, token, CUSTOMER, { kind: "open", source: "preventivo" }, b.deps);
    expect(b.notified).toHaveLength(0);
    expect(links(s.db)[0]).toMatchObject({ openCount: 1, pdfDownloadCount: 1 });
  });

  it("notifies once per version", async () => {
    const s = setup();
    assign(s);
    const v1 = await sent(s);
    const v2 = await sent(s, { description: "v2" });
    const t1 = testDeps();
    recordQuoteOpen(s.db, v1.token, CUSTOMER, { kind: "open", source: "preventivo" }, t1.deps);
    const t2 = testDeps();
    recordQuoteOpen(s.db, v2.token, CUSTOMER, { kind: "open", source: "preventivo" }, t2.deps);
    expect(t1.notified).toHaveLength(1);
    expect(t2.notified).toHaveLength(1);
    expect(t2.notified[0].body).toMatch(/^v2 /);
  });
});

describe("recordQuoteFetch", () => {
  it("logs the raw visit and never touches the counters or notifies", async () => {
    const s = setup();
    assign(s);
    const { token } = await sent(s);
    const { deps, notified } = testDeps();
    const id = quoteLinkByToken(s.db, token)!.id;
    recordQuoteFetch(s.db, id, { ip: "1.1.1.1", userAgent: BOT }, deps);
    recordQuoteFetch(s.db, id, CUSTOMER, deps);
    recordQuoteFetch(s.db, id, { ...CUSTOMER, staff: true }, deps);
    expect(views(s.db).map((v) => [v.kind, v.bot])).toEqual([["fetch", true], ["fetch", false]]);
    expect(links(s.db)[0]).toMatchObject({ openCount: 0, pdfDownloadCount: 0, firstOpenedAt: null, lastOpenedAt: null });
    expect(notified).toHaveLength(0);
  });
});

describe("respondToQuoteByLink", () => {
  const answer = (quoteToken: string) => ({ quoteToken, decision: "approve" as const, name: "Mario Rossi", ip: "203.0.113.7" });

  it("answers the version of the link and approves", async () => {
    const s = setup();
    const { token } = await sent(s);
    const { deps } = testDeps();
    const r = await respondToQuoteByLink(s.db, answer(token), deps);
    expect(r.result).toBe("ok");
    expect(r.job?.status).toBe("approvato");
    expect(r.job?.quoteResponse).toMatchObject({ decision: "approvato", version: 1, channel: "link" });
    expect((await respondToQuoteByLink(s.db, answer(token), deps)).result).toBe("already");
  });

  it("refuses a superseded version as stale and writes nothing", async () => {
    const s = setup();
    const a = await sent(s);
    const b = await sent(s, { description: "v2" });
    const { deps } = testDeps();
    const r = await respondToQuoteByLink(s.db, answer(a.token), deps);
    expect(r.result).toBe("stale");
    expect(s.db.select().from(job).where(eq(job.id, s.job.id)).get()).toMatchObject({ status: "proposta_inviata", quoteResponse: null });
    expect((await respondToQuoteByLink(s.db, answer(b.token), deps)).result).toBe("ok");
  });

  it("unknown or malformed tokens are not found", async () => {
    const s = setup();
    await sent(s);
    const { deps } = testDeps();
    expect((await respondToQuoteByLink(s.db, answer("q".repeat(26)), deps)).result).toBe("not_found");
    expect((await respondToQuoteByLink(s.db, answer("x"), deps)).result).toBe("not_found");
  });
});

describe("operator view", () => {
  it("lists the links with their visits and puts the first open in the timeline", async () => {
    const s = setup();
    const a = await sent(s);
    await sent(s, { description: "v2" });
    recordQuoteOpen(s.db, a.token, CUSTOMER, { kind: "open", source: "preventivo" }, at("2026-12-08T10:00:00Z").deps);
    recordQuoteFetch(s.db, quoteLinkByToken(s.db, a.token)!.id, { ip: "9.9.9.9", userAgent: BOT }, testDeps().deps);
    const list = listJobQuoteLinks(s.db, s.job.id, "https://crm.example.it");
    expect(list.map((l) => l.version)).toEqual([2, 1]);
    expect(list[1]).toMatchObject({ url: `https://crm.example.it/preventivo-${a.token}`, openCount: 1, firstDevice: "iPhone · Safari" });
    expect(list[1].views.map((v) => [v.kind, v.bot, v.device])).toEqual(expect.arrayContaining([["open", false, "iPhone · Safari"], ["fetch", true, "Browser"]]));
    const page = loadJobPage(s.db, s.job.id, "https://crm.example.it")!;
    expect(page.quote!.link!.version).toBe(2);
    expect(page.quote!.olderLinks.map((l) => [l.version, l.views.length])).toEqual([[1, 0]]);
    const opens = page.timeline.filter((t) => t.kind === "quote_open");
    expect(opens).toEqual([{ kind: "quote_open", id: `quote-open-${a.token}`, at: new Date("2026-12-08T10:00:00Z"), version: 1 }]);
  });
});

describe("retention and rate limit", () => {
  it("purges visits older than 365 days and keeps the counters", async () => {
    const s = setup();
    const { token } = await sent(s);
    const now = new Date("2027-12-08T10:00:00Z");
    recordQuoteOpen(s.db, token, CUSTOMER, { kind: "open", source: "preventivo" }, at("2026-12-01T10:00:00Z").deps);
    recordQuoteOpen(s.db, token, { ip: "2.2.2.2", userAgent: DESKTOP }, { kind: "open", source: "preventivo" }, at("2027-11-01T10:00:00Z").deps);
    expect(views(s.db)).toHaveLength(2);
    expect(purgeOldQuoteViews(s.db, now)).toBe(1);
    expect(views(s.db).map((v) => v.ip)).toEqual(["2.2.2.2"]);
    expect(links(s.db)[0].openCount).toBe(2);
    expect(purgeOldQuoteViews(s.db, now)).toBe(0);
  });

  it("allows 30 beacon requests a minute per token and ip", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 30; i++) expect(quoteOpenAllowed("tok", "1.1.1.1", t0 + i)).toBe(true);
    expect(quoteOpenAllowed("tok", "1.1.1.1", t0 + 31)).toBe(false);
    expect(quoteOpenAllowed("tok", "2.2.2.2", t0 + 31)).toBe(true);
    expect(quoteOpenAllowed("other", "1.1.1.1", t0 + 31)).toBe(true);
    expect(quoteOpenAllowed("tok", "1.1.1.1", t0 + 61_000)).toBe(true);
  });
});

describe("migration preventivo_link: backfill", () => {
  const FOLDER = path.join(process.cwd(), "drizzle");
  const tmp = mkdtempSync(path.join(os.tmpdir(), "mig-quote-link-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  function legacyFolder(): string {
    const dirs = readdirSync(FOLDER, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    const idx = dirs.findIndex((d) => d.endsWith("preventivo_link"));
    expect(idx).toBeGreaterThan(0);
    const out = path.join(tmp, "legacy");
    mkdirSync(out, { recursive: true });
    for (const d of dirs.slice(0, idx)) cpSync(path.join(FOLDER, d), path.join(out, d), { recursive: true });
    return out;
  }

  it("gives every quote already sent one link for its current version, and only those", () => {
    const db = openDb(":memory:");
    runMigrations(db, legacyFolder());
    const run = (sql: string, ...p: (string | number | null)[]) => void db.$client.prepare(sql).run(...p);
    const NOW = 1_780_000_000_000;
    run("INSERT INTO user (id, name, email, role, created_at, updated_at) VALUES ('u1', 'u1', 'u1@x.it', 'user', ?, ?)", NOW, NOW);
    run("INSERT INTO customer (id, kind, name, phone, createdAt) VALUES ('c1', 'privato', 'Mario', '333', ?)", NOW);
    const add = (id: string, code: string, version: number, amount: number | null, desc: string | null, sentAt: number | null) =>
      run(
        `INSERT INTO job (id, code, customerId, status, urgency, title, description, publicToken, quoteVersion, quoteAmountCents, quoteDescription, quoteSentAt, createdById, createdAt, updatedAt, statusChangedAt)
         VALUES (?, ?, 'c1', 'proposta_inviata', 'standard', ?, 'brief', ?, ?, ?, ?, ?, 'u1', ?, ?, ?)`,
        id, code, `Progetto ${id}`, `tok-${id}`, version, amount, desc, sentAt, NOW, NOW, NOW,
      );
    add("j1", "PRJ-2026-0001", 2, 25_000, "Descrizione v2", NOW + 5);
    add("j2", "PRJ-2026-0002", 1, 9_900, null, null); // no description, no date: falls back
    add("j3", "PRJ-2026-0003", 0, null, null, null); // never quoted
    add("j4", "PRJ-2026-0004", 1, null, null, NOW); // version without amount: skipped

    runMigrations(db);

    const rows = db.$client.prepare("SELECT * FROM quote_link ORDER BY jobId").all() as Record<string, unknown>[];
    expect(rows.map((r) => [r.jobId, r.version, r.amountCents, r.description, r.sentAt, r.pdfAttached, r.openCount, r.pdfDownloadCount, r.firstOpenedAt, r.sentById])).toEqual([
      ["j1", 2, 25_000, "Descrizione v2", NOW + 5, 0, 0, 0, null, null],
      ["j2", 1, 9_900, "", NOW, 0, 0, 0, null, null],
    ]);
    const tokens = rows.map((r) => String(r.token));
    expect(new Set(tokens).size).toBe(2);
    for (const t of tokens) expect(isQuoteToken(t)).toBe(true);
    expect(rows.map((r) => String(r.id)).every((id) => /^[0-9a-f]{32}$/.test(id))).toBe(true);

    // the page works for a backfilled link, and a revision continues from the old version
    expect(loadPublicQuote(db, tokens[0])).toMatchObject({ version: 2, superseded: false, canRespond: true, amountCents: 25_000 });
    expect(db.$client.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
