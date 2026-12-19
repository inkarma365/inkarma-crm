import { request } from "node:http";
import { request as httpsRequest } from "node:https";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiQuota, domainName, service, user } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import { refreshDomainWhois } from "@/server/domain-lookup";
import { createDomain, type DomainInput } from "@/server/domains";
import { createService } from "@/server/services";
import { checkDomainNow } from "@/server/uptime";
import { API_NOW, setupApi } from "../helpers/api";
import { expectNoDenylisted } from "../helpers/api-denylist";

vi.mock("node:http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:http")>();
  return { ...actual, request: vi.fn(actual.request) };
});
vi.mock("node:https", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:https")>();
  return { ...actual, request: vi.fn(actual.request) };
});
// The two network entry points are spied; each test decides what they do. checkDomainNow runs the real
// function (real checkSite and its anti-SSRF) unless a test replaces it.
vi.mock("@/server/domain-lookup", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/domain-lookup")>();
  return { ...actual, refreshDomainWhois: vi.fn(async () => null) };
});
vi.mock("@/server/uptime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/uptime")>();
  return { ...actual, checkDomainNow: vi.fn(actual.checkDomainNow) };
});

const actualUptime = await vi.importActual<typeof import("@/server/uptime")>("@/server/uptime");

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(refreshDomainWhois).mockReset().mockResolvedValue(null);
  vi.mocked(checkDomainNow).mockReset().mockImplementation(actualUptime.checkDomainNow);
  vi.mocked(request).mockClear();
  vi.mocked(httpsRequest).mockClear();
});

const input = (customerId: string, name: string, o: Partial<DomainInput> = {}): DomainInput => ({
  name,
  customerId,
  monitorUrl: "",
  ...o,
});

function fixture(scopes: string[] = ["domains:read", "domains:write"], key = {}) {
  const api = setupApi({ scopes, key });
  const { db } = api;
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user", createdAt: API_NOW, updatedAt: API_NOW }).run();
  const c = createCustomer(db, { name: "Mario Rossi", email: "mario@rossi.it" }, API_NOW);
  const other = createCustomer(db, { name: "Luisa Bianchi", phone: "3331112222" }, API_NOW);
  const d = createDomain(db, input(c.id, "rossi.it", { monitorUrl: "http://127.0.0.1:8080/", expiresAtManual: "2027-01-15", renewalPriceCents: 1500 }), "u1", API_NOW);
  return { api, db, c, other, d };
}

const costlyUsed = (api: ReturnType<typeof fixture>["api"], keyId = api.key.id) =>
  api.db.select().from(apiQuota).where(and(eq(apiQuota.apiKeyId, keyId), eq(apiQuota.bucket, "costly"))).get()?.count ?? 0;
const settle = () => new Promise((r) => setTimeout(r, 10));

