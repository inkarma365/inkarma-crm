import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { domainName, renewalLog, service } from "@/db/schema";
import { DEFAULT_SETTINGS } from "@/domain/defaults";
import { parseReminderDays } from "@/domain/reminder-days";
import { serviceState } from "@/domain/service-state";
import { createCustomer } from "@/server/customers";
import { listRenewals } from "@/server/renewals";
import {
  cancelService,
  createService,
  deleteService,
  listUnpaidRenewals,
  markDomainRenewed,
  markRenewalPaid,
  markServiceRenewed,
  serviceInput,
  unpaidServiceIds,
  updateService,
  type ServiceInput,
} from "@/server/services";

const NOW = new Date("2026-12-08T10:00:00Z");
const LATER = new Date("2026-12-20T10:00:00Z");

const base = (o: Partial<ServiceInput> = {}): ServiceInput => ({
  kind: "hosting",
  description: "Hosting Pro",
  priceCents: 12000,
  period: "annuale",
  nextRenewalAt: "2027-03-12",
  ...o,
});

function setup() {
  const db = createTestDb();
  const c1 = createCustomer(db, { name: "Mario Rossi", email: "mario@example.com" });
  const c2 = createCustomer(db, { name: "Luisa Bianchi", email: "luisa@example.com" });
  const main = createService(db, c1.id, base(), "u1", NOW);
  const addon = (o: Partial<ServiceInput> = {}) =>
    createService(db, c1.id, base({ kind: "spazio_aggiuntivo", description: "Spazio 10 GB", priceCents: 3000, parentServiceId: main.id, ...o }), "u1", NOW);
  const get = (id: string) => db.select().from(service).where(eq(service.id, id)).get()!;
  return { db, c1, c2, main, addon, get };
}

describe("reminderDays", () => {
  it("sorts a valid list and normalizes the absent one", () => {
    expect(serviceInput.parse(base({ reminderDays: [7, 60, 30] })).reminderDays).toEqual([60, 30, 7]);
    expect(serviceInput.parse(base()).reminderDays).toBeNull();
    expect(parseReminderDays(" 60, 30,7 ")).toEqual([60, 30, 7]);
    expect(parseReminderDays("0")).toEqual([0]);
  });
  it("rejects empty, repeated, out of range, decimal or too many values", () => {
    for (const bad of [[], [7, 7], [366], [-1], [1.5], [1, 2, 3, 4, 5, 6]]) {
      expect(() => serviceInput.parse(base({ reminderDays: bad }))).toThrow();
    }
    for (const bad of ["", "a", "7;30"]) expect(parseReminderDays(bad)).toBeNull();
  });
});

describe("add-on link", () => {
  it("accepts a main service of the same customer and lists it with its name", () => {
    const { db, c1, main, addon } = setup();
    const a = addon({ paymentMethod: "bonifico", reminderDays: [10] });
    expect(a).toMatchObject({ parentServiceId: main.id, paymentMethod: "bonifico", reminderDays: [10] });
    const row = listRenewals(db, { customerId: c1.id }).find((r) => r.id === a.id)!;
    expect(row).toMatchObject({ parentServiceId: main.id, parentDescription: "Hosting Pro", paymentMethod: "bonifico", reminderDays: [10] });
  });
  it("rejects another customer, a second level, itself and a service with add-ons becoming one", () => {
    const { db, c2, main, addon } = setup();
    expect(() => createService(db, c2.id, base({ parentServiceId: main.id }), "u1", NOW)).toThrow(/non appartiene/);
    const a = addon();
    expect(() => addon({ parentServiceId: a.id })).toThrow(/già un aggiuntivo/);
    expect(() => updateService(db, a.id, base({ parentServiceId: a.id }), NOW)).toThrow(/se stesso/);
    const other = createService(db, main.customerId, base({ description: "Email" }), "u1", NOW);
    expect(() => updateService(db, main.id, base({ parentServiceId: other.id }), NOW)).toThrow(/non può diventare/);
  });
  it("refuses an ended main service for a new link but keeps an existing one", () => {
    const { db, main, addon } = setup();
    const a = addon();
    cancelService(db, main.id, NOW);
    expect(() => addon()).toThrow(/cessato/);
    expect(updateService(db, a.id, base({ parentServiceId: main.id, priceCents: 1 }), NOW).parentServiceId).toBe(main.id);
  });
  it("ending the main service ends the add-ons only when asked", () => {
    const { db, main, addon, get } = setup();
    const a = addon();
    cancelService(db, main.id, NOW);
    expect(get(a.id).cancelledAt).toBeNull();
    cancelService(db, main.id, NOW, { withChildren: true });
    expect(get(a.id).cancelledAt).not.toBeNull();
  });
  it("deleting the main service keeps the add-ons, unlinked", () => {
    const { db, main, addon, get } = setup();
    const a = addon();
    deleteService(db, main.id);
    expect(get(a.id).parentServiceId).toBeNull();
  });
});

