import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { customer, domainName, renewalReminder, service, user } from "@/db/schema";
import { createDomain, confirmDomainAgentEdit, updateDomain } from "@/server/domains";
import { runRenewalReminders } from "@/server/renewal-reminders";
import { confirmServiceAgentEdit, createService, updateService, type ServiceInput } from "@/server/services";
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
