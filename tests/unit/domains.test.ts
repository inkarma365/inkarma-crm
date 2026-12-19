import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { domainCheck, domainName, renewalLog, service, user } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import {
  createDomain,
  deleteDomain,
  domainKpis,
  domainUptime,
  getDomain,
  listDomains,
  updateDomain,
} from "@/server/domains";
import { searchAll } from "@/server/search";
import { createService, markDomainRenewed } from "@/server/services";
import { relativeTime } from "@/components/domain/relative-time";
import { eppStatusLabel } from "@/components/domain/epp-status";

const NOW = new Date("2026-12-06T10:00:00Z");
const TODAY = "2026-12-06";

function setup() {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  const mario = createCustomer(db, { name: "Mario Rossi", phone: "347 123 4567" });
  const ditta = createCustomer(db, { kind: "azienda", name: "Luisa Bianchi", companyName: "Ditta Srl", email: "info@ditta.it" });
  return { db, mario, ditta };
}

const input = (customerId: string | null, name: string, extra: Record<string, unknown> = {}) => ({ name, customerId, ...extra });

describe("domainInput / createDomain", () => {
  it("normalizes the name and applies defaults", () => {
    const { db, mario } = setup();
    const d = createDomain(db, input(mario.id, " https://www.Esempio.IT/contatti "), "u1", NOW);
    expect(d).toMatchObject({
      name: "esempio.it",
      customerId: mario.id,
      managedByUs: true,
      reminderEnabled: true,
      monitorEnabled: true,
      monitorUrl: null,
      expiresAtManual: null,
      renewalPriceCents: null,
      notes: null,
      createdById: "u1",
    });
  });

  it("stores IDN names as punycode", () => {
    const { db, mario } = setup();
    expect(createDomain(db, input(mario.id, "perché.it"), "u1", NOW).name).toBe("xn--perch-fsa.it");
  });

  it("rejects an invalid name with the Italian message", () => {
    const { db, mario } = setup();
    for (const bad of ["", "esempio", "a b.it", "12.34"]) {
      expect(() => createDomain(db, input(mario.id, bad), "u1", NOW)).toThrow("Dominio non valido: scrivi ad esempio esempio.it");
    }
  });

  it("validates price, manual expiry, monitor URL and notes", () => {
    const { db, mario } = setup();
    expect(() => createDomain(db, input(mario.id, "a.it", { renewalPriceCents: -1 }), "u1", NOW)).toThrow();
    expect(() => createDomain(db, input(mario.id, "a.it", { expiresAtManual: "2026-02-30" }), "u1", NOW)).toThrow("Data di scadenza non valida");
    expect(() => createDomain(db, input(mario.id, "a.it", { monitorUrl: "ftp://a.it/" }), "u1", NOW)).toThrow();
    expect(() => createDomain(db, input(mario.id, "a.it", { monitorUrl: "https://u:p@a.it/" }), "u1", NOW)).toThrow(/nome utente o password/);
    expect(() => createDomain(db, input(mario.id, "a.it", { monitorUrl: "https://a.it/" + "x".repeat(500) }), "u1", NOW)).toThrow();
    expect(() => createDomain(db, input(mario.id, "a.it", { notes: "x".repeat(2001) }), "u1", NOW)).toThrow();
    const ok = createDomain(
      db,
      input(mario.id, "a.it", { renewalPriceCents: 1500, expiresAtManual: "2027-01-31", monitorUrl: "https://a.it/home", notes: " ciao " }),
      "u1",
      NOW,
    );
    expect(ok).toMatchObject({ renewalPriceCents: 1500, expiresAtManual: "2027-01-31", monitorUrl: "https://a.it/home", notes: "ciao" });
  });

  it("refuses an unknown customer", () => {
    const { db } = setup();
    expect(() => createDomain(db, input("nope", "a.it"), "u1", NOW)).toThrow("Cliente non trovato");
  });

  it("refuses a duplicate and names the customer who has it", () => {
    const { db, mario, ditta } = setup();
    createDomain(db, input(ditta.id, "esempio.it"), "u1", NOW);
    expect(() => createDomain(db, input(mario.id, "WWW.esempio.it"), "u1", NOW)).toThrow(
      "Il dominio esempio.it è già registrato per il cliente Ditta Srl",
    );
  });
});