describe("renewal with payment", () => {
  it("records a paid renewal with the typed amount", () => {
    const { db, main, get } = setup();
    markServiceRenewed(db, main.id, "u1", NOW, { paid: true, method: "carta", amountCents: 11000, note: "FT 12" });
    expect(get(main.id).nextRenewalAt).toBe("2028-03-12");
    expect(db.select().from(renewalLog).get()).toMatchObject({
      paymentStatus: "pagato",
      paymentMethod: "carta",
      paidAt: "2026-12-08",
      paidById: "u1",
      paymentNote: "FT 12",
      amountCents: 11000,
    });
  });
  it("leaves the status empty without payment data", () => {
    const { db, main } = setup();
    markServiceRenewed(db, main.id, "u1", NOW);
    expect(db.select().from(renewalLog).get()).toMatchObject({ paymentStatus: null, paidAt: null, amountCents: 12000 });
    expect(listUnpaidRenewals(db)).toEqual([]);
  });
  it("lists a renewal to collect until it is marked paid, once", () => {
    const { db, c1, main } = setup();
    markServiceRenewed(db, main.id, "u1", NOW, { paid: false, method: "bonifico", note: "FT 13" });
    const [row] = listUnpaidRenewals(db);
    expect(row).toMatchObject({ customerLabel: "Mario Rossi", label: "Hosting Pro", amountCents: 12000, paymentMethod: "bonifico", toDate: "2028-03-12" });
    expect(db.select().from(renewalLog).get()).toMatchObject({ paidAt: null, paidById: null });
    expect([...unpaidServiceIds(db, c1.id)]).toEqual([main.id]);

    expect(() => markRenewalPaid(db, row.id, { paidAt: "2027-01-01" }, "u2", LATER)).toThrow(/futuro/);
    markRenewalPaid(db, row.id, { paidAt: "2026-12-18", method: "", note: "" }, "u2", LATER);
    expect(db.select().from(renewalLog).get()).toMatchObject({
      paymentStatus: "pagato",
      paidAt: "2026-12-18",
      paidById: "u2",
      paymentMethod: "bonifico",
      paymentNote: "FT 13",
    });
    expect(listUnpaidRenewals(db)).toEqual([]);
    expect(() => markRenewalPaid(db, row.id, {}, "u2", LATER)).toThrow(/non risulta/);
  });
  it("stays to collect while an older renewal is unpaid, whatever the later ones", () => {
    const { db, c1, main } = setup();
    markServiceRenewed(db, main.id, "u1", NOW, { paid: false });
    markServiceRenewed(db, main.id, "u1", LATER, { paid: true });
    expect([...unpaidServiceIds(db, c1.id)]).toEqual([main.id]);
    markRenewalPaid(db, listUnpaidRenewals(db)[0].id, {}, "u2", LATER);
    expect(unpaidServiceIds(db, c1.id).size).toBe(0);
  });
  it("does not renew twice from a stale page", () => {
    const { db, main } = setup();
    markServiceRenewed(db, main.id, "u1", NOW, { paid: true, expectedFrom: "2027-03-12" });
    expect(() => markServiceRenewed(db, main.id, "u1", NOW, { paid: true, expectedFrom: "2027-03-12" })).toThrow(/cambiata/);
    expect(db.select().from(renewalLog).all()).toHaveLength(1);
  });
  it("renews a managed domain by one year", () => {
    const { db, c1 } = setup();
    const id = crypto.randomUUID();
    db.insert(domainName)
      .values({ id, customerId: c1.id, name: "rossi.it", managedByUs: true, expiresAt: new Date("2027-01-15T12:00:00Z"), renewalPriceCents: 1500, createdById: "u1", createdAt: NOW, updatedAt: NOW })
      .run();
    expect(markDomainRenewed(db, id, "u1", { paid: false }, NOW)).toEqual({ from: "2027-01-15", to: "2028-01-15" });
    expect(db.select().from(domainName).get()).toMatchObject({ expiresAtManual: "2028-01-15" });
    expect(listUnpaidRenewals(db)[0]).toMatchObject({ itemKind: "dominio", label: "Dominio rossi.it", amountCents: 1500 });
  });
});