describe("domains.list", () => {
  it("lists by name with the allowlisted DTO; no customer label without customers:read", async () => {
    const { api, db, c } = fixture();
    createDomain(db, input(c.id, "aaa.it"), "u1", API_NOW);
    const r = await api.call("/domains");
    expect(r.status).toBe(200);
    expect(r.body.items.map((x: { name: string }) => x.name)).toEqual(["aaa.it", "rossi.it"]);
    const rossi = r.body.items[1];
    expect(rossi).toMatchObject({
      customerId: c.id,
      managedByUs: true,
      renewalPriceCents: 1500,
      expiresOn: "2027-01-15",
      monitorUrl: "http://127.0.0.1:8080/",
      whois: { registrar: null, error: null },
      site: { status: null },
    });
    expect("customerLabel" in rossi).toBe(false);
    expect(JSON.stringify(r.body)).not.toContain("Mario");
    expect(r.body.nextCursor).toBeNull();
    expectNoDenylisted(r.body);
  });

  it("customerLabel and a search on the customer's name only with customers:read", async () => {
    const { api, c } = fixture(["domains:read", "customers:read"]);
    const r = await api.call("/domains", { query: { q: "Mario" } });
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0].customerLabel).toBe("Mario Rossi");
    const plain = api.addKey(["domains:read"]);
    const none = await api.call("/domains", { key: plain.plaintext, query: { q: "Mario" } });
    expect(none.body.items).toEqual([]);
    const byName = await api.call("/domains", { key: plain.plaintext, query: { q: "rossi" } });
    expect(byName.body.items).toHaveLength(1);
    expect(byName.body.items[0].customerId).toBe(c.id);
    expect("customerLabel" in byName.body.items[0]).toBe(false);
  });

  it("expiringWithinDays and cursor pagination", async () => {
    const { api, db, c } = fixture();
    createDomain(db, input(c.id, "lontano.it", { expiresAtManual: "2030-01-01" }), "u1", API_NOW);
    createDomain(db, input(c.id, "scaduto.it", { expiresAtManual: "2026-11-01" }), "u1", API_NOW);
    createDomain(db, input(c.id, "senza.it"), "u1", API_NOW);
    const soon = await api.call("/domains", { query: { expiringWithinDays: "60" } });
    expect(soon.body.items.map((x: { name: string }) => x.name)).toEqual(["rossi.it", "scaduto.it"]);
    const p1 = await api.call("/domains", { query: { limit: "2" } });
    expect(p1.body.items.map((x: { name: string }) => x.name)).toEqual(["lontano.it", "rossi.it"]);
    expect(p1.body.nextCursor).toEqual(expect.any(String));
    const p2 = await api.call("/domains", { query: { limit: "2", cursor: p1.body.nextCursor } });
    expect(p2.body.items.map((x: { name: string }) => x.name)).toEqual(["scaduto.it", "senza.it"]);
    expect(p2.body.nextCursor).toBeNull();
    expect((await api.call("/domains", { query: { cursor: "zzz" } })).body.error.code).toBe("invalid_cursor");
  });

  it("403 without domains:read", async () => {
    const { api } = fixture();
    const w = api.addKey(["domains:write"]);
    expect((await api.call("/domains", { key: w.plaintext })).status).toBe(403);
  });
});

describe("domains.get", () => {
  it("returns the domain with an ETag; 404 for an unknown id", async () => {
    const { api, d } = fixture();
    const r = await api.call(`/domains/${d.id}`);
    expect(r.status).toBe(200);
    expect(r.body.id).toBe(d.id);
    expect(r.headers.get("etag")).toMatch(/^"[A-Za-z0-9_-]+"$/);
    expectNoDenylisted(r.body);
    expect((await api.call("/domains/nope")).status).toBe(404);
  });

  it("never returns userinfo of a legacy monitor address", async () => {
    const { api, db, d } = fixture();
    db.update(domainName).set({ monitorUrl: "https://admin:s3cret@rossi.it/status?x=1" }).where(eq(domainName.id, d.id)).run();
    const r = await api.call(`/domains/${d.id}`);
    expect(r.body.monitorUrl).toBe("https://rossi.it/status?x=1");
    expect(JSON.stringify(r.body)).not.toMatch(/admin|s3cret/);
    const list = await api.call("/domains");
    expect(JSON.stringify(list.body)).not.toMatch(/admin|s3cret/);
  });

  it("the ETag survives WHOIS and monitor refreshes and changes with an edit", async () => {
    const { api, db, d } = fixture();
    const before = (await api.call(`/domains/${d.id}`)).headers.get("etag");
    db.update(domainName).set({ siteStatus: "online", siteCheckedAt: API_NOW, registrar: "Aruba", whoisCheckedAt: API_NOW }).where(eq(domainName.id, d.id)).run();
    expect((await api.call(`/domains/${d.id}`)).headers.get("etag")).toBe(before);
    const edit = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { notes: "x" }, ifMatch: before! });
    expect(edit.headers.get("etag")).not.toBe(before);
  });
});

