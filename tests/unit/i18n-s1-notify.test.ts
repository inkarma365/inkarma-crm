import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeFormat } from "@/i18n/format";
import { createTestDb } from "../helpers/db";
import { SENT, testDeps } from "../helpers/deps";
import { customer as customerTable, domainName, pushSubscription, user } from "@/db/schema";
import { toGooglePayload } from "@/domain/google-event";
import { projectInput } from "../helpers/project";
import { createCustomer } from "@/server/customers";
import type { Deps } from "@/server/deps";
import { calendarFeedResponse, createEvent, ensureIcalToken, getEvent, withCategoryLabelsHr } from "@/server/events";
import { addAssignee } from "@/server/job-edit";
import { createJob, intakeInput } from "@/server/jobs";
import { notify, type NotifyDeps } from "@/server/notify";
import type { PushMessage } from "@/server/push";
import { recordQuoteResponse, sendQuote } from "@/server/quote";
import { checkDomainNow, type SiteCheck } from "@/server/uptime";
import notifyErrors from "@/i18n/messages/notify-errors";
import { userError, userMessage } from "@/server/errors";
import { sendTestEmail, TEST_PREFIX } from "@/server/email/test-send";
import { emailKindsFor } from "@/server/email/catalog";
import { CONDITIONS_CHANGED } from "@/server/conditions";
import { SIGN_LINK_CLOSED } from "@/domain/documents";
import { SMTP_MISSING } from "@/server/mailer";
import { STALE_STATUS } from "@/server/status";
import { updateSettings } from "@/server/settings";

