import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { domainName, renewalReminder } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import { listRenewals } from "@/server/renewals";
import { cancelService, createService, renewalsOverview, type ServiceInput } from "@/server/services";

const NOW = new Date("2026-12-06T10:00:00Z");
const TODAY = "2026-12-06";

function setup() {
  const db = createTestDb();
  const mario = createCustomer(db, { name: "Mario Rossi", email: "mario@example.com" });
  const luisa = createCustomer(db, { kind: "azienda", name: "Luisa", companyName: "Bianchi Srl", phone: "333 000 1111" });
  return { db, mario, luisa };
}
const svc = (o: Partial<ServiceInput> = {}): ServiceInput => ({
  kind: "hosting",
  description: "Hosting",
  priceCents: 10000,
  period: "annuale",
  nextRenewalAt: "2026-12-20",
  ...o,
});
function addDomain(db: ReturnType<typeof createTestDb>, customerId: string | null, name: string, o: Partial<typeof domainName.$inferInsert> = {}) {
  const id = crypto.randomUUID();
  db.insert(domainName).values({ id, customerId, name, createdById: "u1", createdAt: NOW, updatedAt: NOW, ...o }).run();
  return id;
}

describe("listRenewals", () => {
  it("lists active services and managed domains, sorted, within the range", () => {
    const { db, mario } = setup();
    createService(db, mario.id, svc({ nextRenewalAt: "2026-12-20" }), "u1", NOW);
    createService(db, mario.id, svc({ description: "Fuori", nextRenewalAt: "2028-01-01" }), "u1", NOW);
    const gone = createService(db, mario.id, svc({ description: "Cessato" }), "u1", NOW);
    cancelService(db, gone.id, NOW);
    addDomain(db, mario.id, "mio.it", { expiresAtManual: "2026-12-10", renewalPriceCents: 1500 });
    addDomain(db, mario.id, "loro.it", { expiresAtManual: "2026-12-11", managedByUs: false });
    addDomain(db, mario.id, "senzadata.it");
    const r = listRenewals(db, { fromKey: TODAY, toKey: "2027-01-31" });
    expect(r.map((x) => [x.kind, x.dueDate])).toEqual([
      ["dominio", "2026-12-10"],
      ["servizio", "2026-12-20"],
    ]);
  });

  it("leaves out a domain without customer (nobody to remind or to bill)", () => {
    const { db, mario } = setup();
    addDomain(db, mario.id, "mio.it", { expiresAtManual: "2026-12-10", renewalPriceCents: 1500 });
    addDomain(db, null, "orfano.it", { expiresAtManual: "2026-12-11", renewalPriceCents: 9900 });
    expect(listRenewals(db, { fromKey: TODAY, toKey: "2027-01-31" }).map((x) => x.label)).toEqual(["Dominio mio.it"]);
    const o = renewalsOverview(db, { days: 60, todayKey: TODAY });
    expect(o.kpi.annualRecurringCents).toBe(1500);
    expect(o.months.flatMap((m) => m.items).map((i) => i.id)).toHaveLength(1);
  });
});

