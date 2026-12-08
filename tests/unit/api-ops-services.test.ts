import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { domainName, renewalLog, service, user } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import { createService, type ServiceInput } from "@/server/services";
import { API_NOW, setupApi } from "../helpers/api";
import { denylistViolations, expectNoDenylisted } from "../helpers/api-denylist";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const input = (o: Partial<ServiceInput> = {}): ServiceInput => ({
  kind: "hosting",
  description: "Hosting Pro",
  provider: "Aruba",
  priceCents: 12000,
  costCents: 7000,
  period: "annuale",
  startedAt: "2026-03-12",
  nextRenewalAt: "2027-03-12",
  notes: "piano pro",
  ...o,
});

function fixture(scopes: string[] = ["services:read", "services:write"]) {
  const api = setupApi({ scopes });
  const { db } = api;
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user", createdAt: API_NOW, updatedAt: API_NOW }).run();
  const c = createCustomer(db, { name: "Mario Rossi", email: "mario@rossi.it" }, API_NOW);
  const other = createCustomer(db, { name: "Luisa Bianchi", phone: "3331112222" }, API_NOW);
  const s = createService(db, c.id, input(), "u1", API_NOW);
  return { api, db, c, other, s };
}

describe("customers.services.list", () => {
  it("lists every service of the customer, cancelled included, by next renewal", async () => {
    const { api, db, c, s, other } = fixture();
    const later = createService(db, c.id, input({ description: "Backup", kind: "backup", nextRenewalAt: "2027-09-01" }), "u1", API_NOW);
    createService(db, other.id, input({ description: "Di un altro" }), "u1", API_NOW);
    db.update(service).set({ cancelledAt: API_NOW }).where(eq(service.id, later.id)).run();
    const r = await api.call(`/customers/${c.id}/services`);
    expect(r.status).toBe(200);
    expect(r.body.items.map((x: { id: string }) => x.id)).toEqual([s.id, later.id]);
    expect(r.body.items[0]).toEqual({
      id: s.id,
      customerId: c.id,
      domainId: null,
      kind: "hosting",
      description: "Hosting Pro",
      provider: "Aruba",
      priceCents: 12000,
      costCents: 7000,
      period: "annuale",
      startedAt: "2026-03-12",
      nextRenewalAt: "2027-03-12",
      autoRenew: true,
      reminderEnabled: true,
      cancelledAt: null,
      notes: "piano pro",
      createdAt: API_NOW.toISOString(),
      updatedAt: API_NOW.toISOString(),
    });
    expect(r.body.items[1].cancelledAt).toBe(API_NOW.toISOString());
    expectNoDenylisted(r.body);
  });

  it("404 for an unknown customer; 403 without services:read", async () => {
    const { api, c } = fixture();
    expect((await api.call("/customers/nope/services")).status).toBe(404);
    const w = api.addKey(["services:write"]);
    expect((await api.call(`/customers/${c.id}/services`, { key: w.plaintext })).status).toBe(403);
  });
});

describe("customers.services.create", () => {
  const body = { kind: "hosting", description: "Hosting Nuovo", priceCents: 9900, period: "annuale", nextRenewalAt: "2027-06-01" };

  it("creates a service: 201, defaults, ETag, createdById is the service account", async () => {
    const { api, db, c } = fixture();
    const r = await api.call(`/customers/${c.id}/services`, { method: "POST", body });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ customerId: c.id, description: "Hosting Nuovo", autoRenew: true, reminderEnabled: true, costCents: null, cancelledAt: null });
    expect(r.headers.get("etag")).toMatch(/^"/);
    expect(db.select().from(service).where(eq(service.id, r.body.id)).get()!.createdById).toBe(api.account.id);
  });

  it("a domain of the same customer links; one of another customer is a 422", async () => {
    const { api, db, c, other } = fixture();
    const own = crypto.randomUUID();
    const foreign = crypto.randomUUID();
    db.insert(domainName).values({ id: own, customerId: c.id, name: "rossi.it", createdById: "u1", createdAt: API_NOW, updatedAt: API_NOW }).run();
    db.insert(domainName).values({ id: foreign, customerId: other.id, name: "bianchi.it", createdById: "u1", createdAt: API_NOW, updatedAt: API_NOW }).run();
    const ok = await api.call(`/customers/${c.id}/services`, { method: "POST", body: { ...body, domainId: own } });
    expect(ok.status).toBe(201);
    expect(ok.body.domainId).toBe(own);
    const bad = await api.call(`/customers/${c.id}/services`, { method: "POST", body: { ...body, domainId: foreign } });
    expect(bad.status).toBe(422);
    expect(bad.body.error.fields.domainId).toBeDefined();
  });

  it("404 for an unknown customer; 422 for bad amounts, dates and unknown fields", async () => {
    const { api, c } = fixture();
    expect((await api.call("/customers/nope/services", { method: "POST", body })).status).toBe(404);
    for (const bad of [{ priceCents: -1 }, { priceCents: 1.5 }, { nextRenewalAt: "2027-02-30" }, { nextRenewalAt: "domani" }, { period: "settimanale" }, { createdById: "x" }]) {
      const r = await api.call(`/customers/${c.id}/services`, { method: "POST", body: { ...body, ...bad } });
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
  });

  it("an idempotent retry returns the same service and creates one row", async () => {
    const { api, db, c } = fixture();
    const first = await api.call(`/customers/${c.id}/services`, { method: "POST", body, idempotencyKey: "same-key-0001" });
    const again = await api.call(`/customers/${c.id}/services`, { method: "POST", body, idempotencyKey: "same-key-0001" });
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(again.body.id).toBe(first.body.id);
    expect(db.select().from(service).where(eq(service.customerId, c.id)).all()).toHaveLength(2);
  });
});

