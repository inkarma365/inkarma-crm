import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { job, note, statusEvent, user } from "@/db/schema";
import { parseEuro } from "@/domain/money";
import { createCustomer, type CustomerInput } from "@/server/customers";
import { UserError } from "@/server/errors";
import { createJob, intakeInput } from "@/server/jobs";
import { projectInput } from "../helpers/project";
import { loadJobPage } from "@/server/job-page";
import { loadPublicJob } from "@/server/public-job";
import { manualStatusError, quoteAwaitingAnswer, recordQuoteResponse, respondToQuote, sendQuote } from "@/server/quote";
import { updateSettings } from "@/server/settings";
import { changeStatus } from "@/server/status";

const KEY = Buffer.alloc(32, 7).toString("base64");
let dataDir = "";
beforeAll(() => {
  process.env.SECRETS_KEY = KEY;
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-quote-"));
  process.env.DATA_DIR = dataDir;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

function setup(c: Partial<CustomerInput> = {}) {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  const customer = createCustomer(db, {
    name: "Mario Rossi",
    phone: "+39 347 123 4567",
    email: "mario@example.com",
    ...c,
  });
  const { deps } = testDeps();
  const { job: j } = createJob(
    db,
    intakeInput.parse(projectInput(customer.id)),
    "u1",
    deps,
  );
  return { db, customer, job: j };
}

const getJob = (db: ReturnType<typeof createTestDb>, id: string) => db.select().from(job).where(eq(job.id, id)).get()!;
const events = (db: ReturnType<typeof createTestDb>, id: string) =>
  db.select().from(statusEvent).where(eq(statusEvent.jobId, id)).all();

async function quoted(c: Partial<CustomerInput> = {}) {
  const s = setup(c);
  const { deps } = testDeps();
  await sendQuote(db(s), { jobId: s.job.id, amountCents: 25_000, description: "Sito vetrina completo con modulo contatti", byUserId: "u1" }, deps);
  return s;
}
const db = (s: { db: ReturnType<typeof createTestDb> }) => s.db;
const customerInput = (token: string, version: number, decision: "approve" | "reject" = "approve") => ({
  token,
  version,
  decision,
  name: "Mario Rossi",
  ip: "203.0.113.7",
});

describe("respondToQuote", () => {
  it("approve moves to approvato and notifies", async () => {
    const s = await quoted();
    const { deps, notified, sent } = testDeps();
    const r = await respondToQuote(s.db, customerInput(s.job.publicToken, 1), deps);
    expect(r.result).toBe("ok");
    const row = getJob(s.db, s.job.id);
    expect(row.status).toBe("approvato");
    expect(r.job?.status).toBe("approvato");
    expect(row.quoteResponse).toEqual({
      decision: "approvato",
      name: "Mario Rossi",
      ip: "203.0.113.7",
      at: new Date("2026-12-02T09:00:00Z").getTime(),
      channel: "link",
      version: 1,
    });
    const last = events(s.db, s.job.id).at(-1)!;
    expect(last).toMatchObject({ from: "proposta_inviata", to: "approvato", byUserId: null, byCustomer: true });
    expect(notified).toEqual([
      expect.objectContaining({ userIds: ["u1"], title: `Preventivo approvato · ${s.job.code}`, url: `/progetti/${s.job.id}` }),
    ]);
    // the "approvato" customer email is disabled by default: a customer change honours the template
    expect(last.emailStatus).toBe("disattivata");
    expect(sent).toHaveLength(0);
  });

  it("second approve returns already without new event or notify", async () => {
    const s = await quoted();
    const { deps, notified } = testDeps();
    expect((await respondToQuote(s.db, customerInput(s.job.publicToken, 1), deps)).result).toBe("ok");
    const before = events(s.db, s.job.id).length;
    const again = await respondToQuote(s.db, customerInput(s.job.publicToken, 1, "reject"), deps);
    expect(again.result).toBe("already");
    // the recorded outcome is returned unchanged
    expect(again.job?.quoteResponse?.decision).toBe("approvato");
    expect(events(s.db, s.job.id)).toHaveLength(before);
    expect(notified).toHaveLength(1);
    expect(getJob(s.db, s.job.id).status).toBe("approvato");
  });

  it("old version returns stale", async () => {
    const s = setup();
    const { deps, sent } = testDeps();
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 25_000, description: "Prima stima", byUserId: "u1" }, deps);
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 30_000, description: "Stima rivista", byUserId: "u1" }, deps);
    const { deps: d2, notified } = testDeps();
    const r = await respondToQuote(s.db, customerInput(s.job.publicToken, 1), d2);
    expect(r.result).toBe("stale");
    expect(r.job?.quoteVersion).toBe(2);
    expect(r.job?.quoteAmountCents).toBe(30_000);
    const row = getJob(s.db, s.job.id);
    expect(row.status).toBe("proposta_inviata");
    expect(row.quoteResponse).toBeNull();
    expect(notified).toHaveLength(0);
    // the revision is a real event and a second email
    expect(sent).toHaveLength(2);
    expect(events(s.db, s.job.id).at(-1)).toMatchObject({ from: "proposta_inviata", to: "proposta_inviata" });
  });

  it("reject moves to rifiutato", async () => {
    const s = await quoted();
    const { deps, notified } = testDeps();
    const r = await respondToQuote(s.db, customerInput(s.job.publicToken, 1, "reject"), deps);
    expect(r.result).toBe("ok");
    const row = getJob(s.db, s.job.id);
    expect(row.status).toBe("rifiutato");
    expect(row.quoteResponse).toMatchObject({ decision: "rifiutato", channel: "link", version: 1, name: "Mario Rossi" });
    expect(notified[0].title).toBe(`Preventivo rifiutato · ${s.job.code}`);
  });

  it("operator manual response records channel", async () => {
    const s = await quoted();
    const { deps, notified } = testDeps();
    await recordQuoteResponse(s.db, { jobId: s.job.id, decision: "approve", channel: "telefono", byUserId: "u1" }, deps);
    const row = getJob(s.db, s.job.id);
    expect(row.status).toBe("approvato");
    expect(row.quoteResponse).toMatchObject({ decision: "approvato", channel: "telefono", version: 1, byUserId: "u1" });
    expect(events(s.db, s.job.id).at(-1)).toMatchObject({ to: "approvato", byUserId: "u1", byCustomer: false });
    // the operator who recorded it is not notified about their own action
    expect(notified).toHaveLength(0);
    // a link response afterwards is "already"
    expect((await respondToQuote(s.db, customerInput(s.job.publicToken, 1, "reject"), deps)).result).toBe("already");
  });

  it("unknown token not_found", async () => {
    const s = await quoted();
    const { deps } = testDeps();
    const r = await respondToQuote(s.db, customerInput("x".repeat(43), 1), deps);
    expect(r).toEqual({ result: "not_found", job: null });
  });

  it("name shorter than 2 characters is rejected", async () => {
    const s = await quoted();
    const { deps } = testDeps();
    await expect(respondToQuote(s.db, { ...customerInput(s.job.publicToken, 1), name: " M " }, deps)).rejects.toBeInstanceOf(ZodError);
    expect(getJob(s.db, s.job.id).status).toBe("proposta_inviata");
  });

  it("status moved on without a response → closed, nothing written", async () => {
    const s = await quoted();
    const { deps, notified } = testDeps();
    await changeStatus(s.db, { jobId: s.job.id, to: "annullato", byUserId: "u1", sendEmail: false }, deps);
    const r = await respondToQuote(s.db, customerInput(s.job.publicToken, 1), deps);
    expect(r.result).toBe("closed");
    expect(getJob(s.db, s.job.id)).toMatchObject({ status: "annullato", quoteResponse: null });
    expect(notified).toHaveLength(0);
  });

  it("customer change sends the approvato email when the template is enabled", async () => {
    const s = await quoted();
    updateSettings(s.db, { templates: { approvato: { emailEnabled: true } } });
    const { deps, sent } = testDeps();
    await respondToQuote(s.db, customerInput(s.job.publicToken, 1), deps);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe(`Proposta approvata — Sito vetrina (${s.job.code})`);
    expect(sent[0].text).toMatch(/305,00\s€ IVA inclusa/); // private customer: gross, 250,00 + 22%
  });

  it("a business customer reads the net with '+ IVA'", async () => {
    const s = await quoted({ kind: "azienda", companyName: "Rossi Srl" });
    updateSettings(s.db, { templates: { approvato: { emailEnabled: true } } });
    const { deps, sent } = testDeps();
    await respondToQuote(s.db, customerInput(s.job.publicToken, 1), deps);
    expect(sent[0].text).toMatch(/250,00\s€ \+ IVA/);
  });

  it("an answer after the printed validity is accepted and flagged afterExpiry", async () => {
    const s = await quoted(); // sent 2026-12-02, valid 30 days: until the end of 01/01/2027 (Rome)
    const late = testDeps({ now: () => new Date("2027-01-01T23:30:00Z") }); // 00:30 on 02/01 in Rome
    const r = await respondToQuote(s.db, customerInput(s.job.publicToken, 1), late.deps);
    expect(r.result).toBe("ok");
    expect(getJob(s.db, s.job.id).quoteResponse).toMatchObject({ decision: "approvato", afterExpiry: true });
    expect(late.notified[0].title).toBe(`Preventivo approvato dopo la scadenza · ${s.job.code}`);
  });

  it("an answer on the last valid day has no afterExpiry flag", async () => {
    const s = await quoted();
    const { deps, notified } = testDeps({ now: () => new Date("2027-01-01T22:30:00Z") }); // 23:30 on 01/01 in Rome
    await respondToQuote(s.db, customerInput(s.job.publicToken, 1), deps);
    expect(getJob(s.db, s.job.id).quoteResponse?.afterExpiry).toBeUndefined();
    expect(notified[0].title).toBe(`Preventivo approvato · ${s.job.code}`);
  });

  it("validityDays 0 never flags a late answer", async () => {
    const s = await quoted();
    updateSettings(s.db, { quote: { validityDays: 0 } });
    const late = testDeps({ now: () => new Date("2028-01-01T09:00:00Z") });
    await respondToQuote(s.db, customerInput(s.job.publicToken, 1), late.deps);
    expect(getJob(s.db, s.job.id).quoteResponse?.afterExpiry).toBeUndefined();
  });
});