describe("serviceState", () => {
  const settings = { ...DEFAULT_SETTINGS.renewals, leadDays: [30], shortPeriodLeadDays: 7 };
  const s = (o: Partial<Parameters<typeof serviceState>[0]> = {}) => ({
    cancelledAt: null,
    nextRenewalAt: "2027-03-12",
    period: "annuale" as const,
    reminderDays: null,
    ...o,
  });
  it("follows the priority ended, expired, to collect, expiring, active", () => {
    expect(serviceState(s({ cancelledAt: NOW, nextRenewalAt: "2026-01-01" }), true, settings, "2026-12-08")).toBe("cessato");
    expect(serviceState(s({ nextRenewalAt: "2026-12-07" }), true, settings, "2026-12-08")).toBe("scaduto");
    expect(serviceState(s(), true, settings, "2026-12-08")).toBe("da_incassare");
    expect(serviceState(s({ nextRenewalAt: "2026-12-08" }), false, settings, "2026-12-08")).toBe("in_scadenza");
    expect(serviceState(s(), false, settings, "2026-12-08")).toBe("attivo");
  });
  it("uses the first effective notice: global, short period or own days", () => {
    expect(serviceState(s({ nextRenewalAt: "2027-01-07" }), false, settings, "2026-12-08")).toBe("in_scadenza");
    expect(serviceState(s({ nextRenewalAt: "2027-01-08" }), false, settings, "2026-12-08")).toBe("attivo");
    expect(serviceState(s({ nextRenewalAt: "2026-12-16", period: "mensile" }), false, settings, "2026-12-08")).toBe("attivo");
    expect(serviceState(s({ nextRenewalAt: "2027-02-06", reminderDays: [60, 7] }), false, settings, "2026-12-08")).toBe("in_scadenza");
  });
});

describe("renewal anchor day", () => {
  const renew = (db: ReturnType<typeof createTestDb>, id: string, times: number) =>
    Array.from({ length: times }, () => markServiceRenewed(db, id, "u1", NOW).to);

  it("keeps an aligned add-on on the day of its main service", () => {
    const { db, c1 } = setup();
    const main = createService(db, c1.id, base({ period: "mensile", startedAt: "2026-12-31", nextRenewalAt: "2027-01-31" }), "u1", NOW);
    const addon = createService(db, c1.id, base({ period: "mensile", startedAt: "2026-12-15", nextRenewalAt: "2027-01-31", parentServiceId: main.id }), "u1", NOW);
    expect(addon.renewalAnchorDay).toBe(31);
    expect(renew(db, addon.id, 3)).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(renew(db, main.id, 3)).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
  });

  it("inherits the main service's day when aligned to a clamped date", () => {
    const { db, c1 } = setup();
    const main = createService(db, c1.id, base({ period: "mensile", startedAt: "2026-01-31", nextRenewalAt: "2027-02-28" }), "u1", NOW);
    const addon = createService(db, c1.id, base({ period: "mensile", startedAt: "2026-12-15", nextRenewalAt: "2027-02-28", parentServiceId: main.id }), "u1", NOW);
    expect(renew(db, addon.id, 1)).toEqual(["2027-03-31"]);
  });

  it("changes only when the date is changed, and cannot be set by the client", () => {
    const { db, c1, get } = setup();
    const values = base({ period: "mensile", startedAt: "2026-12-15", nextRenewalAt: "2027-01-31" });
    const s = createService(db, c1.id, { ...values, renewalAnchorDay: 3 } as ServiceInput, "u1", NOW);
    expect(s.renewalAnchorDay).toBe(31);
    markServiceRenewed(db, s.id, "u1", NOW);
    updateService(db, s.id, { ...values, nextRenewalAt: "2027-02-28", priceCents: 1 }, NOW);
    expect(get(s.id).renewalAnchorDay).toBe(31);
    updateService(db, s.id, { ...values, nextRenewalAt: "2027-03-10" }, NOW);
    expect(get(s.id).renewalAnchorDay).toBe(10);
    expect(renew(db, s.id, 1)).toEqual(["2027-04-10"]);
  });

  it("brings a 29 February service back to the 29th in leap years", () => {
    const { db, c1 } = setup();
    const s = createService(db, c1.id, base({ startedAt: "2028-02-29", nextRenewalAt: "2029-02-28" }), "u1", NOW);
    expect(renew(db, s.id, 3)).toEqual(["2030-02-28", "2031-02-28", "2032-02-29"]);
  });
});