describe("updateDomain / deleteDomain", () => {
  it("changes the customer and the fields, keeping the lookup data", () => {
    const { db, mario, ditta } = setup();
    const d = createDomain(db, input(mario.id, "esempio.it"), "u1", NOW);
    db.update(domainName).set({ registrar: "Aruba", siteStatus: "online" }).where(eq(domainName.id, d.id)).run();
    const u = updateDomain(db, d.id, input(ditta.id, "esempio.it", { managedByUs: false, notes: "x" }), new Date("2026-12-07T00:00:00Z"));
    expect(u).toMatchObject({ customerId: ditta.id, managedByUs: false, notes: "x", registrar: "Aruba", siteStatus: "online" });
    expect(u.updatedAt).toEqual(new Date("2026-12-07T00:00:00Z"));
  });

  it("a new name clears what was read for the old one", () => {
    const { db, mario } = setup();
    const d = createDomain(db, input(mario.id, "vecchio.it"), "u1", NOW);
    db.update(domainName).set({ registrar: "Aruba", siteStatus: "online", siteFailures: 2 }).where(eq(domainName.id, d.id)).run();
    db.insert(domainCheck).values({ id: "c1", domainId: d.id, at: NOW, status: "online" }).run();
    const u = updateDomain(db, d.id, input(mario.id, "nuovo.it"), NOW);
    expect(u).toMatchObject({ name: "nuovo.it", registrar: null, siteStatus: null, siteFailures: 0 });
    expect(db.select().from(domainCheck).all()).toHaveLength(0);
  });

  it("refuses a name taken by another domain, not by itself", () => {
    const { db, mario, ditta } = setup();
    createDomain(db, input(ditta.id, "uno.it"), "u1", NOW);
    const due = createDomain(db, input(mario.id, "due.it"), "u1", NOW);
    expect(() => updateDomain(db, due.id, input(mario.id, "uno.it"), NOW)).toThrow("già registrato per il cliente Ditta Srl");
    expect(updateDomain(db, due.id, input(mario.id, "due.it", { notes: "ok" }), NOW).notes).toBe("ok");
    expect(() => updateDomain(db, "missing", input(mario.id, "tre.it"), NOW)).toThrow("Dominio non trovato");
  });

  it("refuses to move a domain to another customer while that customer's services are linked to it", () => {
    const { db, mario, ditta } = setup();
    const d = createDomain(db, input(mario.id, "esempio.it"), "u1", NOW);
    db.insert(service).values({
      id: "s1", customerId: mario.id, domainId: d.id, kind: "hosting", description: "Piano", priceCents: 1000,
      period: "annuale", nextRenewalAt: "2027-01-01", createdById: "u1", createdAt: NOW, updatedAt: NOW,
    }).run();
    expect(() => updateDomain(db, d.id, input(ditta.id, "esempio.it"), NOW)).toThrow("collegato a un servizio");
    db.update(service).set({ domainId: null }).run();
    expect(updateDomain(db, d.id, input(ditta.id, "esempio.it"), NOW).customerId).toBe(ditta.id);
  });

  it("a new monitored address clears the site status and the failure streak", () => {
    const { db, mario } = setup();
    const d = createDomain(db, input(mario.id, "esempio.it"), "u1", NOW);
    db.update(domainName).set({ siteStatus: "offline", siteFailures: 2, siteAlerted: true, sslIssuer: "Vecchio" }).run();
    expect(updateDomain(db, d.id, input(mario.id, "esempio.it", { notes: "x" }), NOW)).toMatchObject({ siteFailures: 2, siteAlerted: true });
    expect(updateDomain(db, d.id, input(mario.id, "esempio.it", { monitorUrl: "https://esempio.it/stato" }), NOW)).toMatchObject({
      siteStatus: null, siteFailures: 0, siteAlerted: false, sslIssuer: null,
    });
  });

  it("delete removes the checks and unlinks the services", () => {
    const { db, mario } = setup();
    const d = createDomain(db, input(mario.id, "esempio.it"), "u1", NOW);
    db.insert(domainCheck).values({ id: "c1", domainId: d.id, at: NOW, status: "online" }).run();
    db.insert(service)
      .values({
        id: "s1",
        customerId: mario.id,
        domainId: d.id,
        kind: "hosting",
        description: "Piano",
        priceCents: 1000,
        period: "annuale",
        nextRenewalAt: "2027-01-01",
        createdById: "u1",
        createdAt: NOW,
        updatedAt: NOW,
      })
      .run();
    deleteDomain(db, d.id);
    expect(getDomain(db, d.id)).toBeNull();
    expect(db.select().from(domainCheck).all()).toHaveLength(0);
    expect(db.select().from(service).where(eq(service.id, "s1")).get()?.domainId).toBeNull();
    deleteDomain(db, d.id); // already gone: no error
  });
});