describe("domains.create", () => {
  const body = (c: string, o: Record<string, unknown> = {}) => ({ name: "Nuovo-Sito.IT", customerId: c, ...o });

  it("creates: 201, normalized name, defaults, ETag, background read started, 1 costly unit", async () => {
    const { api, db, c } = fixture();
    vi.mocked(checkDomainNow).mockResolvedValue(null);
    const r = await api.call("/domains", { method: "POST", body: body(c.id, { renewalPriceCents: 1990, expiresAtManual: "2027-05-01", notes: "  ciao " }) });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: "nuovo-sito.it", customerId: c.id, managedByUs: true, monitorEnabled: true, monitorUrl: null, renewalPriceCents: 1990, expiresOn: "2027-05-01", notes: "ciao" });
    expect(r.headers.get("etag")).toBeTruthy();
    const row = db.select().from(domainName).where(eq(domainName.id, r.body.id)).get()!;
    expect(row.createdById).toBe(api.account.id);
    await settle();
    expect(refreshDomainWhois).toHaveBeenCalledTimes(1);
    expect(vi.mocked(refreshDomainWhois).mock.calls[0][1]).toBe(r.body.id);
    expect(checkDomainNow).toHaveBeenCalledTimes(1);
    expect(costlyUsed(api)).toBe(1);
    expectNoDenylisted(r.body);
  });

  it("with the monitor off only the WHOIS read starts", async () => {
    const { api, c } = fixture();
    const r = await api.call("/domains", { method: "POST", body: body(c.id, { monitorEnabled: false }) });
    expect(r.status).toBe(201);
    await settle();
    expect(refreshDomainWhois).toHaveBeenCalledTimes(1);
    expect(checkDomainNow).not.toHaveBeenCalled();
  });

  it("a background failure never reaches the client", async () => {
    const { api, c } = fixture();
    vi.mocked(refreshDomainWhois).mockRejectedValue(new Error("connect ECONNREFUSED 10.1.2.3:43"));
    const r = await api.call("/domains", { method: "POST", body: body(c.id, { monitorEnabled: false }) });
    expect(r.status).toBe(201);
    await settle();
    expect(JSON.stringify(r.body)).not.toContain("10.1.2.3");
  });

  it("an idempotent replay does not read again nor spend again", async () => {
    const { api, c } = fixture();
    const opts = { method: "POST", body: body(c.id, { monitorEnabled: false }), idempotencyKey: "una-chiave-12345" };
    const a = await api.call("/domains", opts);
    const b = await api.call("/domains", opts);
    expect(b.status).toBe(201);
    expect(b.headers.get("idempotent-replayed")).toBe("true");
    expect(b.body.id).toBe(a.body.id);
    await settle();
    expect(refreshDomainWhois).toHaveBeenCalledTimes(1);
    expect(costlyUsed(api)).toBe(1);
  });

  it.each([
    ["https://user:pass@example.com/", "user:pass@"],
    ["https://user@example.com/", "user@"],
    ["http://:secret@example.com/", ":secret@"],
  ])("rejects a monitorUrl with userinfo (%s): 422, nothing created, nothing spent", async (monitorUrl) => {
    const { api, db, c } = fixture();
    const r = await api.call("/domains", { method: "POST", body: body(c.id, { monitorUrl }) });
    expect(r.status).toBe(422);
    expect(r.body.error.fields.monitorUrl).toMatch(/credentials/);
    expect(db.select().from(domainName).all()).toHaveLength(1);
    expect(costlyUsed(api)).toBe(0);
    expect(JSON.stringify(r.body)).not.toContain("secret");
  });

  it("rejects a non-http monitorUrl and unknown fields", async () => {
    const { api, c } = fixture();
    expect((await api.call("/domains", { method: "POST", body: body(c.id, { monitorUrl: "ftp://example.com/" }) })).status).toBe(422);
    expect((await api.call("/domains", { method: "POST", body: body(c.id, { createdById: "x" }) })).status).toBe(422);
  });

  it("409 for a registered name without naming its customer; 422 for an unknown customer or invalid name", async () => {
    const { api, other } = fixture();
    const dup = await api.call("/domains", { method: "POST", body: { name: "ROSSI.it", customerId: other.id } });
    expect(dup.status).toBe(409);
    expect(JSON.stringify(dup.body)).not.toMatch(/Mario|Rossi|Luisa/);
    const unknown = await api.call("/domains", { method: "POST", body: { name: "x.it", customerId: "nope" } });
    expect(unknown.status).toBe(422);
    expect(unknown.body.error.fields.customerId).toBeTruthy();
    expect((await api.call("/domains", { method: "POST", body: { name: "non valido", customerId: other.id } })).status).toBe(422);
  });

  it("429 quota_exceeded when the costly quota is used up: nothing created, nothing read", async () => {
    const { api, db, c } = fixture(["domains:write"], { quotas: { costly: 1 } });
    const first = await api.call("/domains", { method: "POST", body: body(c.id, { monitorEnabled: false }) });
    expect(first.status).toBe(201);
    await settle();
    vi.mocked(refreshDomainWhois).mockClear();
    const r = await api.call("/domains", { method: "POST", body: { name: "secondo.it", customerId: c.id } });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("quota_exceeded");
    expect(db.select().from(domainName).where(eq(domainName.name, "secondo.it")).all()).toEqual([]);
    await settle();
    expect(refreshDomainWhois).not.toHaveBeenCalled();
  });

  it("403 with only domains:read", async () => {
    const { api, c } = fixture();
    const ro = api.addKey(["domains:read"]);
    expect((await api.call("/domains", { method: "POST", body: body(c.id), key: ro.plaintext })).status).toBe(403);
  });
});