describe("sendQuote", () => {
  it("emails the quote template with importo, link and description; bumps the version", async () => {
    const s = setup();
    const { deps, sent } = testDeps();
    const r = await sendQuote(
      s.db,
      { jobId: s.job.id, amountCents: 123_450, description: "Sito vetrina con cinque pagine", byUserId: "u1" },
      deps,
    );
    expect(r.version).toBe(1);
    expect(r.emailStatus).toBe("inviata");
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe(`Proposta per «Sito vetrina» — ${s.job.code}`);
    // private customer by default: the gross (1.234,50 + 22% = 1.506,09), thousands always grouped
    expect(sent[0].text).toMatch(/1\.506,09\s€ IVA inclusa/);
    expect(sent[0].text).toContain(`http://localhost:3000/preventivo-${r.token}`); // the quote link, not the project page
    expect(sent[0].text).toContain("Sito vetrina con cinque pagine");
    const row = getJob(s.db, s.job.id);
    expect(row).toMatchObject({
      status: "proposta_inviata",
      quoteAmountCents: 123_450,
      quoteDescription: "Sito vetrina con cinque pagine",
      quoteVersion: 1,
      quoteResponse: null,
    });
    expect(row.quoteSentAt?.toISOString()).toBe("2026-12-02T09:00:00.000Z");
    expect(r.whatsappUrl).toContain("wa.me");
  });

  it("a new quote after a response clears it and asks again", async () => {
    const s = await quoted();
    const { deps } = testDeps();
    await respondToQuote(s.db, customerInput(s.job.publicToken, 1, "reject"), deps);
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 9_900, description: "Solo diagnosi avanzata", byUserId: "u1" }, deps);
    expect(getJob(s.db, s.job.id)).toMatchObject({ status: "proposta_inviata", quoteVersion: 2, quoteResponse: null });
    expect((await respondToQuote(s.db, customerInput(s.job.publicToken, 2), deps)).result).toBe("ok");
  });

  it("validates amount and description", async () => {
    const s = setup();
    const { deps, sent } = testDeps();
    const base = { jobId: s.job.id, description: "x", byUserId: "u1" };
    await expect(sendQuote(s.db, { ...base, amountCents: 0 }, deps)).rejects.toThrow("L'importo deve essere maggiore di zero");
    await expect(sendQuote(s.db, { ...base, amountCents: 12.5 }, deps)).rejects.toThrow(UserError);
    await expect(sendQuote(s.db, { ...base, amountCents: 100, description: "   " }, deps)).rejects.toThrow(
      "Scrivi la descrizione del preventivo",
    );
    expect(sent).toHaveLength(0);
    expect(getJob(s.db, s.job.id)).toMatchObject({ status: "brief", quoteVersion: 0 });
  });

  it("refuses closed jobs and stale expectedFrom", async () => {
    const s = setup();
    const { deps } = testDeps();
    await expect(
      sendQuote(s.db, { jobId: s.job.id, amountCents: 100, description: "x", byUserId: "u1", expectedFrom: "analisi" }, deps),
    ).rejects.toThrow("ricarica la pagina");
    expect(getJob(s.db, s.job.id).quoteVersion).toBe(0);
    await changeStatus(s.db, { jobId: s.job.id, to: "annullato", byUserId: "u1", sendEmail: false }, deps);
    await expect(sendQuote(s.db, { jobId: s.job.id, amountCents: 100, description: "x", byUserId: "u1" }, deps)).rejects.toThrow(
      "Il progetto è chiuso",
    );
  });

  it("recording a response needs a pending quote", async () => {
    const s = setup();
    const { deps } = testDeps();
    await expect(
      recordQuoteResponse(s.db, { jobId: s.job.id, decision: "approve", channel: "email", byUserId: "u1" }, deps),
    ).rejects.toThrow("Nessun preventivo in attesa di risposta");
  });

  it("generic status changes cannot move to preventivo_inviato", () => {
    expect(manualStatusError("proposta_inviata")).toMatch(/Invia preventivo/);
    expect(manualStatusError("analisi")).toBeNull();
  });
});