describe("listDomains", () => {
  function fill() {
    const { db, mario, ditta } = setup();
    const mk = (cid: string, name: string, set: Partial<typeof domainName.$inferInsert> = {}) => {
      const d = createDomain(db, input(cid, name), "u1", NOW);
      db.update(domainName).set(set).where(eq(domainName.id, d.id)).run();
      return d;
    };
    mk(mario.id, "ok.it", { expiresAt: new Date("2027-06-01T00:00:00Z"), siteStatus: "online" });
    mk(mario.id, "scade.it", { expiresAt: new Date("2026-12-20T00:00:00Z"), siteStatus: "online" });
    mk(ditta.id, "giu.it", { expiresAt: new Date("2028-01-01T00:00:00Z"), siteStatus: "offline" });
    mk(ditta.id, "errore.it", { siteStatus: "errore", expiresAtManual: "2026-12-01" });
    mk(ditta.id, "terzi.it", { managedByUs: false, expiresAt: new Date("2027-01-15T00:00:00Z") });
    mk(ditta.id, "spento.it", { monitorEnabled: false, siteStatus: "offline", expiresAtManual: "2027-01-10" });
    return { db, mario, ditta };
  }

  it("puts sites with problems first, then by expiry (none last)", () => {
    const { db } = fill();
    const names = listDomains(db, {}, TODAY).map((d) => d.name);
    // problems: errore.it (2026-12-01), giu.it (2028-01-01); then scade, spento, terzi, ok
    expect(names).toEqual(["errore.it", "giu.it", "scade.it", "spento.it", "terzi.it", "ok.it"]);
  });

  it("uses the effective expiry: manual date alone, and the later of manual and registry", () => {
    const { db, mario } = fill();
    const rows = Object.fromEntries(listDomains(db, {}, TODAY).map((d) => [d.name, d]));
    expect(rows["errore.it"]).toMatchObject({ expiryKey: "2026-12-01", daysLeft: -5 });
    expect(rows["scade.it"]).toMatchObject({ expiryKey: "2026-12-20", daysLeft: 14 });
    // stale manual date earlier than the registry → registry wins
    const d = createDomain(db, input(mario.id, "rinnovato.it", { expiresAtManual: "2026-12-10" }), "u1", NOW);
    db.update(domainName).set({ expiresAt: new Date("2027-12-10T00:00:00Z") }).where(eq(domainName.id, d.id)).run();
    expect(listDomains(db, { q: "rinnovato" }, TODAY)[0]).toMatchObject({ expiryKey: "2027-12-10" });
  });

  it("filters", () => {
    const { db } = fill();
    expect(listDomains(db, { filter: "problemi" }, TODAY).map((d) => d.name)).toEqual(["errore.it", "giu.it"]); // not the unmonitored one
    expect(listDomains(db, { filter: "in_scadenza" }, TODAY).map((d) => d.name)).toEqual(["errore.it", "scade.it", "spento.it", "terzi.it"]);
    expect(listDomains(db, { filter: "non_gestiti" }, TODAY).map((d) => d.name)).toEqual(["terzi.it"]);
    expect(listDomains(db, { filter: "tutti" }, TODAY)).toHaveLength(6);
  });

  it("searches by domain name and by customer", () => {
    const { db, mario } = fill();
    expect(listDomains(db, { q: "scad" }, TODAY).map((d) => d.name)).toEqual(["scade.it"]);
    expect(listDomains(db, { q: "ditta" }, TODAY)).toHaveLength(4);
    expect(listDomains(db, { q: "mario" }, TODAY)).toHaveLength(2);
    expect(listDomains(db, { q: "100%" }, TODAY)).toHaveLength(0);
    expect(listDomains(db, { customerId: mario.id }, TODAY).map((d) => d.name)).toEqual(["scade.it", "ok.it"]);
  });

  it("KPIs over the whole list", () => {
    const { db } = fill();
    expect(domainKpis(listDomains(db, {}, TODAY))).toEqual({ total: 6, problems: 2, expiring: 1, expired: 1 });
  });

  it("getDomain returns customer label and days left", () => {
    const { db } = fill();
    const id = listDomains(db, { q: "giu.it" }, TODAY)[0].id;
    expect(getDomain(db, id, TODAY)).toMatchObject({ customerLabel: "Ditta Srl", customerName: "Luisa Bianchi", daysLeft: 391 });
    expect(getDomain(db, "x")).toBeNull();
  });
});