describe("services.update", () => {
  it("428 without If-Match, 412 with a stale one, 200 with the ETag of the service", async () => {
    const { api, db, c, s } = fixture();
    const created = await api.call(`/customers/${c.id}/services`, {
      method: "POST",
      body: { kind: "ssl", description: "SSL", priceCents: 1000, period: "annuale", nextRenewalAt: "2027-01-01" },
    });
    const etag = created.headers.get("etag")!;
    const none = await api.call(`/services/${created.body.id}`, { method: "PATCH", body: { priceCents: 1500 } });
    expect(none.status).toBe(428);
    const stale = await api.call(`/services/${created.body.id}`, { method: "PATCH", body: { priceCents: 1500 }, ifMatch: '"vecchio"' });
    expect(stale.status).toBe(412);
    expect(db.select().from(service).where(eq(service.id, created.body.id)).get()!.priceCents).toBe(1000);
    const ok = await api.call(`/services/${created.body.id}`, { method: "PATCH", body: { priceCents: 1500, notes: "aggiornato" }, ifMatch: etag });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ priceCents: 1500, notes: "aggiornato", description: "SSL", nextRenewalAt: "2027-01-01" });
    expect(ok.headers.get("etag")).not.toBe(etag);
    expect(s.id).not.toBe(created.body.id);
  });

  it("null clears an optional field; an empty body, an unknown field and a bad date are 422; an unknown id is 404", async () => {
    const { api, c } = fixture();
    const created = await api.call(`/customers/${c.id}/services`, {
      method: "POST",
      body: { kind: "ssl", description: "SSL", provider: "Sectigo", costCents: 300, priceCents: 1000, period: "annuale", nextRenewalAt: "2027-01-01" },
    });
    let etag = created.headers.get("etag")!;
    const cleared = await api.call(`/services/${created.body.id}`, { method: "PATCH", body: { provider: null, costCents: null }, ifMatch: etag });
    expect(cleared.body).toMatchObject({ provider: null, costCents: null });
    etag = cleared.headers.get("etag")!;
    for (const bad of [{}, { nope: 1 }, { nextRenewalAt: "2027-13-01" }, { description: "" }]) {
      const r = await api.call(`/services/${created.body.id}`, { method: "PATCH", body: bad, ifMatch: etag });
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
    expect((await api.call("/services/nope", { method: "PATCH", body: { notes: "x" }, ifMatch: etag })).status).toBe(404);
  });
});