describe("domains.update", () => {
  const etagOf = async (api: ReturnType<typeof fixture>["api"], id: string) => (await api.call(`/domains/${id}`)).headers.get("etag")!;

  it("partial update, null clears, 428 without If-Match, 412 with a stale ETag", async () => {
    const { api, d } = fixture();
    const tag = await etagOf(api, d.id);
    expect((await api.call(`/domains/${d.id}`, { method: "PATCH", body: { notes: "x" } })).status).toBe(428);
    const r = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { notes: "nota", renewalPriceCents: null, expiresAtManual: null }, ifMatch: tag });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ notes: "nota", renewalPriceCents: null, expiresAtManual: null, monitorUrl: "http://127.0.0.1:8080/", name: "rossi.it" });
    expect(r.headers.get("etag")).not.toBe(tag);
    const stale = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { notes: "altra" }, ifMatch: tag });
    expect(stale.status).toBe(412);
    expect((await api.call(`/domains/${d.id}`)).body.notes).toBe("nota");
    await settle();
    expect(refreshDomainWhois).not.toHaveBeenCalled();
    expect(costlyUsed(api)).toBe(0);
  });

  it("404 for an unknown id; 422 for an empty body", async () => {
    const { api, d } = fixture();
    expect((await api.call("/domains/nope", { method: "PATCH", body: { notes: "x" }, ifMatch: '"x"' })).status).toBe(404);
    expect((await api.call(`/domains/${d.id}`, { method: "PATCH", body: {}, ifMatch: '"x"' })).status).toBe(422);
  });

  it("a rename clears the old readings, starts the background read and takes 1 costly unit", async () => {
    const { api, db, d } = fixture();
    db.update(domainName).set({ registrar: "Aruba", siteStatus: "online" }).where(eq(domainName.id, d.id)).run();
    const r = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { name: "Rossi-Nuovo.it", monitorEnabled: false }, ifMatch: await etagOf(api, d.id) });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: "rossi-nuovo.it", whois: { registrar: null }, site: { status: null } });
    await settle();
    expect(refreshDomainWhois).toHaveBeenCalledTimes(1);
    expect(checkDomainNow).not.toHaveBeenCalled();
    expect(costlyUsed(api)).toBe(1);
  });

  it("a rename with the quota used up: 429, nothing changed", async () => {
    const { api, db, d } = fixture(["domains:read", "domains:write"], { quotas: { costly: 1 } });
    await api.call(`/domains/${d.id}/whois-refresh`, { method: "POST" });
    const r = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { name: "altro.it" }, ifMatch: await etagOf(api, d.id) });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("quota_exceeded");
    expect(db.select().from(domainName).where(eq(domainName.id, d.id)).get()!.name).toBe("rossi.it");
  });

  it("rejects userinfo in monitorUrl (422) and keeps the stored address", async () => {
    const { api, db, d } = fixture();
    const r = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { monitorUrl: "https://u:p@rossi.it/" }, ifMatch: await etagOf(api, d.id) });
    expect(r.status).toBe(422);
    expect(r.body.error.fields.monitorUrl).toBeTruthy();
    expect(db.select().from(domainName).where(eq(domainName.id, d.id)).get()!.monitorUrl).toBe("http://127.0.0.1:8080/");
  });

  it("editing another field of a legacy row with userinfo stores the address without it", async () => {
    const { api, db, d } = fixture();
    db.update(domainName).set({ monitorUrl: "https://admin:s3cret@rossi.it/" }).where(eq(domainName.id, d.id)).run();
    const r = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { notes: "ok" }, ifMatch: await etagOf(api, d.id) });
    expect(r.status).toBe(200);
    expect(r.body.monitorUrl).toBe("https://rossi.it/");
    expect(db.select().from(domainName).where(eq(domainName.id, d.id)).get()!.monitorUrl).toBe("https://rossi.it/");
  });

  it("409 on a name already registered (no customer in the message); 409 changing customer with linked services", async () => {
    const { api, db, c, other, d } = fixture();
    createDomain(db, input(other.id, "bianchi.it"), "u1", API_NOW);
    const dup = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { name: "bianchi.it" }, ifMatch: await etagOf(api, d.id) });
    expect(dup.status).toBe(409);
    expect(JSON.stringify(dup.body)).not.toMatch(/Luisa|Bianchi/);
    createService(db, c.id, { kind: "altro", description: "Rinnovo", domainId: d.id, priceCents: 1500, period: "annuale", nextRenewalAt: "2027-01-15" }, "u1", API_NOW);
    expect(db.select().from(service).all()).toHaveLength(1);
    const moved = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { customerId: other.id }, ifMatch: await etagOf(api, d.id) });
    expect(moved.status).toBe(409);
    expect((await api.call("/domains", { method: "POST", body: { name: "y.it", customerId: "nope" } })).status).toBe(422);
  });
});

