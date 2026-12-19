import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { customer, domainName, renewalReminder, service } from "@/db/schema";
import { DEFAULT_SETTINGS } from "@/domain/defaults";
import { addDaysKey } from "@/domain/rome-time";
import type { Mailer } from "@/server/deps";
import { outboxMailer } from "@/server/mailer";
import {
  currentStage,
  nextPlannedReminder,
  planReminders,
  reminderTemplateVars,
  resendReminder,
  runRenewalReminders,
  type ReminderRow,
} from "@/server/renewal-reminders";
import type { RenewalItem } from "@/server/renewals";
import { getSettings, saveRenewalsForm, updateSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";
import { SENT, testDeps } from "../helpers/deps";

const today = "2026-12-02";
const dueDate = "2027-01-01";
const settings = { ...DEFAULT_SETTINGS.renewals, leadDays: [30, 7], overdueEnabled: true, overdueFrom: "2026-01-01" };

function item(overrides: Partial<RenewalItem> = {}): RenewalItem {
  return {
    id: "srv",
    customerId: "customer",
    customerLabel: "Rossi S.r.l.",
    customerEmail: "cliente@example.com",
    kind: "servizio",
    label: "Hosting",
    dueDate,
    amountCents: 12_000,
    period: "annuale",
    serviceKind: "hosting",
    reminderEnabled: true,
    agentEdited: false,
    contactChanged: false,
    autoRenew: true,
    reminderDays: null,
    paymentMethod: null,
    parentServiceId: null,
    parentDescription: null,
    ...overrides,
  };
}

function row(overrides: Partial<ReminderRow> = {}): ReminderRow {
  return {
    id: "reminder",
    customerId: "customer",
    dueDate,
    leadDays: 30,
    items: [{ kind: "servizio", id: "srv", label: "Hosting", amountCents: 12_000 }],
    itemsKey: "servizio:srv",
    status: "inviata",
    attempts: 1,
    createdAt: new Date("2026-12-02T08:00:00Z"),
    sentAt: new Date("2026-12-02T08:00:00Z"),
    to: "cliente@example.com",
    error: null,
    ...overrides,
  };
}

describe("planReminders", () => {
  it.each([[31, null], [30, 30], [8, 30], [7, 7], [5, 7], [0, 7], [-1, null]])(
    "selects the smallest eligible stage at %i days",
    (days, expected) => {
      const items = [item({ dueDate: addDaysKey(today, days) })];
      const groups = planReminders(items, [], settings, today);
      expect(groups.map((group) => group.leadDays)).toEqual(expected === null ? [] : [expected]);
    },
  );

  it("uses separate effective stages for short periods and groups matching items", () => {
    const short = [
      item({ id: "month", period: "mensile" }),
      item({ id: "two-months", period: "bimestrale" }),
    ];
    const annual = [item(), item({ id: "dom", kind: "dominio", period: "mensile" })];
    const groups = planReminders([...short, ...annual], [], { ...settings, leadDays: [30] }, "2026-12-25");
    expect(groups.map(({ leadDays, items }) => [leadDays, items.map(({ id }) => id)])).toEqual([
      [7, ["month", "two-months"]],
      [30, ["srv", "dom"]],
    ]);
  });

  it("only plans additions for an already-sent group", () => {
    const added = item({ id: "new" });
    expect(planReminders([item(), added], [row()], settings, today)[0].items).toEqual([added]);
    expect(planReminders([item()], [row()], settings, "2026-12-25")[0].leadDays).toBe(7);
  });

  it.each([
    ["inviata", 1],
    ["in_invio", 1],
    ["non_inviata_no_email", 0],
    ["errore", 3],
  ] as const)("skips items with status %s and %i attempts", (status, attempts) => {
    expect(planReminders([item()], [row({ status, attempts })], settings, today)).toEqual([]);
  });

  it("leaves retryable failures eligible for planning", () => {
    expect(planReminders([item()], [row({ status: "errore", attempts: 2 })], settings, today)).toHaveLength(1);
  });

  it("skips disabled items and stops when email is disabled", () => {
    expect(planReminders([item({ reminderEnabled: false })], [], settings, today)).toEqual([]);
    expect(planReminders([item()], [], { ...settings, enabled: false }, today)).toEqual([]);
  });

  it("forecasts the next stage from Rome calendar days", () => {
    const monthly = item({ id: "monthly", period: "mensile" });
    expect(nextPlannedReminder([item(), monthly], [row()], settings, new Date("2026-12-02T06:00:00Z")))
      .toEqual({ date: "2026-12-25", items: [item(), monthly] });
  });

  it("forecasts a retry on the next Rome day when the wait crosses midnight", () => {
    const failed = row({ status: "errore", sentAt: new Date("2026-12-02T22:30:00Z") });
    expect(nextPlannedReminder([item()], [failed], settings, new Date("2026-12-02T22:40:00Z")))
      .toEqual({ date: "2026-12-03", items: [item()] });
  });

  it("shows unknown totals and preserves a known zero", () => {
    const context = { customerLabel: "Rossi S.r.l.", company: "inKarma", todayKey: today, dueDate };
    const domain = { label: "Dominio esempio.it", amountCents: null };
    expect(reminderTemplateVars([domain], context)).toMatchObject({
      cliente: "Rossi S.r.l.", azienda: "inKarma", scadenza: "01/01/2027", giorni: "30",
      elenco: "• Dominio esempio.it", totale: "da definire",
    });
    expect(reminderTemplateVars([domain, item({ amountCents: 0 })], context).totale).toMatch(/^0,00\s€$/);
  });
});

const initialTime = new Date("2026-12-02T08:00:00Z");

function fixture(email: string | null = "cliente@example.com") {
  const db = createTestDb();
  db.insert(customer).values({
    id: "customer", kind: "azienda", name: "Mario Rossi", companyName: "Rossi S.r.l.", email, createdAt: initialTime,
  }).run();

  function addService(id: string, values: Partial<typeof service.$inferInsert> = {}) {
    db.insert(service).values({
      id, customerId: "customer", kind: "hosting", description: `Hosting ${id}`, priceCents: 12_000,
      costCents: 4_000, period: "annuale", nextRenewalAt: dueDate, createdById: "operator",
      createdAt: initialTime, updatedAt: initialTime, ...values,
    }).run();
  }

  updateSettings(db, {
    company: { name: "inKarma", email: "ufficio@example.com" },
    renewals: { subject: "{{azienda}} {{cliente}} {{scadenza}}", body: "{{giorni}}\n{{elenco}}\nTotale {{totale}}" },
  });

  let now = initialTime;
  const { deps, sent } = testDeps({ now: () => now });
  const advance = (ms: number) => { now = new Date(now.getTime() + ms); };
  const reminders = () => db.select().from(renewalReminder).all();
  return { db, addService, deps, sent, advance, reminders };
}

afterEach(() => vi.restoreAllMocks());

describe("runRenewalReminders", () => {
  it("skips a managed domain without customer, even with the reminder flag set in the database", async () => {
    const { db, addService, deps, sent, reminders } = fixture();
    addService("srv");
    // reminderEnabled true is impossible through the service layer; written raw to prove the renewal list alone excludes it
    db.insert(domainName).values({
      id: "orfano", name: "orfano.it", customerId: null, managedByUs: true, reminderEnabled: true, expiresAtManual: dueDate,
      renewalPriceCents: 2_500, createdById: "operator", createdAt: initialTime, updatedAt: initialTime,
    }).run();
    expect(await runRenewalReminders(db, deps)).toEqual({ sent: 1, failed: 0, noEmail: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).not.toContain("orfano.it");
    expect(reminders()).toMatchObject([{ customerId: "customer", itemsKey: "servizio:srv" }]);
  });

  it("sends at sendHour in Rome, groups the managed domain and service, and avoids concurrent duplicates", async () => {
    const { db, addService, deps, sent, advance, reminders } = fixture();
    addService("srv");
    addService("muted", { reminderEnabled: false });
    addService("expired", { nextRenewalAt: "2026-12-01" });
    for (const managedByUs of [true, false]) {
      const id = managedByUs ? "nostro" : "esterno";
      db.insert(domainName).values({
        id, name: `${id}.it`, customerId: "customer", managedByUs, expiresAtManual: dueDate, renewalPriceCents: 2_500,
        createdById: "operator", createdAt: initialTime, updatedAt: initialTime,
      }).run();
    }

    advance(-1);
    expect(await runRenewalReminders(db, deps)).toEqual({ sent: 0, failed: 0, noEmail: 0 });
    advance(1);
    const results = await Promise.all([runRenewalReminders(db, deps), runRenewalReminders(db, deps)]);
    expect(results.reduce((sum, { sent }) => sum + sent, 0)).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "cliente@example.com",
      bcc: "ufficio@example.com",
      subject: "inKarma Rossi S.r.l. 01/01/2027",
      text: expect.stringContaining("30\n• Dominio nostro.it: 25,00\u00a0€\n• Hosting srv: 120,00\u00a0€\nTotale 145,00\u00a0€"),
      html: expect.stringContaining("Hosting srv: 120,00"),
    });
    expect(reminders()).toMatchObject([{ status: "inviata", attempts: 1, itemsKey: "dominio:nostro,servizio:srv" }]);
  });

  it("sends only an item added while another worker is sending the original group", async () => {
    const { db, addService, deps, reminders } = fixture();
    addService("srv");
    const messages: Parameters<Mailer["send"]>[0][] = [];
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => { finish = resolve; });
    const slow = runRenewalReminders(db, {
      ...deps, mailer: { async send(msg) { messages.push(msg); await wait; return SENT; } },
    });
    addService("new");
    const second = await runRenewalReminders(db, {
      ...deps, mailer: { async send(msg) { messages.push(msg); return SENT; } },
    });
    finish();
    await slow;
    expect(second.sent).toBe(1);
    expect(messages.map((msg) => msg.text)).toEqual([
      expect.stringContaining("Hosting srv"),
      expect.stringContaining("Hosting new"),
    ]);
    expect(messages[1].text).not.toContain("Hosting srv");
    expect(reminders()).toHaveLength(2);
  });

  it("waits one hour after each failure and makes at most three automatic attempts", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, addService, deps, advance, reminders } = fixture();
    addService("srv");
    const send = vi.fn(async () => { throw new Error("SMTP indisponibile"); });
    deps.mailer = { send };

    expect((await runRenewalReminders(db, deps)).failed).toBe(1);
    for (const attempts of [2, 3]) {
      advance(3_599_999);
      expect((await runRenewalReminders(db, deps)).failed).toBe(0);
      advance(1);
      const results = await Promise.all([runRenewalReminders(db, deps), runRenewalReminders(db, deps)]);
      expect(results.reduce((sum, result) => sum + result.failed, 0)).toBe(1);
      expect(reminders()).toMatchObject([{ status: "errore", attempts }]);
    }
    advance(3_600_000);
    expect((await runRenewalReminders(db, deps)).failed).toBe(0);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("does not retry an earlier stage once its items reached the next one (one email, not two)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, addService, deps, sent, advance, reminders } = fixture();
    updateSettings(db, { renewals: { leadDays: [30, 7] } });
    addService("srv");
    const mailer = deps.mailer;
    deps.mailer = { send: vi.fn(async () => { throw new Error("SMTP indisponibile"); }) };
    expect((await runRenewalReminders(db, deps)).failed).toBe(1);
    deps.mailer = mailer;
    advance(23 * 24 * 3_600_000); // 7 days left: the 30-day retry is still pending
    expect(await runRenewalReminders(db, deps)).toEqual({ sent: 1, failed: 0, noEmail: 0 });
    expect(sent).toHaveLength(1);
    const rows = reminders().sort((a, b) => b.leadDays - a.leadDays);
    expect(rows).toMatchObject([
      { leadDays: 30, status: "errore", attempts: 3, error: expect.stringContaining("successiva") },
      { leadDays: 7, status: "inviata" },
    ]);
  });

  it("marks a stale claim terminal without sending again", async () => {
    const { db, addService, deps, sent, reminders } = fixture();
    addService("srv");
    db.insert(renewalReminder).values(row({
      status: "in_invio",
      createdAt: initialTime,
      sentAt: new Date(initialTime.getTime() - 3_600_001),
    })).run();

    expect((await runRenewalReminders(db, deps)).failed).toBe(1);
    expect(sent).toEqual([]);
    expect(reminders()).toMatchObject([{
      status: "errore", attempts: 3, error: "Invio interrotto: verifica se l'email è partita prima di reinviarla",
    }]);
  });

  it("does not copy the same address twice and respects the enabled switch", async () => {
    const { db, addService, deps, sent, reminders } = fixture("UFFICIO@example.com");
    addService("srv");
    updateSettings(db, { renewals: { enabled: false } });
    await runRenewalReminders(db, deps);
    expect(reminders()).toEqual([]);
    updateSettings(db, { renewals: { enabled: true } });
    expect((await runRenewalReminders(db, deps)).sent).toBe(1);
    expect(sent[0].bcc).toBeUndefined();
  });

  it("records missing email once and manually resends using current active items and email", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { db, addService, deps, sent, reminders } = fixture(null);
    addService("srv");
    addService("old");

    expect((await runRenewalReminders(db, deps)).noEmail).toBe(1);
    expect((await runRenewalReminders(db, deps)).noEmail).toBe(0);
    expect(sent).toEqual([]);
    const [original] = reminders();
    expect(original).toMatchObject({ status: "non_inviata_no_email", attempts: 0 });
    await expect(resendReminder(db, original.id, deps, "operator")).rejects.toThrow("Aggiungi l'email del cliente");

    db.update(customer).set({ email: "nuova@example.com" }).where(eq(customer.id, "customer")).run();
    db.update(service).set({ cancelledAt: initialTime }).where(eq(service.id, "old")).run();
    db.update(service).set({ description: "Hosting aggiornato", priceCents: 25_000 }).where(eq(service.id, "srv")).run();
    const results = await Promise.allSettled([
      resendReminder(db, original.id, deps, "operator"),
      resendReminder(db, original.id, deps, "operator"),
    ]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected"]);
    expect(reminders()).toMatchObject([{
      id: original.id, status: "inviata", attempts: 1, items: [{ label: "Hosting aggiornato", amountCents: 25_000 }],
    }]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "nuova@example.com", text: expect.stringContaining("Hosting aggiornato") });
    expect(sent[0].text).not.toContain("Hosting old");
    await expect(resendReminder(db, original.id, deps, "operator")).rejects.toThrow("non può essere inviato di nuovo");
  });

  it("records Bcc in the outbox", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-renewal-outbox-"));
    try {
      const { db, addService, deps } = fixture();
      addService("srv");
      await runRenewalReminders(db, { ...deps, mailer: outboxMailer(dir) });
      const files = readdirSync(dir);
      expect(files).toHaveLength(1);
      expect(JSON.parse(readFileSync(join(dir, files[0]), "utf8"))).toMatchObject({ bcc: "ufficio@example.com" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("currentStage: own notice days and solleciti", () => {
  const at = (days: number, o: Partial<RenewalItem> = {}, s = settings) => currentStage(item({ dueDate: addDaysKey(today, days), ...o }), s, today);

  it.each([[0, 7], [-1, null], [-2, null], [-3, -3], [-14, -3], [-15, -15], [-45, -15], [-46, null]])(
    "at %i days gives %s",
    (days, expected) => expect(at(days)).toBe(expected),
  );

  it("sends no sollecito for domains, muted items or when turned off", () => {
    expect(at(-3, { kind: "dominio" })).toBeNull();
    expect(at(-3, { reminderEnabled: false })).toBeNull();
    expect(at(-3, {}, { ...settings, overdueEnabled: false })).toBeNull();
  });

  it("is off by default and covers only expiries from the day it was switched on", () => {
    expect(DEFAULT_SETTINGS.renewals).toMatchObject({ overdueEnabled: false, overdueFrom: null });
    expect(at(-3, {}, { ...settings, overdueFrom: null as unknown as string })).toBeNull();
    expect(at(-3, {}, { ...settings, overdueFrom: addDaysKey(today, -2) })).toBeNull();
    expect(at(-3, {}, { ...settings, overdueFrom: addDaysKey(today, -3) })).toBe(-3);
  });

  it("uses the service's own days as they are, without the short period rule", () => {
    const own = { reminderDays: [60, 10], period: "mensile" as const };
    expect([61, 60, 11, 10, 0].map((days) => at(days, own))).toEqual([null, 60, 60, 10, 10]);
    expect(at(-3, own)).toBe(-3);
  });

  it("plans a sollecito group once per stage", () => {
    const items = [item({ dueDate: addDaysKey(today, -3) })];
    expect(planReminders(items, [], settings, today).map((g) => g.leadDays)).toEqual([-3]);
    expect(planReminders(items, [row({ dueDate: items[0].dueDate, leadDays: -3 })], settings, today)).toEqual([]);
  });
});

describe("runRenewalReminders: solleciti", () => {
  const DAY = 24 * 3_600_000;
  function overdueFixture() {
    const f = fixture();
    updateSettings(f.db, {
      renewals: { overdueEnabled: true, overdueFrom: "2026-11-29", overdueSubject: "Sollecito {{scadenza}}", overdueBody: "{{giorni}} giorni\n\n{{elenco}}\n\n{{pagamento}}\n\nGrazie" },
      payments: { instructions: { bonifico: "IBAN IT00 X", paypal: "paga@example.com" } },
    });
    // 3 days before «today» of the fixture (2026-12-02)
    f.addService("main", { nextRenewalAt: "2026-11-29", paymentMethod: "bonifico" });
    f.addService("add", { nextRenewalAt: "2026-11-29", parentServiceId: "main", priceCents: 3_000 });
    return f;
  }

  it("sends the sollecito template with payment instructions and the add-on line, once per stage", async () => {
    const { db, deps, sent, advance, reminders } = overdueFixture();
    expect(await runRenewalReminders(db, deps)).toEqual({ sent: 1, failed: 0, noEmail: 0 });
    expect(sent[0]).toMatchObject({ subject: "Sollecito 29/11/2026", meta: { kind: "sollecito" } });
    expect(sent[0].text).toContain("3 giorni");
    expect(sent[0].text).toContain("Hosting add (aggiuntivo di: Hosting main)");
    expect(sent[0].text).toContain("Bonifico: IBAN IT00 X");
    expect(sent[0].text).not.toContain("PayPal");
    expect(reminders()).toMatchObject([{ leadDays: -3, status: "inviata" }]);

    expect((await runRenewalReminders(db, deps)).sent).toBe(0);
    advance(12 * DAY);
    expect((await runRenewalReminders(db, deps)).sent).toBe(1);
    expect(reminders().map((r) => r.leadDays).sort()).toEqual([-15, -3]);
  });

  it("leaves no hole when there are no payment instructions, and stops once renewed", async () => {
    const { db, deps, sent, advance } = overdueFixture();
    updateSettings(db, { payments: { instructions: { bonifico: "" } } });
    await runRenewalReminders(db, deps);
    expect(sent[0].text).not.toContain("IBAN");
    expect(sent[0].text).not.toMatch(/\n{3,}/);
    db.update(service).set({ nextRenewalAt: "2027-11-29" }).run();
    advance(12 * DAY);
    expect((await runRenewalReminders(db, deps)).sent).toBe(0);
  });

  it("switching the solleciti on never writes about what had already expired", async () => {
    const { db, deps, sent } = overdueFixture();
    updateSettings(db, { renewals: { overdueEnabled: false, overdueFrom: null } });
    saveRenewalsForm(db, { renewals: { overdueEnabled: true } }, initialTime);
    expect(getSettings(db).renewals.overdueFrom).toBe(today);
    expect((await runRenewalReminders(db, deps)).sent).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("records the switch-on day server side: kept while on or off, reset when switched on again", () => {
    const db = createTestDb();
    const save = (overdueEnabled: boolean, day: string, extra: Record<string, unknown> = {}) =>
      saveRenewalsForm(db, { renewals: { overdueEnabled, ...extra } }, new Date(`${day}T08:00:00Z`)).renewals.overdueFrom;
    expect(save(false, "2026-12-01", { overdueFrom: "2020-01-01" })).toBeNull();
    expect(save(true, "2026-12-02", { overdueFrom: "2020-01-01" })).toBe("2026-12-02");
    expect(save(true, "2026-12-05")).toBe("2026-12-02");
    expect(save(false, "2026-12-06")).toBe("2026-12-02");
    expect(save(true, "2026-12-09")).toBe("2026-12-09");
  });

  it("marks the reminder failed when the customer is refused and only the hidden copy goes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, deps, reminders } = overdueFixture();
    deps.mailer = { send: async () => ({ ...SENT, accepted: ["ufficio@example.com"], rejected: ["cliente@example.com"] }) };
    expect(await runRenewalReminders(db, deps)).toMatchObject({ sent: 0, failed: 1 });
    expect(reminders()).toMatchObject([{ status: "errore", error: "Il server ha rifiutato l'indirizzo del cliente" }]);
  });

  it("retries a failed sollecito after the due date", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, deps, sent, advance, reminders } = overdueFixture();
    const mailer = deps.mailer;
    deps.mailer = { send: vi.fn(async () => { throw new Error("SMTP indisponibile"); }) };
    expect((await runRenewalReminders(db, deps)).failed).toBe(1);
    deps.mailer = mailer;
    advance(3_600_000);
    expect((await runRenewalReminders(db, deps)).sent).toBe(1);
    expect(sent[0].meta.kind).toBe("sollecito");
    expect(reminders()).toMatchObject([{ leadDays: -3, status: "inviata", attempts: 2 }]);
  });
});