describe("domainUptime", () => {
  const MIN = 60_000;
  function withChecks(list: { minAgo: number; status: "online" | "errore" | "offline" }[]) {
    const { db, mario } = setup();
    const d = createDomain(db, input(mario.id, "esempio.it"), "u1", NOW);
    list.forEach((c, i) =>
      db.insert(domainCheck).values({ id: `c${i}`, domainId: d.id, at: new Date(NOW.getTime() - c.minAgo * MIN), status: c.status }).run(),
    );
    return { db, id: d.id };
  }

  it("has no data without checks", () => {
    const { db, id } = withChecks([]);
    const u = domainUptime(db, id, NOW);
    expect(u).toMatchObject({ pct24h: null, pct7d: null, pct30d: null });
    expect(u.bars).toHaveLength(48);
    expect(u.bars.every((b) => b.status === null)).toBe(true);
  });

  it("builds 48 half-hour bars with the worst status and percentages per window", () => {
    const { db, id } = withChecks([
      { minAgo: 5, status: "online" },
      { minAgo: 10, status: "offline" }, // same bar as the previous one: worst wins
      { minAgo: 40, status: "errore" },
      { minAgo: 70, status: "online" },
      { minAgo: 60 * 24 + 10, status: "online" }, // outside 24 h, inside 7 d
      { minAgo: 3 * 24 * 60, status: "offline" }, // 3 days ago
      { minAgo: 20 * 24 * 60, status: "online" }, // 20 days ago
    ]);
    const u = domainUptime(db, id, NOW);
    expect(u.bars[47].status).toBe("offline"); // last 30 min: 5 and 10 minutes ago
    expect(u.bars[46].status).toBe("errore"); // 30–60 min ago
    expect(u.bars[45].status).toBe("online"); // 60–90 min ago
    expect(u.bars[44].status).toBeNull();
    expect(u.bars[47].start).toEqual(new Date(NOW.getTime() - 30 * MIN));
    expect(u.bars[0].start).toEqual(new Date(NOW.getTime() - 24 * 60 * MIN));
    expect(u.pct24h).toBe(50); // 2 online of 4
    expect(u.pct7d).toBe(50); // 3 online of 6
    expect(u.pct30d).toBeCloseTo(57.1, 1); // 4 of 7
  });
});

describe("global search", () => {
  it("finds domains by name, also in Unicode form, without touching the other groups", () => {
    const { db, mario, ditta } = setup();
    createDomain(db, input(mario.id, "esempio.it"), "u1", NOW);
    createDomain(db, input(ditta.id, "perché.it"), "u1", NOW);
    const r = searchAll(db, "esemp");
    expect(r.domains).toEqual([{ id: expect.any(String), name: "esempio.it", customer: "Mario Rossi" }]);
    expect(r.jobs).toEqual([]);
    expect(searchAll(db, "perché.it").domains?.map((d) => d.customer)).toEqual(["Ditta Srl"]);
    expect(searchAll(db, "https://www.esempio.it/x").domains).toHaveLength(1);
    expect(searchAll(db, "mario").customers).toHaveLength(1);
    expect(searchAll(db, "mario").domains).toEqual([]);
    expect(searchAll(db, "")).toEqual({ jobs: [], customers: [] });
    expect(searchAll(db, "esempio", { openOnly: true }).domains).toBeUndefined();
  });
});

describe("small helpers", () => {
  it("relativeTime", () => {
    const at = (min: number) => new Date(NOW.getTime() - min * 60_000);
    expect(relativeTime(at(0), NOW)).toBe("adesso");
    expect(relativeTime(at(3), NOW)).toBe("3 min fa");
    expect(relativeTime(at(60), NOW)).toBe("1 ora fa");
    expect(relativeTime(at(5 * 60), NOW)).toBe("5 ore fa");
    expect(relativeTime(at(3 * 24 * 60), NOW)).toBe("3 giorni fa");
    expect(relativeTime(new Date(NOW.getTime() + 60_000), NOW)).toBe("adesso");
  });

  it("eppStatusLabel", () => {
    expect(eppStatusLabel("clientTransferProhibited")).toBe("Trasferimento bloccato");
    expect(eppStatusLabel("client transfer prohibited")).toBe("Trasferimento bloccato");
    expect(eppStatusLabel("somethingNew")).toBe("somethingNew");
  });
});


