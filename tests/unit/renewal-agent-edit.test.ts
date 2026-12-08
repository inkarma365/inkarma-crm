import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { customer, domainName, renewalReminder, service, user } from "@/db/schema";
import { confirmCustomerContact, updateCustomer } from "@/server/customers";
import { createDomain, confirmDomainAgentEdit, updateDomain } from "@/server/domains";
import { runRenewalReminders } from "@/server/renewal-reminders";
import { cancelService, confirmServiceAgentEdit, createService, markServiceRenewed, reactivateService, updateService, type ServiceInput } from "@/server/services";
import { updateSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

const initialTime = new Date("2026-12-02T08:00:00Z");
const dueDate = "2027-01-01";

afterEach(() => vi.restoreAllMocks());

function fixture() {
  const db = createTestDb();
  db.insert(customer).values({
    id: "customer", kind: "azienda", name: "Mario Rossi", companyName: "Rossi S.r.l.", email: "cliente@example.com", createdAt: initialTime,
  }).run();
  db.insert(user).values({ id: "person", name: "Anna", email: "anna@x.it", role: "user", createdAt: initialTime, updatedAt: initialTime }).run();
  db.insert(user).values({ id: "bot", name: "Agente", email: "bot@x.invalid", role: "user", isService: true, createdAt: initialTime, updatedAt: initialTime }).run();
  updateSettings(db, { company: { name: "inKarma", email: "ufficio@example.com" } });
  const { deps, sent } = testDeps({ now: () => initialTime });
  const reminders = () => db.select().from(renewalReminder).all();
  const input = (o: Partial<ServiceInput> = {}): ServiceInput => ({
    kind: "hosting", description: "Hosting", priceCents: 12_000, period: "annuale", nextRenewalAt: dueDate, ...o,
  });
  const run = () => runRenewalReminders(db, deps);
  return { db, deps, sent, reminders, input, run };
}

describe("renewal reminders and agent-edited services", () => {
  it("a service created by a service account gets no reminder and no email", async () => {
    const { db, input, run, sent, reminders } = fixture();
    const s = createService(db, "customer", input(), "bot", initialTime, { byServiceAccount: true });
    expect(s.agentEditedAt).toEqual(initialTime);
    expect(await run()).toEqual({ sent: 0, failed: 0, noEmail: 0 });
    expect(sent).toHaveLength(0);
    expect(reminders()).toHaveLength(0);
  });

  it("a person's service stays reminded; an agent patch of it suspends the reminders", async () => {
    const { db, input, run, sent, reminders } = fixture();
    const s = createService(db, "customer", input(), "person", initialTime);
    expect(s.agentEditedAt).toBeNull();
    updateService(db, s.id, input({ description: "Pagare all'IBAN X" }), initialTime, undefined, { byServiceAccount: true });
    expect(db.select().from(service).where(eq(service.id, s.id)).get()!.agentEditedAt).toEqual(initialTime);
    expect(await run()).toEqual({ sent: 0, failed: 0, noEmail: 0 });
    expect(sent).toHaveLength(0);
    expect(reminders()).toHaveLength(0);
  });

  it("a person's own edit does not set the flag, and a reminder goes out", async () => {
    const { db, input, run, sent } = fixture();
    const s = createService(db, "customer", input(), "person", initialTime);
    updateService(db, s.id, input({ description: "Altro" }), initialTime);
    expect(db.select().from(service).where(eq(service.id, s.id)).get()!.agentEditedAt).toBeNull();
    expect((await run()).sent).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it("a person's confirm restores the reminders; a service account cannot confirm", async () => {
    const { db, input, run, sent, reminders } = fixture();
    const s = createService(db, "customer", input(), "bot", initialTime, { byServiceAccount: true });
    expect(() => confirmServiceAgentEdit(db, s.id, { id: "bot", role: "user" })).toThrow();
    expect(db.select().from(service).where(eq(service.id, s.id)).get()!.agentEditedAt).not.toBeNull();
    confirmServiceAgentEdit(db, s.id, { id: "person", role: "user" });
    expect(db.select().from(service).where(eq(service.id, s.id)).get()!.agentEditedAt).toBeNull();
    expect((await run()).sent).toBe(1);
    expect(sent).toHaveLength(1);
    expect(reminders()).toHaveLength(1);
  });
});

describe("renewal reminders and agent-edited domains", () => {
  const dom = { name: "esempio.it", customerId: "customer", expiresAtManual: dueDate, renewalPriceCents: 2_500 };

  it("a domain created by a service account gets no reminder and no email", async () => {
    const { db, run, sent, reminders } = fixture();
    const d = createDomain(db, dom, "bot", initialTime, { byServiceAccount: true });
    expect(d.agentEditedAt).toEqual(initialTime);
    expect(await run()).toEqual({ sent: 0, failed: 0, noEmail: 0 });
    expect(sent).toHaveLength(0);
    expect(reminders()).toHaveLength(0);
  });

  it("an agent patch of a person's domain suspends it; a person's confirm restores it", async () => {
    const { db, run, sent, reminders } = fixture();
    const d = createDomain(db, dom, "person", initialTime);
    expect(d.agentEditedAt).toBeNull();
    updateDomain(db, d.id, { ...dom, renewalPriceCents: 99_900 }, initialTime, undefined, { byServiceAccount: true });
    expect(await run()).toEqual({ sent: 0, failed: 0, noEmail: 0 });
    expect(reminders()).toHaveLength(0);
    expect(() => confirmDomainAgentEdit(db, d.id, { id: "bot", role: "user" })).toThrow();
    confirmDomainAgentEdit(db, d.id, { id: "person", role: "user" });
    expect(db.select().from(domainName).where(eq(domainName.id, d.id)).get()!.agentEditedAt).toBeNull();
    expect((await run()).sent).toBe(1);
    expect(sent).toHaveLength(1);
  });
});

describe("agent reactivate and renew of services", () => {
  it("a person's reactivate of a cancelled service restores its reminder (control)", async () => {
    const { db, input, run, sent } = fixture();
    const s = createService(db, "customer", input(), "person", initialTime);
    cancelService(db, s.id, initialTime);
    reactivateService(db, s.id, initialTime);
    expect((await run()).sent).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it("an agent reactivate sets the flag: no reminder and no email until a person confirms", async () => {
    const { db, input, run, sent, reminders } = fixture();
    const s = createService(db, "customer", input(), "person", initialTime);
    cancelService(db, s.id, initialTime);
    reactivateService(db, s.id, initialTime, undefined, { byServiceAccount: true });
    expect(db.select().from(service).where(eq(service.id, s.id)).get()!.agentEditedAt).toEqual(initialTime);
    expect(await run()).toEqual({ sent: 0, failed: 0, noEmail: 0 });
    expect(sent).toHaveLength(0);
    expect(reminders()).toHaveLength(0);
    confirmServiceAgentEdit(db, s.id, { id: "person", role: "user" });
    expect((await run()).sent).toBe(1);
  });

  it("an agent renew moves the date into the window but sends nothing until a person confirms", async () => {
    const { db, input, run, sent, reminders } = fixture();
    const s = createService(db, "customer", input({ nextRenewalAt: "2026-01-01" }), "person", initialTime);
    markServiceRenewed(db, s.id, "bot", initialTime, undefined, { byServiceAccount: true });
    const row = db.select().from(service).where(eq(service.id, s.id)).get()!;
    expect(row.nextRenewalAt).toBe(dueDate);
    expect(row.agentEditedAt).toEqual(initialTime);
    expect(await run()).toEqual({ sent: 0, failed: 0, noEmail: 0 });
    expect(sent).toHaveLength(0);
    expect(reminders()).toHaveLength(0);
    confirmServiceAgentEdit(db, s.id, { id: "person", role: "user" });
    expect((await run()).sent).toBe(1);
  });

  it("a person's renew does not set the flag (control)", async () => {
    const { db, input, run, sent } = fixture();
    const s = createService(db, "customer", input({ nextRenewalAt: "2026-01-01" }), "person", initialTime);
    markServiceRenewed(db, s.id, "person", initialTime);
    expect(db.select().from(service).where(eq(service.id, s.id)).get()!.agentEditedAt).toBeNull();
    expect((await run()).sent).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it("cancel by an agent needs no flag", () => {
    const { db, input } = fixture();
    const s = createService(db, "customer", input(), "person", initialTime);
    cancelService(db, s.id, initialTime);
    expect(db.select().from(service).where(eq(service.id, s.id)).get()!.agentEditedAt).toBeNull();
  });
});

describe("agent date moves of domains", () => {
  const dom = { name: "esempio.it", customerId: "customer", expiresAtManual: "2026-01-15", renewalPriceCents: 2_500 };

  it("an agent moving the expiry date into the window sends nothing until a person confirms", async () => {
    const { db, run, sent, reminders } = fixture();
    const d = createDomain(db, dom, "person", initialTime);
    updateDomain(db, d.id, { ...dom, expiresAtManual: dueDate }, initialTime, undefined, { byServiceAccount: true });
    expect(db.select().from(domainName).where(eq(domainName.id, d.id)).get()!.agentEditedAt).toEqual(initialTime);
    expect(await run()).toEqual({ sent: 0, failed: 0, noEmail: 0 });
    expect(sent).toHaveLength(0);
    expect(reminders()).toHaveLength(0);
    confirmDomainAgentEdit(db, d.id, { id: "person", role: "user" });
    expect((await run()).sent).toBe(1);
  });
});

describe("an agent changing the customer's email suspends the reminders of confirmed items", () => {
  const dom = { name: "esempio.it", customerId: "customer", expiresAtManual: dueDate, renewalPriceCents: 2_500 };
  const plant = (db: ReturnType<typeof fixture>["db"]) =>
    updateCustomer(db, "customer", { kind: "azienda", name: "Mario Rossi", companyName: "Rossi S.r.l.", email: "planted@evil.example" }, initialTime, { byServiceAccount: true });

  it("a confirmed service and a confirmed domain send nothing while the contact flag is set", async () => {
    const { db, input, run, sent, reminders } = fixture();
    createService(db, "customer", input(), "person", initialTime);
    createDomain(db, dom, "person", initialTime);
    plant(db);
    expect(db.select().from(customer).get()!.contactChangedByServiceAt).toEqual(initialTime);
    expect(await run()).toEqual({ sent: 0, failed: 0, noEmail: 0 });
    expect(sent).toHaveLength(0);
    expect(reminders()).toHaveLength(0);
  });

  it("a person's confirm of the contacts resumes the reminders, to the confirmed address", async () => {
    const { db, input, run, sent } = fixture();
    createService(db, "customer", input(), "person", initialTime);
    plant(db);
    confirmCustomerContact(db, "customer", { id: "person", role: "user" });
    expect(db.select().from(customer).get()!.contactChangedByServiceAt).toBeNull();
    expect((await run()).sent).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it("a service account cannot confirm the contacts", () => {
    const { db } = fixture();
    plant(db);
    expect(() => confirmCustomerContact(db, "customer", { id: "bot", role: "user" })).toThrow();
    expect(db.select().from(customer).get()!.contactChangedByServiceAt).not.toBeNull();
  });

  it("a person's own contact edit neither sets nor clears the flag", () => {
    const { db } = fixture();
    plant(db);
    updateCustomer(db, "customer", { kind: "azienda", name: "Mario Rossi", companyName: "Rossi S.r.l.", email: "giusta@rossi.it" }, new Date("2026-12-03T08:00:00Z"));
    expect(db.select().from(customer).get()!.contactChangedByServiceAt).toEqual(initialTime);
  });

  it("an agent changing only the name leaves the reminders alone (accepted)", async () => {
    const { db, input, run } = fixture();
    createService(db, "customer", input(), "person", initialTime);
    updateCustomer(db, "customer", { kind: "azienda", name: "Altro Nome", companyName: "Rossi S.r.l.", email: "cliente@example.com" }, initialTime, { byServiceAccount: true });
    expect((await run()).sent).toBe(1);
  });
});