const KEY = Buffer.alloc(32, 7).toString("base64");
let dataDir = "";
beforeAll(() => {
  process.env.SECRETS_KEY = KEY;
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-s1-"));
  process.env.DATA_DIR = dataDir;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

/** Two colleagues (it / hr) with a push subscription each, a creator, and a project; `deps.notify` is the real one. */
function fixture() {
  const db = createTestDb();
  db.insert(user)
    .values([
      { id: "boss", name: "Boss", email: "boss@x.it", role: "admin" },
      { id: "it1", name: "Anna", email: "anna@x.it", role: "user", locale: "it" },
      { id: "hr1", name: "Ivana", email: "ivana@x.hr", role: "user", locale: "hr" },
    ])
    .run();
  for (const id of ["it1", "hr1"]) {
    db.insert(pushSubscription)
      .values({ id, userId: id, endpoint: `https://push.example/${id}`, p256dh: "p", auth: "a", createdAt: new Date() })
      .run();
  }
  const pushes: { to: string; message: PushMessage }[] = [];
  const mails: { to: string; subject: string; text: string }[] = [];
  const notifyDeps: NotifyDeps = {
    async sendPush(sub, message) {
      pushes.push({ to: sub.endpoint.split("/").pop()!, message });
      return "ok";
    },
    mailer: {
      async send(m) {
        mails.push({ to: m.to as string, subject: m.subject, text: m.text ?? "" });
        return { ...SENT, accepted: [m.to] };
      },
    },
    baseUrl: "https://crm.example.it",
  };
  const { deps } = testDeps({ notify: (p) => notify(db, p, notifyDeps) });
  const customer = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567", email: "mario@example.com" });
  const { job } = createJob(db, intakeInput.parse(projectInput(customer.id, { title: "Sito vetrina" })), "boss", testDeps().deps);
  const titleFor = (to: string) => pushes.filter((p) => p.to === to).map((p) => p.message.title);
  const bodyFor = (to: string) => pushes.filter((p) => p.to === to).map((p) => p.message.body);
  const settle = () => new Promise((r) => setTimeout(r, 20));
  return { db, deps, job, pushes, mails, titleFor, bodyFor, settle };
}

describe("S1: notifications arrive in the recipient's language", () => {
  it("assignment", async () => {
    const f = fixture();
    const c = createCustomer(f.db, { name: "Luca Verdi", phone: "333 7654321", email: "luca@example.com" });
    const { job } = createJob(
      f.db,
      intakeInput.parse(projectInput(c.id, { title: "Solo boss", assigneeIds: ["boss"] })),
      "boss",
      testDeps().deps,
    );
    addAssignee(f.db, job.id, "it1", "boss", f.deps);
    addAssignee(f.db, job.id, "hr1", "boss", f.deps);
    await f.settle();
    expect(f.titleFor("it1")).toEqual([`Assegnato progetto ${job.code}`]);
    expect(f.titleFor("hr1")).toEqual([`Projekt ${job.code} je dodijeljen`]);
    const hrMail = f.mails.find((m) => m.to === "ivana@x.hr")!;
    expect(hrMail.text).toContain("Otvori u CRM-u");
    expect(f.mails.find((m) => m.to === "anna@x.it")!.text).toContain("Apri nel CRM");
  });

  it("new appointment", async () => {
    const f = fixture();
    createEvent(
      f.db,
      { title: "Riunione", kind: "appuntamento", allDay: false, date: "2026-12-03", startTime: "10:00", endTime: "11:00", jobId: f.job.id, assigneeIds: ["it1", "hr1"] },
      "boss",
      f.deps,
    );
    await f.settle();
    expect(f.titleFor("it1")).toEqual(["Nuovo appuntamento · Riunione"]);
    expect(f.titleFor("hr1")).toEqual(["Novi termin · Riunione"]);
    expect(f.bodyFor("it1")[0]).toContain("10:00–11:00");
    expect(f.bodyFor("hr1")[0]).toContain(f.job.code);
  });

  it("quote answered by phone", async () => {
    const f = fixture();
    await sendQuote(f.db, { jobId: f.job.id, amountCents: 25_000, description: "Sito vetrina completo con modulo contatti", byUserId: "boss" }, f.deps);
    await recordQuoteResponse(f.db, { jobId: f.job.id, decision: "approve", channel: "telefono", byUserId: "boss" }, f.deps);
    await f.settle();
    const itTitles = f.titleFor("it1");
    const hrTitles = f.titleFor("hr1");
    expect(itTitles).toContain(`Preventivo approvato · ${f.job.code}`);
    expect(hrTitles).toContain(`Ponuda prihvaćena · ${f.job.code}`);
    expect(f.bodyFor("it1")).toContain(`Risposta ricevuta via telefono · ${makeFormat("it").euro(25_000)}`);
    expect(f.bodyFor("hr1")).toContain(`Odgovor primljen telefonom · ${makeFormat("hr").euro(25_000)}`);
  });

  it("site down", async () => {
    const f = fixture();
    const now = new Date("2026-12-01T10:00:00Z");
    f.db.insert(customerTable).values({ id: "c9", kind: "azienda", name: "Mario", companyName: "Esempio", createdAt: now }).run();
    f.db
      .insert(domainName)
      .values({ id: "d1", name: "example.it", customerId: "c9", createdById: "boss", createdAt: now, updatedAt: now, monitorEnabled: true })
      .run();
    // the default recipients are the admins: make both colleagues receive the alert
    updateSettings(f.db, { monitoring: { alertUserIds: ["it1", "hr1"] } });
    const down: SiteCheck = {
      status: "offline", httpStatus: null, responseMs: null, error: "Connessione rifiutata", finalUrl: "https://example.it/",
      sslExpiresAt: null, sslIssuer: null,
    };
    const deps: Deps = { ...f.deps, now: () => now };
    await checkDomainNow(f.db, "d1", deps, async () => down);
    await checkDomainNow(f.db, "d1", deps, async () => down);
    await f.settle();
    expect(f.titleFor("it1")).toEqual(["Sito non raggiungibile: example.it"]);
    expect(f.titleFor("hr1")).toEqual(["Web stranica nije dostupna: example.it"]);
    expect(f.bodyFor("it1")).toEqual(["Connessione rifiutata · cliente Esempio"]);
    expect(f.bodyFor("hr1")).toEqual(["Web stranica ne odgovara: Connessione rifiutata · klijent Esempio"]);
  });
});

describe("S1: ICS feed and Google events", () => {
  function withEvent() {
    const f = fixture();
    const ev = createEvent(
      f.db,
      { title: "Riunione", kind: "appuntamento", allDay: false, date: "2026-12-03", startTime: "10:00", endTime: "11:00", jobId: f.job.id, assigneeIds: ["it1", "hr1"] },
      "boss",
      f.deps,
    );
    return { ...f, ev };
  }

  it("the ICS feed follows the language of the feed's owner", () => {
    const f = withEvent();
    const deps = { now: () => new Date("2026-12-02T09:00:00Z"), baseUrl: "https://crm.example.it" };
    const feed = (id: string) => calendarFeedResponse(f.db, ensureIcalToken(f.db, id), deps).text();
    return Promise.all([feed("it1"), feed("hr1")]).then(([it, hr]) => {
      expect(it).toContain(`DESCRIPTION:Appuntamento · Progetto ${f.job.code}`);
      expect(hr).toContain(`DESCRIPTION:Termin · Projekt ${f.job.code}`);
      expect(hr).toContain("CATEGORIES:Termin");
      expect(hr).not.toContain("Progetto");
    });
  });

  it("the Google description is in the owner's language; Italian is the default", () => {
    const f = withEvent();
    const ev = getEvent(f.db, f.ev.id)!;
    const prefs = { timedReminderMin: null, allDayReminderMin: null };
    const hr = toGooglePayload(withCategoryLabelsHr(f.db, [ev])[0], prefs, "https://crm.example.it", "hr1", "hr");
    expect(hr.description).toContain(`Projekt: ${f.job.code} · Mario Rossi`);
    expect(hr.description).toContain("Kategorije: ");
    expect(hr.description).toContain("Otvori u CRM-u: https://crm.example.it/progetti/");
    expect(hr.description).toContain("S: Anna");
    const it = toGooglePayload(ev, prefs, "https://crm.example.it", "hr1");
    expect(it.description).toContain(`Progetto: ${f.job.code} · Mario Rossi`);
    expect(it.description).toContain("Con: Anna");
    expect(it.description).toContain("Apri nel CRM: ");
  });
});

describe("S1: errors, email catalog and test send", () => {
  it("a UserError renders in the requested language and stays Italian in message", () => {
    const e = userError(notifyErrors, "job.closed");
    expect(e.message).toBe("Il progetto è chiuso: riaprilo per modificarlo");
    expect(userMessage(e, "t", "hr")).toBe("Projekt je zatvoren: ponovno ga otvori za uređivanje");
  });

  it("the Italian catalog texts equal the constants defined elsewhere", () => {
    expect(notifyErrors.it.job.stale).toBe(STALE_STATUS);
    expect(notifyErrors.it.email.smtpMissing).toBe(SMTP_MISSING);
    expect(notifyErrors.it.signature.conditionsChanged).toBe(CONDITIONS_CHANGED);
    expect(notifyErrors.it.signature.linkClosed).toBe(SIGN_LINK_CLOSED);
  });

  it("email kinds have names in Croatian and the Italian list is unchanged", () => {
    const hr = emailKindsFor("hr");
    expect(hr.find((k) => k.key === "team")!.label).toBe("Obavijest timu");
    expect(hr.find((k) => k.key === "approvato")!.label).toBe("Odobreno");
    expect(emailKindsFor("it").find((k) => k.key === "team")!.label).toBe("Notifica al team");
  });

  it("the team email test send follows the operator's language", async () => {
    const db = createTestDb();
    const { deps, sent } = testDeps();
    await sendTestEmail(db, deps, { key: "team", user: { id: "x", email: "x@x.it" }, locale: "hr" });
    expect(sent[0].subject).toBe("[Test] Novi projekt WEB-2026-0001");
    expect(sent[0].text).toContain("Otvori u CRM-u");
    await sendTestEmail(db, deps, { key: "team", user: { id: "x", email: "x@x.it" } });
    expect(sent[1].subject).toBe(`${TEST_PREFIX}Nuovo progetto WEB-2026-0001`);
  });
});