describe("domains without customer", () => {
  it("create without customerId (or null): reminder always off, customerId null, customerLabel null with customers:read", async () => {
    const { api } = fixture(["domains:read", "domains:write", "customers:read"]);
    vi.mocked(checkDomainNow).mockResolvedValue(null);
    const a = await api.call("/domains", { method: "POST", body: { name: "orfano.it", reminderEnabled: true } });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ customerId: null, customerLabel: null, reminderEnabled: false });
    const b = await api.call("/domains", { method: "POST", body: { name: "orfano2.it", customerId: null } });
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ customerId: null, reminderEnabled: false });
    const list = await api.call("/domains", { query: { q: "orfano" } });
    expect(list.body.items.map((x: { customerId: string | null }) => x.customerId)).toEqual([null, null]);
    const found = await api.call("/search", { query: { q: "orfano" } });
    expect(found.body.domains).toEqual([
      { id: a.body.id, name: "orfano.it", customerName: null },
      { id: b.body.id, name: "orfano2.it", customerName: null },
    ]);
  });

  it("PATCH customerId null unlinks (reminder off); a customer can be linked again later", async () => {
    const { api, d, c } = fixture();
    let tag = (await api.call(`/domains/${d.id}`)).headers.get("etag")!;
    const off = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { customerId: null }, ifMatch: tag });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ customerId: null, reminderEnabled: false, renewalPriceCents: 1500 });
    tag = off.headers.get("etag")!;
    const on = await api.call(`/domains/${d.id}`, { method: "PATCH", body: { customerId: c.id, reminderEnabled: true }, ifMatch: tag });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ customerId: c.id, reminderEnabled: true });
  });
});