describe("renew, cancel, reactivate", () => {
  async function created(api: ReturnType<typeof fixture>["api"], customerId: string, o: Record<string, unknown> = {}) {
    const r = await api.call(`/customers/${customerId}/services`, {
      method: "POST",
      body: { kind: "hosting", description: "Hosting", priceCents: 12000, period: "annuale", startedAt: "2026-03-12", nextRenewalAt: "2027-03-12", ...o },
    });
    return { id: r.body.id as string, etag: r.headers.get("etag")! };
  }

  it("renew moves the date one period ahead, logs it with the service account and returns the new ETag", async () => {
    const { api, db, c } = fixture();
    const s = await created(api, c.id);
    const r = await api.call(`/services/${s.id}/renew`, { method: "POST", ifMatch: s.etag });
    expect(r.status).toBe(200);
    expect(r.body.nextRenewalAt).toBe("2028-03-12");
    expect(r.headers.get("etag")).not.toBe(s.etag);
    const log = db.select().from(renewalLog).where(eq(renewalLog.itemId, s.id)).all();
    expect(log).toEqual([expect.objectContaining({ fromDate: "2027-03-12", toDate: "2028-03-12", amountCents: 12000, byUserId: api.account.id })]);
  });

  it("DOUBLE RENEW: the second renewal with the old ETag is 412 and renews nothing", async () => {
    const { api, db, c } = fixture();
    const s = await created(api, c.id);
    const first = await api.call(`/services/${s.id}/renew`, { method: "POST", ifMatch: s.etag });
    expect(first.status).toBe(200);
    // a new Idempotency-Key (a genuinely new attempt, not a retry) with the ETag of before the renewal
    const second = await api.call(`/services/${s.id}/renew`, { method: "POST", ifMatch: s.etag });
    expect(second.status).toBe(412);
    expect(second.body.error.code).toBe("precondition_failed");
    expect(db.select().from(service).where(eq(service.id, s.id)).get()!.nextRenewalAt).toBe("2028-03-12");
    expect(db.select().from(renewalLog).where(eq(renewalLog.itemId, s.id)).all()).toHaveLength(1);
    // a retry of the FIRST request (same Idempotency-Key) replays the first answer, still one renewal
    const fresh = await created(api, c.id, { description: "Altro" });
    const a = await api.call(`/services/${fresh.id}/renew`, { method: "POST", ifMatch: fresh.etag, idempotencyKey: "renew-once-001" });
    const b = await api.call(`/services/${fresh.id}/renew`, { method: "POST", ifMatch: fresh.etag, idempotencyKey: "renew-once-001" });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.headers.get("idempotent-replayed")).toBe("true");
    expect(db.select().from(renewalLog).where(eq(renewalLog.itemId, fresh.id)).all()).toHaveLength(1);
    // with the new ETag a second renewal is a deliberate one and works
    const third = await api.call(`/services/${s.id}/renew`, { method: "POST", ifMatch: first.headers.get("etag")! });
    expect(third.status).toBe(200);
    expect(third.body.nextRenewalAt).toBe("2029-03-12");
  });

  it("a 412 frees the Idempotency-Key: the retry with the new ETag is not replayed as 412", async () => {
    const { api, c } = fixture();
    const s = await created(api, c.id);
    const stale = await api.call(`/services/${s.id}/renew`, { method: "POST", ifMatch: '"vecchio"', idempotencyKey: "retry-after-412" });
    expect(stale.status).toBe(412);
    const ok = await api.call(`/services/${s.id}/renew`, { method: "POST", ifMatch: s.etag, idempotencyKey: "retry-after-412" });
    expect(ok.status).toBe(200);
  });

  it("428 without If-Match; 404 for an unknown id; a cancelled service cannot be renewed (409)", async () => {
    const { api, c } = fixture();
    const s = await created(api, c.id);
    expect((await api.call(`/services/${s.id}/renew`, { method: "POST" })).status).toBe(428);
    expect((await api.call("/services/nope/renew", { method: "POST", ifMatch: '"x"' })).status).toBe(404);
    const cancelled = await api.call(`/services/${s.id}/cancel`, { method: "POST", ifMatch: s.etag });
    expect(cancelled.status).toBe(200);
    const renew = await api.call(`/services/${s.id}/renew`, { method: "POST", ifMatch: cancelled.headers.get("etag")! });
    expect(renew.status).toBe(409);
    expect(renew.body.error.code).toBe("conflict");
  });

  it("cancel then reactivate: dates kept, nothing deleted, ETag chain enforced, wrong state is 409", async () => {
    const { api, db, c } = fixture();
    const s = await created(api, c.id);
    const notCancelled = await api.call(`/services/${s.id}/reactivate`, { method: "POST", ifMatch: s.etag });
    expect(notCancelled.status).toBe(409);
    const cancelled = await api.call(`/services/${s.id}/cancel`, { method: "POST", ifMatch: s.etag });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.cancelledAt).toBe(API_NOW.toISOString());
    expect(cancelled.body.nextRenewalAt).toBe("2027-03-12");
    // the old ETag no longer works
    expect((await api.call(`/services/${s.id}/cancel`, { method: "POST", ifMatch: s.etag })).status).toBe(412);
    const twice = await api.call(`/services/${s.id}/cancel`, { method: "POST", ifMatch: cancelled.headers.get("etag")! });
    expect(twice.status).toBe(409);
    const back = await api.call(`/services/${s.id}/reactivate`, { method: "POST", ifMatch: cancelled.headers.get("etag")! });
    expect(back.status).toBe(200);
    expect(back.body.cancelledAt).toBeNull();
    expect(db.select().from(service).where(eq(service.id, s.id)).get()).toMatchObject({ cancelledAt: null, nextRenewalAt: "2027-03-12" });
    expect((await api.call(`/services/${s.id}/reactivate`, { method: "POST", ifMatch: cancelled.headers.get("etag")! })).status).toBe(412);
  });

  it("every write needs services:write and every body field stays out of the URL: 403 for a read-only key", async () => {
    const { api, s } = fixture();
    const ro = api.addKey(["services:read"]);
    for (const p of ["renew", "cancel", "reactivate"]) {
      const r = await api.call(`/services/${s.id}/${p}`, { method: "POST", ifMatch: '"x"', key: ro.plaintext });
      expect(r.status).toBe(403);
      expect(r.body.error.missingScopes).toEqual(["services:write"]);
    }
  });

  it("the answers pass the denylist", async () => {
    const { api, c } = fixture();
    const s = await created(api, c.id);
    const r = await api.call(`/services/${s.id}/renew`, { method: "POST", ifMatch: s.etag });
    expect(denylistViolations(r.body)).toEqual([]);
  });
});