describe("page data", () => {
  it("job page carries the quote and the revision label", async () => {
    const s = setup();
    const { deps } = testDeps();
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 100, description: "a", byUserId: "u1" }, deps);
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 200, description: "b", byUserId: "u1" }, deps);
    const data = loadJobPage(s.db, s.job.id, deps.baseUrl)!;
    expect(data.quote).toMatchObject({ amountCents: 200, description: "b", version: 2, response: null, pending: true });
    const quoteEvents = data.timeline.filter((t) => t.kind === "status" && t.to === "proposta_inviata");
    expect(quoteEvents.map((t) => (t.kind === "status" ? t.quoteVersion : 0))).toEqual([2, 1]);
  });

  it("public data has no notes, contacts, brief or internal users", async () => {
    const s = await quoted();
    s.db.insert(note).values({ id: "n1", jobId: s.job.id, authorId: "u1", body: "nota interna riservata", createdAt: new Date() }).run();
    const pub = loadPublicJob(s.db, s.job.publicToken)!;
    expect(pub.code).toBe(s.job.code);
    expect(pub).toMatchObject({ title: "Sito vetrina", servicesLabel: "Sito vetrina", categoriesLabel: "Siti web", categories: [{ label: "Siti web", color: "blu" }], status: "proposta_inviata", phaseIndex: 2 });
    expect(pub.quote).toMatchObject({ amountCents: 25_000, version: 1, canRespond: true });
    expect(pub.timeline.map((t) => t.status)).toEqual(["brief", "proposta_inviata"]);
    const json = JSON.stringify(pub);
    for (const secret of ["nota interna", "mario@example.com", "123 4567", "Anna", "u1", "Sito di cinque pagine", s.job.id]) {
      expect(json).not.toContain(secret);
    }
    expect(loadPublicJob(s.db, "nope")).toBeNull();
  });
});