describe("domains.whois.refresh", () => {
  it("runs the existing refresh, takes 1 costly unit before it, returns the domain", async () => {
    const { api, db, d } = fixture();
    vi.mocked(refreshDomainWhois).mockImplementation(async () => {
      expect(costlyUsed(api)).toBe(1);
      db.update(domainName).set({ registrar: "Aruba", whoisCheckedAt: API_NOW }).where(eq(domainName.id, d.id)).run();
      return null;
    });
    const r = await api.call(`/domains/${d.id}/whois-refresh`, { method: "POST" });
    expect(r.status).toBe(200);
    expect(r.body.whois.registrar).toBe("Aruba");
    expect(refreshDomainWhois).toHaveBeenCalledWith(expect.anything(), d.id, expect.objectContaining({ now: expect.any(Function) }));
    expect(costlyUsed(api)).toBe(1);
    expectNoDenylisted(r.body);
  });

  it("a registry that does not answer is reported in whois.error, not as an HTTP error", async () => {
    const { api, db, d } = fixture();
    vi.mocked(refreshDomainWhois).mockImplementation(async () => {
      db.update(domainName).set({ whoisError: "Il registro non risponde (timeout)", whoisCheckedAt: API_NOW }).where(eq(domainName.id, d.id)).run();
      return null;
    });
    const r = await api.call(`/domains/${d.id}/whois-refresh`, { method: "POST" });
    expect(r.status).toBe(200);
    expect(r.body.whois.error).toBe("Il registro non risponde (timeout)");
  });

  it("a lookup that cannot run: 502 upstream_error, no internal address or stack in the answer", async () => {
    const { api, d } = fixture();
    vi.mocked(refreshDomainWhois).mockRejectedValue(new Error("connect ECONNREFUSED 10.1.2.3:43\n    at TCPConnectWrap.afterConnect (node:net:1)"));
    const r = await api.call(`/domains/${d.id}/whois-refresh`, { method: "POST" });
    expect(r.status).toBe(502);
    expect(r.body.error.code).toBe("upstream_error");
    const text = JSON.stringify(r.body);
    expect(text).not.toMatch(/10\.1\.2\.3|ECONNREFUSED|TCPConnectWrap|node:net/);
  });

  it("429 quota_exceeded before the network call; 404 spends nothing", async () => {
    const { api, d } = fixture(["domains:read", "domains:write"], { quotas: { costly: 1 } });
    expect((await api.call("/domains/nope/whois-refresh", { method: "POST" })).status).toBe(404);
    expect(costlyUsed(api)).toBe(0);
    expect((await api.call(`/domains/${d.id}/whois-refresh`, { method: "POST" })).status).toBe(200);
    vi.mocked(refreshDomainWhois).mockClear();
    const r = await api.call(`/domains/${d.id}/whois-refresh`, { method: "POST" });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("quota_exceeded");
    expect(refreshDomainWhois).not.toHaveBeenCalled();
  });

  it("403 with domains:read only", async () => {
    const { api, d } = fixture();
    const ro = api.addKey(["domains:read"]);
    expect((await api.call(`/domains/${d.id}/whois-refresh`, { method: "POST", key: ro.plaintext })).status).toBe(403);
  });
});

