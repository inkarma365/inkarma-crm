import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { domainName, renewalLog, service } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import {
  cancelService,
  createService,
  customerServicesSummary,
  deleteService,
  markServiceRenewed,
  reactivateService,
  serviceInput,
  updateService,
  type ServiceInput,
} from "@/server/services";

const NOW = new Date("2026-12-06T10:00:00Z");

function setup() {
  const db = createTestDb();
  const c1 = createCustomer(db, { name: "Mario Rossi", email: "mario@example.com" });
  const c2 = createCustomer(db, { name: "Luisa Bianchi", phone: "333 000 1111" });
  return { db, c1, c2 };
}

const base = (o: Partial<ServiceInput> = {}): ServiceInput => ({
  kind: "hosting",
  description: "Hosting Piano Pro",
  priceCents: 12000,
  period: "annuale",
  nextRenewalAt: "2027-03-12",
  ...o,
});

function addDomain(db: ReturnType<typeof createTestDb>, customerId: string, name: string, o: Partial<typeof domainName.$inferInsert> = {}) {
  const id = crypto.randomUUID();
  db.insert(domainName).values({ id, customerId, name, createdById: "u1", createdAt: NOW, updatedAt: NOW, ...o }).run();
  return id;
}

describe("serviceInput", () => {
  it("accepts a valid service and normalizes empty optionals", () => {
    const r = serviceInput.parse({ ...base(), provider: "  ", costCents: null, startedAt: "", notes: "" });
    expect(r).toMatchObject({ provider: null, costCents: null, startedAt: null, notes: null, autoRenew: true, reminderEnabled: true });
  });
  it("rejects bad data", () => {
    expect(() => serviceInput.parse(base({ description: " " }))).toThrow();
    expect(() => serviceInput.parse(base({ description: "x".repeat(201) }))).toThrow();
    expect(() => serviceInput.parse(base({ priceCents: -1 }))).toThrow();
    expect(() => serviceInput.parse(base({ priceCents: 1.5 }))).toThrow();
    expect(() => serviceInput.parse(base({ costCents: -5 }))).toThrow();
    expect(() => serviceInput.parse(base({ nextRenewalAt: "2027-02-30" }))).toThrow();
    expect(() => serviceInput.parse(base({ nextRenewalAt: "" }))).toThrow();
    expect(() => serviceInput.parse({ ...base(), period: "settimanale" })).toThrow();
    expect(() => serviceInput.parse({ ...base(), kind: "boh" })).toThrow();
  });
});

describe("service CRUD", () => {
  it("creates, updates and deletes", () => {
    const { db, c1 } = setup();
    const s = createService(db, c1.id, base({ provider: "Aruba" }), "u1", NOW);
    expect(s).toMatchObject({ customerId: c1.id, provider: "Aruba", priceCents: 12000 });
    const u = updateService(db, s.id, base({ priceCents: 15000 }), NOW);
    expect(u.priceCents).toBe(15000);
    deleteService(db, s.id);
    expect(db.select().from(service).all()).toHaveLength(0);
  });
  it("rejects a domain of another customer, accepts its own", () => {
    const { db, c1, c2 } = setup();
    const other = addDomain(db, c2.id, "altro.it");
    const own = addDomain(db, c1.id, "mio.it");
    expect(() => createService(db, c1.id, base({ domainId: other }), "u1", NOW)).toThrow(/non appartiene/);
    expect(createService(db, c1.id, base({ domainId: own }), "u1", NOW).domainId).toBe(own);
    const s = createService(db, c1.id, base(), "u1", NOW);
    expect(() => updateService(db, s.id, base({ domainId: other }), NOW)).toThrow(/non appartiene/);
  });
  it("unknown customer or service is a user error", () => {
    const { db } = setup();
    expect(() => createService(db, "nope", base(), "u1", NOW)).toThrow(/Cliente non trovato/);
    expect(() => deleteService(db, "nope")).toThrow(/Servizio non trovato/);
  });
});

describe("markServiceRenewed", () => {
  it("moves the renewal with the month-end anchor and writes the log", () => {
    const { db, c1 } = setup();
    const s = createService(db, c1.id, base({ period: "mensile", startedAt: "2026-01-31", nextRenewalAt: "2027-02-28", priceCents: 990 }), "u1", NOW);
    expect(markServiceRenewed(db, s.id, "u1", NOW)).toEqual({ from: "2027-02-28", to: "2027-03-31" });
    expect(db.select().from(service).where(eq(service.id, s.id)).get()?.nextRenewalAt).toBe("2027-03-31");
    expect(db.select().from(renewalLog).all()).toEqual([
      expect.objectContaining({ itemKind: "servizio", itemId: s.id, customerId: c1.id, fromDate: "2027-02-28", toDate: "2027-03-31", amountCents: 990, byUserId: "u1" }),
    ]);
  });
  it("refuses a cancelled service and leaves no log", () => {
    const { db, c1 } = setup();
    const s = createService(db, c1.id, base(), "u1", NOW);
    cancelService(db, s.id, NOW);
    expect(() => markServiceRenewed(db, s.id, "u1", NOW)).toThrow(/cessato/);
    expect(db.select().from(renewalLog).all()).toHaveLength(0);
    reactivateService(db, s.id, NOW);
    expect(markServiceRenewed(db, s.id, "u1", NOW).to).toBe("2028-03-12");
  });
});

describe("customerServicesSummary", () => {
  it("adds mixed periods and managed domains, excludes cancelled and unmanaged", () => {
    const { db, c1 } = setup();
    createService(db, c1.id, base({ priceCents: 12000, costCents: 8000 }), "u1", NOW); // 120/yr, cost 80
    createService(db, c1.id, base({ description: "Email", kind: "email", period: "mensile", priceCents: 500 }), "u1", NOW); // 60/yr, no cost
    createService(db, c1.id, base({ description: "Backup", kind: "backup", period: "trimestrale", priceCents: 2500, costCents: 1000, nextRenewalAt: "2027-01-10" }), "u1", NOW); // 100/yr, cost 40
    const gone = createService(db, c1.id, base({ description: "Vecchio", priceCents: 99900 }), "u1", NOW);
    cancelService(db, gone.id, NOW);
    addDomain(db, c1.id, "mio.it", { renewalPriceCents: 1500, expiresAtManual: "2027-06-01" });
    addDomain(db, c1.id, "loro.it", { renewalPriceCents: 9900, managedByUs: false });

    const sum = customerServicesSummary(db, c1.id);
    expect(sum.annualTotalCents).toBe(12000 + 6000 + 10000 + 1500);
    expect(sum.annualCostCents).toBe(8000 + 4000);
    expect(sum.marginCents).toBe(12000 + 10000 - 12000);
    expect(sum.services).toHaveLength(4);
    expect(sum.domains.map((d) => d.name)).toEqual(["mio.it"]);
    expect(sum.nextRenewalKey).toBe("2027-01-10");
  });
  it("margin is null when no cost is known; empty customer has zeros", () => {
    const { db, c1, c2 } = setup();
    createService(db, c1.id, base(), "u1", NOW);
    expect(customerServicesSummary(db, c1.id)).toMatchObject({ annualCostCents: null, marginCents: null, annualTotalCents: 12000 });
    expect(customerServicesSummary(db, c2.id)).toMatchObject({ annualTotalCents: 0, nextRenewalKey: null, services: [], domains: [] });
  });
});