describe("renewals.list", () => {
  it("lists active services due within the window, overdue ones too, by date; not cancelled, not later", async () => {
    const { api, db, c } = fixture();
    const soon = createService(db, c.id, input({ description: "Tra poco", nextRenewalAt: "2027-01-15" }), "u1", API_NOW);
    const overdue = createService(db, c.id, input({ description: "Scaduto", nextRenewalAt: "2026-11-01" }), "u1", API_NOW);
    const cancelled = createService(db, c.id, input({ description: "Cessato", nextRenewalAt: "2027-01-10" }), "u1", API_NOW);
    db.update(service).set({ cancelledAt: API_NOW }).where(eq(service.id, cancelled.id)).run();
    const r = await api.call("/renewals", { query: { withinDays: "60" } });
    expect(r.status).toBe(200);
    expect(r.body.asOf).toBe("2026-12-08");
    expect(r.body.withinDays).toBe(60);
    expect(r.body.items.map((x: { id: string }) => x.id)).toEqual([overdue.id, soon.id]);
    expect(r.body.items[1]).toEqual({
      kind: "servizio",
      id: soon.id,
      customerId: c.id,
      label: "Tra poco",
      dueDate: "2027-01-15",
      amountCents: 12000,
      period: "annuale",
      serviceKind: "hosting",
      reminderEnabled: true,
      autoRenew: true,
    });
    expect(JSON.stringify(r.body)).not.toContain("mario@rossi.it"); // the customer email is a contact field
    expect(JSON.stringify(r.body)).not.toContain("Mario Rossi"); // nor the customer's name without customers:read
    const named = api.addKey(["services:read", "customers:read"]);
    const withName = await api.call("/renewals", { query: { withinDays: "60" }, key: named.plaintext });
    expect(withName.body.items[1]).toMatchObject({ id: soon.id, customerLabel: "Mario Rossi" });
    expect(JSON.stringify(withName.body)).not.toContain("mario@rossi.it");
    const wide = await api.call("/renewals", { query: { withinDays: "365" } });
    expect(wide.body.items.length).toBeGreaterThan(r.body.items.length);
    expectNoDenylisted(r.body);
  });

  it("domains appear only with domains:read; the default window is 60 days; bad windows are 422", async () => {
    const { api, db, c } = fixture();
    const d = crypto.randomUUID();
    db.insert(domainName).values({ id: d, customerId: c.id, name: "rossi.it", expiresAtManual: "2027-01-20", renewalPriceCents: 1500, createdById: "u1", createdAt: API_NOW, updatedAt: API_NOW }).run();
    const without = await api.call("/renewals");
    expect(without.body.withinDays).toBe(60);
    expect(without.body.items.some((x: { kind: string }) => x.kind === "dominio")).toBe(false);
    const withDomains = api.addKey(["services:read", "domains:read"]);
    const r = await api.call("/renewals", { key: withDomains.plaintext });
    expect(r.body.items).toContainEqual(expect.objectContaining({ kind: "dominio", id: d, dueDate: "2027-01-20", amountCents: 1500, label: "Dominio rossi.it", serviceKind: null }));
    for (const bad of ["-1", "366", "abc", "1.5"]) expect((await api.call("/renewals", { query: { withinDays: bad } })).status, bad).toBe(422);
  });
});