describe("domains.check", () => {
  it("records the check with the existing function (fake page) and returns the site state, 1 costly unit", async () => {
    const { api, d } = fixture();
    vi.mocked(checkDomainNow).mockImplementation((db, id, deps) =>
      actualUptime.checkDomainNow(db, id, deps, async () => ({
        status: "online", httpStatus: 200, responseMs: 42, error: null, finalUrl: "http://127.0.0.1:8080/", sslExpiresAt: null, sslIssuer: null,
      })),
    );
    const r = await api.call(`/domains/${d.id}/check`, { method: "POST" });
    expect(r.status).toBe(200);
    expect(r.body.site).toMatchObject({ status: "online", httpStatus: 200, responseMs: 42, error: null });
    expect(costlyUsed(api)).toBe(1);
    expectNoDenylisted(r.body);
  });

  it.each(["127.0.0.1", "10.0.0.3", "169.254.169.254", "[::1]", "[fe80::1]", "100.64.0.1"])(
    "a private, loopback or link-local monitor target (%s) is refused by the existing anti-SSRF: no connection",
    async (host) => {
      const { api, db, d } = fixture();
      db.update(domainName).set({ monitorUrl: `http://${host}:8080/admin` }).where(eq(domainName.id, d.id)).run();
      const r = await api.call(`/domains/${d.id}/check`, { method: "POST" });
      expect(r.status).toBe(200);
      expect(r.body.site).toMatchObject({ status: "errore", error: "Indirizzo non consentito (rete privata)" });
      expect(request).not.toHaveBeenCalled();
      expect(httpsRequest).not.toHaveBeenCalled();
      expect(r.body.site.error).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
    },
  );

  it("a monitor target whose name resolves to a private address is refused too (no connection)", async () => {
    const { api, db, d } = fixture();
    db.update(domainName).set({ monitorUrl: "http://localhost:8080/" }).where(eq(domainName.id, d.id)).run();
    vi.mocked(checkDomainNow).mockImplementation((tdb, id, deps) =>
      actualUptime.checkDomainNow(tdb, id, deps, (url) =>
        actualUptime.checkSite(url, { lookup: async () => [{ address: "192.168.1.10", family: 4 }] }),
      ),
    );
    const r = await api.call(`/domains/${d.id}/check`, { method: "POST" });
    expect(r.body.site).toMatchObject({ status: "errore", error: "Indirizzo non consentito (rete privata)" });
    expect(request).not.toHaveBeenCalled();
    expect(r.body.site.error).not.toContain("192.168");
  });

  it("a check that cannot run: 502 upstream_error, nothing internal leaks", async () => {
    const { api, d } = fixture();
    vi.mocked(checkDomainNow).mockRejectedValue(new Error("getaddrinfo ENOTFOUND db.internal 10.9.9.9"));
    const r = await api.call(`/domains/${d.id}/check`, { method: "POST" });
    expect(r.status).toBe(502);
    expect(r.body.error.code).toBe("upstream_error");
    expect(JSON.stringify(r.body)).not.toMatch(/10\.9\.9\.9|internal|getaddrinfo/);
  });

  it("429 quota_exceeded before the network call; 404 spends nothing", async () => {
    const { api, d } = fixture(["domains:read", "domains:write"], { quotas: { costly: 1 } });
    expect((await api.call("/domains/nope/check", { method: "POST" })).status).toBe(404);
    expect(costlyUsed(api)).toBe(0);
    expect((await api.call(`/domains/${d.id}/check`, { method: "POST" })).status).toBe(200);
    vi.mocked(checkDomainNow).mockClear();
    const r = await api.call(`/domains/${d.id}/check`, { method: "POST" });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("quota_exceeded");
    expect(checkDomainNow).not.toHaveBeenCalled();
  });

  it("the costly rate class allows 10 a minute", async () => {
    const { api, d } = fixture();
    vi.mocked(checkDomainNow).mockResolvedValue(null);
    for (let i = 0; i < 10; i++) expect((await api.call(`/domains/${d.id}/check`, { method: "POST" })).status).toBe(404);
    const r = await api.call(`/domains/${d.id}/check`, { method: "POST" });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("rate_limited");
  });
});