describe("domain without customer", () => {
  it("is saved with an empty or null customer, and the reminder is forced off", () => {
    const { db } = setup();
    const a = createDomain(db, input("", "a.it", { reminderEnabled: true, renewalPriceCents: 1500 }), "u1", NOW);
    const b = createDomain(db, { name: "b.it" }, "u1", NOW);
    const c = createDomain(db, input(null, "c.it"), "u1", NOW);
    for (const d of [a, b, c]) expect(d).toMatchObject({ customerId: null, reminderEnabled: false, managedByUs: true });
    expect(a.renewalPriceCents).toBe(1500);
  });

  it("a customer can be linked later (reminder back on when asked) and removed again", () => {
    const { db, mario } = setup();
    const d = createDomain(db, input(null, "esempio.it"), "u1", NOW);
    const linked = updateDomain(db, d.id, input(mario.id, "esempio.it", { reminderEnabled: true }), NOW);
    expect(linked).toMatchObject({ customerId: mario.id, reminderEnabled: true });
    expect(getDomain(db, d.id, TODAY)).toMatchObject({ customerId: mario.id, customerLabel: "Mario Rossi" });
    const unlinked = updateDomain(db, d.id, input("", "esempio.it", { reminderEnabled: true }), NOW);
    expect(unlinked).toMatchObject({ customerId: null, reminderEnabled: false });
  });

  it("removing the customer is refused while services of that customer are linked", () => {
    const { db, mario } = setup();
    const d = createDomain(db, input(mario.id, "esempio.it"), "u1", NOW);
    db.insert(service).values({
      id: "s1", customerId: mario.id, domainId: d.id, kind: "hosting", description: "Piano", priceCents: 1000,
      period: "annuale", nextRenewalAt: "2027-01-01", createdById: "u1", createdAt: NOW, updatedAt: NOW,
    }).run();
    expect(() => updateDomain(db, d.id, input(null, "esempio.it"), NOW)).toThrow("collegato a un servizio");
  });

  it("shows in the list, detail and search with no customer", () => {
    const { db, mario } = setup();
    const d = createDomain(db, input(null, "orfano.it"), "u1", NOW);
    createDomain(db, input(mario.id, "mario.it"), "u1", NOW);
    expect(getDomain(db, d.id, TODAY)).toMatchObject({ customerId: null, customerName: null, customerLabel: null });
    expect(listDomains(db, {}, TODAY).map((r) => [r.name, r.customerLabel])).toEqual([
      ["mario.it", "Mario Rossi"],
      ["orfano.it", null],
    ]);
    expect(listDomains(db, { q: "orfano" }, TODAY).map((r) => r.name)).toEqual(["orfano.it"]);
    expect(listDomains(db, { q: "Rossi" }, TODAY).map((r) => r.name)).toEqual(["mario.it"]);
    expect(listDomains(db, { customerId: mario.id }, TODAY).map((r) => r.name)).toEqual(["mario.it"]);
    expect(searchAll(db, "orfano").domains).toEqual([{ id: d.id, name: "orfano.it", customer: null }]);
  });

  it("a duplicate of a domain without customer says so", () => {
    const { db, mario } = setup();
    createDomain(db, input(null, "esempio.it"), "u1", NOW);
    expect(() => createDomain(db, input(mario.id, "esempio.it"), "u1", NOW)).toThrow("Il dominio esempio.it è già registrato, senza cliente");
  });

  it("a renewal cannot be recorded without a customer, nor linked to a customer's service", () => {
    const { db, mario } = setup();
    const d = createDomain(db, input(null, "esempio.it", { expiresAtManual: "2027-01-31" }), "u1", NOW);
    expect(() => markDomainRenewed(db, d.id, "u1", { paid: null }, NOW)).toThrow("non è collegato a nessun cliente");
    expect(db.select().from(renewalLog).all()).toEqual([]);
    expect(getDomain(db, d.id)?.expiresAtManual).toBe("2027-01-31");
    const svc = { kind: "hosting", description: "Piano", priceCents: 1000, period: "annuale", nextRenewalAt: "2027-01-01", domainId: d.id } as const;
    expect(() => createService(db, mario.id, svc, "u1", NOW)).toThrow("non appartiene a questo cliente");
  });

  it("is deleted like any other domain", () => {
    const { db } = setup();
    const d = createDomain(db, input(null, "esempio.it"), "u1", NOW);
    deleteDomain(db, d.id);
    expect(getDomain(db, d.id)).toBeNull();
  });
});
