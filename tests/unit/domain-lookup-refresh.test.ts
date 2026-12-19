import { eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";
import { domainName, renewalLog } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import { refreshDomainWhois, refreshDueWhois, type DomainRow } from "@/server/domain-lookup";
import { createTestDb } from "../helpers/db";

const now = new Date("2026-05-01T22:30:00Z");
const noData = async () => { throw new Error("ENODATA"); };
const resolver = {
  resolveNs: async () => ["ns1.example.it"],
  resolve4: async () => ["192.0.2.1"],
  resolve6: noData,
  resolveMx: noData,
};
const fetch = vi.fn(async () => Response.json({ services: [] }));
const found = (expiry: string) => `Domain: example.it
Status: ok
Registrar: Example
Created: 2011-01-02T10:00:00Z
Expire Date: ${expiry}
Name Server: ns1.technorail.com
`;

function setup() {
  const db = createTestDb();
  const client = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567" });
  const add = (id: string, values: Partial<DomainRow> = {}) => db.insert(domainName).values({
    id, name: `${id}.it`, customerId: client.id, createdById: "operator",
    createdAt: now, updatedAt: now, ...values,
  }).returning().get();
  return { db, add, client };
}

afterEach(() => vi.unstubAllEnvs());

it("saves all successful fields and logs a later registry expiry once, on Rome days", async () => {
  const { db, add, client } = setup();
  const old = add("example", {
    expiresAt: new Date("2026-05-10T22:00:00Z"),
    expiresAtManual: "2028-05-11",
    renewalPriceCents: 1590,
    whoisError: "Errore precedente",
  });
  const deps = { now: () => now, fetch, resolver, whoisQuery: async () => found("2027-05-10T22:00:00Z") };
  const result = await refreshDomainWhois(db, old.id, deps);
  expect(result).toMatchObject({
    registrar: "Example",
    registeredAt: new Date("2011-01-02T10:00:00Z"),
    expiresAt: new Date("2027-05-10T22:00:00Z"),
    expiresAtManual: "2028-05-11",
    nameservers: ["ns1.example.it"],
    dnsProvider: "example.it",
    dns: { a: ["192.0.2.1"] },
    whoisStatus: ["ok"],
    whoisSource: "whois",
    whoisCheckedAt: now,
    whoisError: null,
  });
  await refreshDomainWhois(db, old.id, deps);
  expect(db.select().from(renewalLog).all()).toMatchObject([{
    itemKind: "dominio", itemId: old.id, customerId: client.id, byUserId: null,
    fromDate: "2026-05-11", toDate: "2027-05-11", amountCents: 1590, at: now,
  }]);
});

it("reads a domain without customer: the later expiry is saved, with no renewal log row", async () => {
  const { db, add } = setup();
  const { id } = add("example", { customerId: null, expiresAt: new Date("2026-05-10T22:00:00Z") });
  const result = await refreshDomainWhois(db, id, { now: () => now, fetch, resolver, whoisQuery: async () => found("2027-05-10T22:00:00Z") });
  expect(result).toMatchObject({ customerId: null, expiresAt: new Date("2027-05-10T22:00:00Z"), whoisError: null });
  expect(db.select().from(renewalLog).all()).toEqual([]);
});

it("does not log the first expiry or a change within the same Rome day", async () => {
  const { db, add } = setup();
  const { id } = add("example");
  const deps = { now: () => now, fetch, resolver };
  await refreshDomainWhois(db, id, { ...deps, whoisQuery: async () => found("2027-05-10T00:00:00Z") });
  await refreshDomainWhois(db, id, { ...deps, whoisQuery: async () => found("2027-05-10T21:59:59Z") });
  expect(db.select().from(renewalLog).all()).toEqual([]);
});

it("preserves good registry fields and updates only available DNS when WHOIS fails", async () => {
  const { db, add } = setup();
  const previous = add("example", {
    expiresAt: new Date("2027-05-10T00:00:00Z"),
    registrar: "Old registrar",
    whoisSource: "rdap",
    whoisStatus: ["active"],
    nameservers: ["ns1.technorail.com"],
    dnsProvider: "Aruba",
    dns: { a: ["192.0.2.10"], aaaa: ["2001:db8::1"] },
  });
  const result = await refreshDomainWhois(db, previous.id, {
    now: () => now, fetch, resolver, whoisQuery: async () => "Status: AVAILABLE",
  });
  expect(result).toEqual({
    ...previous,
    nameservers: ["ns1.example.it"], dnsProvider: "example.it", dns: { a: ["192.0.2.1"], aaaa: ["2001:db8::1"] },
    whoisCheckedAt: now, whoisError: "Dominio non registrato: risulta libero",
  });
  expect(db.select().from(renewalLog).all()).toEqual([]);
});

it("records the disabled lookup without touching stored results or invoking dependencies", async () => {
  vi.stubEnv("DOMAIN_LOOKUP", "off");
  const { db, add } = setup();
  const previous = add("example", { registrar: "Manual", whoisSource: "manuale" });
  const resolveNs = vi.fn(noData);
  const whoisQuery = vi.fn(noData);
  const disabledFetch = vi.fn(noData);
  const result = await refreshDomainWhois(db, previous.id, {
    now: () => now, fetch: disabledFetch, resolver: { ...resolver, resolveNs }, whoisQuery,
  });
  expect(result).toEqual({ ...previous, whoisCheckedAt: now, whoisError: "Ricerca WHOIS disattivata" });
  expect(disabledFetch).not.toHaveBeenCalled();
  expect(resolveNs).not.toHaveBeenCalled();
  expect(whoisQuery).not.toHaveBeenCalled();
});

it("returns null if the domain was deleted during the lookup", async () => {
  const { db, add } = setup();
  const { id } = add("example");
  const result = await refreshDomainWhois(db, id, {
    now: () => now, fetch, resolver,
    whoisQuery: async () => {
      db.delete(domainName).where(eq(domainName.id, id)).run();
      return found("2027-05-10");
    },
  });
  expect(result).toBeNull();
  expect(db.select().from(renewalLog).all()).toEqual([]);
});

it("ignores an older lookup if a newer one already saved its result", async () => {
  const { db, add } = setup();
  const { id } = add("example", { expiresAt: new Date("2026-05-10") });
  const older = Promise.withResolvers<string>();
  const first = refreshDomainWhois(db, id, { now: () => now, fetch, resolver, whoisQuery: () => older.promise });
  const latest = new Date(now.getTime() + 1000);
  await refreshDomainWhois(db, id, {
    now: () => latest, fetch, resolver, whoisQuery: async () => found("2027-05-10"),
  });
  older.resolve(found("2026-05-10"));
  expect(await first).toMatchObject({ expiresAt: new Date("2027-05-10"), whoisCheckedAt: latest });
  expect(db.select().from(renewalLog).all()).toHaveLength(1);
});

it("refreshes the oldest due rows first, using effective Rome expiry, retry windows, limit and pause", async () => {
  const { db, add } = setup();
  const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
  add("never");
  add("weekly-due", { whoisCheckedAt: hoursAgo(168) });
  add("weekly-fresh", { whoisCheckedAt: hoursAgo(167) });
  add("day-due", { whoisCheckedAt: hoursAgo(24), expiresAt: new Date("2026-06-16T00:00:00Z") });
  add("day-fresh", { whoisCheckedAt: hoursAgo(23), expiresAt: new Date("2026-04-01T00:00:00Z") });
  add("manual-wins", { whoisCheckedAt: hoursAgo(24), expiresAt: new Date("2026-04-01"), expiresAtManual: "2027-05-10" });
  add("failed-due", { whoisCheckedAt: hoursAgo(6), whoisError: "Timeout" });
  add("failed-fresh", { whoisCheckedAt: hoursAgo(5), whoisError: "Timeout" });
  const events: string[] = [];
  const deps = {
    now: () => now, fetch, resolver,
    whoisQuery: async (_server: string, query: string) => {
      events.push(query);
      return found("2027-05-10");
    },
    sleep: async (ms: number) => { events.push(`sleep:${ms}`); },
  };
  expect(await refreshDueWhois(db, deps, 3)).toBe(3);
  expect(events).toEqual(["never.it", "sleep:1500", "weekly-due.it", "sleep:1500", "day-due.it"]);
  events.length = 0;
  expect(await refreshDueWhois(db, deps)).toBe(1);
  expect(events).toEqual(["failed-due.it"]);
});

it("a reply without expiry keeps the known one and asks for an early retry", async () => {
  const { db, add } = setup();
  const known = new Date("2027-05-10T22:00:00Z");
  const { id } = add("example", { expiresAt: known, registrar: "Example" });
  const thin = `Domain: example.it
Status: ok
Created: 2011-01-02T10:00:00Z
Name Server: ns1.technorail.com
`;
  const result = await refreshDomainWhois(db, id, { now: () => now, fetch, resolver, whoisQuery: async () => thin });
  expect(result).toMatchObject({ expiresAt: known, registrar: "Example", whoisError: expect.stringContaining("scadenza") });
});
