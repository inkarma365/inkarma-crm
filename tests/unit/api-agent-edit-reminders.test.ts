import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { domainName, service, user } from "@/db/schema";
import { toServiceDto } from "@/server/api/dto/services";
import { etagOf } from "@/server/api/etag";
import { createCustomer } from "@/server/customers";
import { createDomain } from "@/server/domains";
import { createService } from "@/server/services";
import { API_NOW, setupApi } from "../helpers/api";

vi.mock("@/server/domain-lookup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/domain-lookup")>()),
  refreshDomainWhois: vi.fn(async () => null),
}));
vi.mock("@/server/uptime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/uptime")>()),
  checkDomainNow: vi.fn(async () => null),
}));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

function fixture() {
  const api = setupApi({ scopes: ["services:write", "domains:write"] });
  const { db } = api;
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user", createdAt: API_NOW, updatedAt: API_NOW }).run();
  const c = createCustomer(db, { name: "Mario Rossi", email: "mario@rossi.it" }, API_NOW);
  const s = createService(db, c.id, { kind: "hosting", description: "Hosting", priceCents: 100, period: "annuale", nextRenewalAt: "2027-03-01" }, "u1", API_NOW);
  const d = createDomain(db, { name: "rossi.it", customerId: c.id, monitorUrl: "", expiresAtManual: "2027-01-15" }, "u1", API_NOW);
  return { api, db, c, s, d };
}

describe("agent writes suspend the renewal reminders", () => {
  it("service: a person's row has no flag; an API create and an API patch set it", async () => {
    const { api, db, c, s } = fixture();
    expect(s.agentEditedAt).toBeNull();
    const created = await api.call(`/customers/${c.id}/services`, {
      method: "POST",
      body: { kind: "ssl", description: "SSL", priceCents: 1000, period: "annuale", nextRenewalAt: "2027-01-01" },
    });
    expect(created.status).toBe(201);
    expect(db.select().from(service).where(eq(service.id, created.body.id)).get()!.agentEditedAt).toEqual(API_NOW);
    const patched = await api.call(`/services/${s.id}`, { method: "PATCH", body: { notes: "x" }, ifMatch: etagOf(toServiceDto(s)) });
    expect(patched.status).toBe(200);
    expect(db.select().from(service).where(eq(service.id, s.id)).get()!.agentEditedAt).toEqual(API_NOW);
  });

  it("domain: an API create and an API patch set it", async () => {
    const { api, db, c, d } = fixture();
    const created = await api.call("/domains", { method: "POST", body: { name: "nuovo.it", customerId: c.id } });
    expect(created.status).toBe(201);
    expect(db.select().from(domainName).where(eq(domainName.id, created.body.id)).get()!.agentEditedAt).toEqual(API_NOW);
    expect(db.select().from(domainName).where(eq(domainName.id, d.id)).get()!.agentEditedAt).toBeNull();
    const key = api.addKey(["domains:read"]).plaintext;
    const tag = (await api.call(`/domains/${d.id}`, { key })).headers.get("etag")!;
    const patched = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { renewalPriceCents: 9900 }, ifMatch: tag });
    expect(patched.status).toBe(200);
    expect(db.select().from(domainName).where(eq(domainName.id, d.id)).get()!.agentEditedAt).toEqual(API_NOW);
    await new Promise((r) => setTimeout(r, 10));
  });

  it("service: an API renew and an API reactivate set it", async () => {
    const { api, db, s } = fixture();
    const renewed = await api.call(`/services/${s.id}/renew`, { method: "POST", ifMatch: etagOf(toServiceDto(s)) });
    expect(renewed.status).toBe(200);
    expect(db.select().from(service).where(eq(service.id, s.id)).get()!.agentEditedAt).toEqual(API_NOW);
    db.update(service).set({ agentEditedAt: null, cancelledAt: API_NOW }).where(eq(service.id, s.id)).run();
    const row = db.select().from(service).where(eq(service.id, s.id)).get()!;
    const back = await api.call(`/services/${s.id}/reactivate`, { method: "POST", ifMatch: etagOf(toServiceDto(row)) });
    expect(back.status).toBe(200);
    expect(db.select().from(service).where(eq(service.id, s.id)).get()!.agentEditedAt).toEqual(API_NOW);
  });
});