describe("renewalsOverview", () => {
  it("splits overdue from upcoming, groups by month with subtotals", () => {
    const { db, mario, luisa } = setup();
    createService(db, mario.id, svc({ description: "Scaduto", nextRenewalAt: "2026-12-01", priceCents: 5000 }), "u1", NOW);
    createService(db, mario.id, svc({ description: "Vecchissimo", nextRenewalAt: "2026-06-01" }), "u1", NOW); // overdue however old: still listed
    createService(db, mario.id, svc({ description: "Oggi", nextRenewalAt: TODAY, priceCents: 1000 }), "u1", NOW);
    createService(db, luisa.id, svc({ description: "Dicembre", nextRenewalAt: "2026-12-28", priceCents: 2000 }), "u1", NOW);
    createService(db, luisa.id, svc({ description: "Gennaio", nextRenewalAt: "2027-01-15", priceCents: 3000, reminderEnabled: false }), "u1", NOW);
    createService(db, luisa.id, svc({ description: "Troppo lontano", nextRenewalAt: "2027-03-01" }), "u1", NOW);
    addDomain(db, mario.id, "scaduto.it", { expiresAtManual: "2026-11-20", renewalPriceCents: 1500 });

    const o = renewalsOverview(db, { days: 60, todayKey: TODAY });
    expect(o.overdue.map((r) => r.label)).toEqual(["Vecchissimo", "Dominio scaduto.it", "Scaduto"]);
    expect(o.months.map((m) => [m.monthKey, m.items.length, m.totalCents])).toEqual([
      ["2026-12", 2, 3000],
      ["2027-01", 1, 3000],
    ]);
    expect(o.kpi.dueInPeriodCents).toBe(6000);
    expect(o.kpi.withoutEmailCount).toBe(2); // Bianchi Srl has no email: Dicembre and Gennaio
    expect(o.months[1].items[0].reminderEnabled).toBe(false);
  });
  it("counts every renewal of a frequent service in the period total", () => {
    const { db, mario } = setup();
    createService(db, mario.id, svc({ period: "mensile", priceCents: 10000, nextRenewalAt: "2026-12-10", startedAt: "2025-01-10" }), "u1", NOW);
    const o = renewalsOverview(db, { days: 90, todayKey: TODAY }); // to 2027-03-06: 10/12, 10/01, 10/02
    expect(o.kpi.dueInPeriodCents).toBe(30000);
    expect(o.months.flatMap((m) => m.items)).toHaveLength(1);
  });
  it("excludes unmanaged domains and cancelled services; manual expiry counts", () => {
    const { db, mario } = setup();
    addDomain(db, mario.id, "manuale.it", { expiresAtManual: "2026-12-15", renewalPriceCents: 1200 });
    addDomain(db, mario.id, "terzi.it", { expiresAtManual: "2026-12-15", managedByUs: false });
    const s = createService(db, mario.id, svc({ nextRenewalAt: "2026-12-16" }), "u1", NOW);
    cancelService(db, s.id, NOW);
    const o = renewalsOverview(db, { days: 30, todayKey: TODAY });
    expect(o.months.flatMap((m) => m.items.map((i) => i.label))).toEqual(["Dominio manuale.it"]);
    // recurring revenue: managed domains only, the cancelled service is out
    expect(o.kpi.annualRecurringCents).toBe(1200);
  });
  it("reports the latest reminder that listed the item", () => {
    const { db, mario } = setup();
    const s = createService(db, mario.id, svc({ nextRenewalAt: "2026-12-20" }), "u1", NOW);
    const row = { customerId: mario.id, dueDate: "2026-12-20", items: [{ kind: "servizio" as const, id: s.id, label: "Hosting", amountCents: 10000 }], itemsKey: `servizio:${s.id}` };
    db.insert(renewalReminder).values({ id: "r1", ...row, leadDays: 30, status: "errore", attempts: 1, createdAt: new Date("2026-11-20T09:00:00Z") }).run();
    db.insert(renewalReminder).values({ id: "r2", ...row, leadDays: 7, itemsKey: `${row.itemsKey},x`, status: "inviata", attempts: 1, createdAt: new Date("2026-12-13T09:00:00Z"), sentAt: new Date("2026-12-13T09:01:00Z") }).run();
    const o = renewalsOverview(db, { days: 30, todayKey: TODAY });
    expect(o.months[0].items[0].reminder?.status).toBe("inviata");
  });
  it("is empty and gentle when nothing is due", () => {
    const { db } = setup();
    expect(renewalsOverview(db, { days: 365, todayKey: TODAY })).toMatchObject({ overdue: [], months: [], kpi: { annualRecurringCents: 0, dueInPeriodCents: 0, withoutEmailCount: 0 } });
  });
});