describe("parseEuro", () => {
  it.each([
    ["250", 25_000],
    ["250,5", 25_050],
    ["250,50", 25_050],
    ["1.250,00", 125_000],
    ["1250.50", 125_050],
    ["€ 99,90", 9_990],
    [" 12 ", 1_200],
    ["0,01", 1],
  ])("%s → %i cents", (s, cents) => expect(parseEuro(s)).toBe(cents));

  it.each(["", "abc", "12,345", "1,2,3", "-5", "1.25.0", "12.345.67"])("%s → null", (s) => expect(parseEuro(s)).toBeNull());
});

// clientIp: tests/unit/security.test.ts (the spoofed leftmost x-forwarded-for entry is ignored)

describe("fix round 1", () => {
  const notes = (d: ReturnType<typeof createTestDb>, id: string) => d.select().from(note).where(eq(note.jobId, id)).all();

  it("revising an answered quote archives the answer (decision, name, channel, ip, at, version) before clearing it", async () => {
    const s = await quoted();
    const { deps } = testDeps();
    await respondToQuote(s.db, customerInput(s.job.publicToken, 1), deps);
    await changeStatus(s.db, { jobId: s.job.id, to: "in_sviluppo", byUserId: "u1", sendEmail: false }, deps);
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 45_000, description: "Pagine aggiuntive", byUserId: "u1" }, deps);

    const row = getJob(s.db, s.job.id);
    expect(row).toMatchObject({ status: "proposta_inviata", quoteVersion: 2, quoteResponse: null });
    const archived = notes(s.db, s.job.id);
    expect(archived).toHaveLength(1);
    expect(archived[0].authorId).toBe("u1");
    expect(archived[0].body).toMatch(/^Risposta al preventivo v1 \(250,00\s€\) archiviata per l'invio della versione 2: approvato da Mario Rossi, via link, IP 203\.0\.113\.7, il 02\/12\/2026 alle 10:00\.$/);
    // it renders in the job timeline and never on the public page
    const page = loadJobPage(s.db, s.job.id, deps.baseUrl)!;
    expect(page.timeline.some((t) => t.kind === "note" && t.body.includes("archiviata"))).toBe(true);
    expect(JSON.stringify(loadPublicJob(s.db, s.job.publicToken))).not.toContain("archiviata");
  });

  it("an operator-recorded answer is archived with channel and operator", async () => {
    const s = await quoted();
    const { deps } = testDeps();
    await recordQuoteResponse(s.db, { jobId: s.job.id, decision: "reject", channel: "telefono", byUserId: "u1" }, deps);
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 9_900, description: "Solo diagnosi", byUserId: "u1" }, deps);
    expect(notes(s.db, s.job.id)[0].body).toContain("v1 (250,00");
    expect(notes(s.db, s.job.id)[0].body).toContain("rifiutato, via telefono, registrata da Anna, il 02/12/2026 alle 10:00.");
  });

  it("no answer → nothing to archive", async () => {
    const s = await quoted();
    const { deps } = testDeps();
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 1, description: "x", byUserId: "u1" }, deps);
    expect(notes(s.db, s.job.id)).toHaveLength(0);
  });

  it("quoteResponse is cleared only when the archive is written (same transaction)", async () => {
    const s = await quoted();
    const { deps, sent } = testDeps();
    await respondToQuote(s.db, customerInput(s.job.publicToken, 1), deps);
    const before = getJob(s.db, s.job.id);
    // the archive insert fails → the whole revision rolls back, the answer stays
    s.db.$client.exec("CREATE TRIGGER no_notes BEFORE INSERT ON note BEGIN SELECT RAISE(ABORT, 'archivio non disponibile'); END;");
    await expect(
      sendQuote(s.db, { jobId: s.job.id, amountCents: 1, description: "x", byUserId: "u1" }, deps),
    ).rejects.toThrow(/insert into "note"/); // drizzle wraps the trigger's RAISE
    const after = getJob(s.db, s.job.id);
    expect(after.quoteResponse).toEqual(before.quoteResponse);
    expect(after).toMatchObject({ status: "approvato", quoteVersion: 1, quoteAmountCents: 25_000 });
    expect(events(s.db, s.job.id).at(-1)?.to).toBe("approvato");
    expect(sent).toHaveLength(0);
    // a stale page also writes neither
    s.db.$client.exec("DROP TRIGGER no_notes;");
    await expect(
      sendQuote(s.db, { jobId: s.job.id, amountCents: 1, description: "x", byUserId: "u1", expectedFrom: "proposta_inviata" }, deps),
    ).rejects.toThrow("ricarica la pagina");
    expect(getJob(s.db, s.job.id).quoteResponse).toEqual(before.quoteResponse);
    expect(notes(s.db, s.job.id)).toHaveLength(0);
  });

  it("approvato/rifiutato from preventivo_inviato only through the answer services", () => {
    expect(manualStatusError("approvato", "proposta_inviata")).toMatch(/Registra risposta/);
    expect(manualStatusError("rifiutato", "proposta_inviata")).toMatch(/Registra risposta/);
    expect(manualStatusError("annullato", "proposta_inviata")).toBeNull();
    expect(manualStatusError("approvato", "analisi")).toBeNull();
    expect(manualStatusError("proposta_inviata", "analisi")).toMatch(/Invia preventivo/);
  });

  it.each(["​​", "--", "M.", "​M‍", "12", "  "])("name %j is rejected", async (bad) => {
    const s = await quoted();
    const { deps } = testDeps();
    await expect(respondToQuote(s.db, { ...customerInput(s.job.publicToken, 1), name: bad }, deps)).rejects.toThrow(
      "Inserisci nome e cognome (almeno 2 lettere)",
    );
    expect(getJob(s.db, s.job.id).quoteResponse).toBeNull();
  });

  it("the stored name is cleaned of invisible characters; non-strings are rejected", async () => {
    const s = await quoted();
    const { deps } = testDeps();
    await respondToQuote(s.db, { ...customerInput(s.job.publicToken, 1), name: " Zoë​  N‮go " }, deps);
    expect(getJob(s.db, s.job.id).quoteResponse?.name).toBe("Zoë Ngo");
    const t = await quoted();
    await expect(
      respondToQuote(t.db, { ...customerInput(t.job.publicToken, 1), name: 42 as unknown as string }, deps),
    ).rejects.toThrow("Inserisci nome e cognome");
  });

  it("stale answer knows whether the newer version still awaits an answer", async () => {
    const s = setup();
    const { deps } = testDeps();
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 100, description: "a", byUserId: "u1" }, deps);
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 200, description: "b", byUserId: "u1" }, deps);
    let r = await respondToQuote(s.db, customerInput(s.job.publicToken, 1), deps);
    expect(r.result).toBe("stale");
    expect(quoteAwaitingAnswer(r.job!)).toBe(true);
    await respondToQuote(s.db, customerInput(s.job.publicToken, 2, "reject"), deps);
    r = await respondToQuote(s.db, customerInput(s.job.publicToken, 1), deps);
    expect(r.result).toBe("stale");
    expect(quoteAwaitingAnswer(r.job!)).toBe(false);
  });
});
