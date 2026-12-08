import { eq } from "drizzle-orm";
import { z } from "zod";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiAudit, apiAuditAgg, apiIdempotency, apiQuota } from "@/db/schema";
import { flushAggregates } from "@/server/api/audit";
import { etagOf } from "@/server/api/etag";
import { handleHttp } from "@/server/api/pipeline";
import { RATE_LIMITS } from "@/server/api/rate-limit";
import { registry } from "@/server/api/registry";
import { defineOperation } from "@/server/api/registry/types";
import { createRouter } from "@/server/api/router";
import { API_NOW, setupApi } from "../helpers/api";
import { fakeOps, fakeState } from "../helpers/api-fake-ops";

const R = fakeOps;
const ALL_SCOPES = ["customers:read", "customers:write", "customers:contact", "jobs:read", "mail:triage", "mail:draft", "files:read", "files:write"];

function api(scopes = ALL_SCOPES, over: Parameters<typeof setupApi>[0] = {}) {
  fakeState.writes = 0;
  fakeState.boomCalls = 0;
  fakeState.revalidated = [];
  return setupApi({ scopes, registry: R, ...over });
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("response envelope", () => {
  it("ignores an incoming X-Request-Id and generates a UUID; sets the hardening headers", async () => {
    const a = api();
    const r = await a.call("/fake/1", { headers: { "x-request-id": "attacker" } });
    expect(r.status).toBe(200);
    expect(r.headers.get("x-request-id")).not.toBe("attacker");
    expect(r.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("ratelimit-policy")).toBe("120;w=60");
    expect(r.headers.get("content-type")).toContain("application/json");
  });

  it("returns only the allowlisted DTO fields and an ETag of the DTO", async () => {
    const a = api();
    const r = await a.call("/fake/1");
    expect(r.body).toEqual({ id: "1", name: "n" });
    expect(r.headers.get("etag")).toBe(etagOf({ id: "1", name: "n" }));
  });

  it("OPTIONS: 405 without auth and without CORS headers", async () => {
    const a = api();
    const res = await handleHttp(new Request("https://crm.test/api/v1/me", { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "GET" } }), {
      db: a.db,
      deps: a.deps,
    });
    expect(res.status).toBe(405);
    expect([...res.headers.keys()].filter((h) => h.startsWith("access-control-"))).toEqual([]);
  });

  it("unknown route: 404 not_found (after authentication); wrong method: 405 with Allow", async () => {
    const a = api();
    const nf = await a.call("/nope");
    expect(nf.status).toBe(404);
    expect(nf.body.error.code).toBe("not_found");
    expect((await a.call("/nope", { key: null })).status).toBe(401);
    const bad = await a.call("/fake/1", { method: "DELETE" });
    expect(bad.status).toBe(405);
    expect(bad.headers.get("allow")).toBe("GET, PATCH");
    const rows = a.db.select().from(apiAudit).all();
    expect(rows.map((x) => [x.operationId, x.status])).toEqual([
      [null, 404],
      [null, 405],
    ]);
  });

  it("an unexpected handler error becomes a generic 500 without details", async () => {
    const a = api();
    const r = await a.call("/fake-boom");
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain("hunter2");
    expect(r.body.error.code).toBe("internal_error");
    expect(r.body.requestId).toBe(r.headers.get("x-request-id"));
  });

  it("streams a download with its metadata", async () => {
    const a = api();
    const r = await a.call("/fake-download");
    expect(r.status).toBe(200);
    expect(await r.res.text()).toBe("hello");
    expect(r.headers.get("content-type")).toBe("text/plain");
    expect(r.headers.get("content-length")).toBe("5");
    expect(r.headers.get("content-disposition")).toContain("filename*=UTF-8''caff%C3%A8.txt");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
});

describe("input", () => {
  it("415 without a JSON Content-Type, 400 on invalid JSON, 422 with fields on strict violations", async () => {
    const a = api();
    expect((await a.call("/fake", { method: "POST", rawBody: { content: "name=x", contentType: "text/plain" } })).status).toBe(415);
    const bad = await a.call("/fake", { method: "POST", rawBody: { content: "{oops", contentType: "application/json" } });
    expect([bad.status, bad.body.error.code]).toEqual([400, "invalid_json"]);
    const v = await a.call("/fake", { method: "POST", body: { name: "", extra: 1 } });
    expect(v.status).toBe(422);
    expect(v.body.error.code).toBe("validation_failed");
    expect(Object.keys(v.body.error.fields).sort()).toEqual(["_", "name"]);
    const q = await a.call("/fake/1", { query: { unknown: "1" } });
    expect(q.status).toBe(422);
    expect(q.body.error.fields.query).toBeDefined();
    expect(fakeState.writes).toBe(0);
  });

  it("413 above 1 MB (declared and streamed) and above the operation cap for raw bodies", async () => {
    const a = api();
    const big = JSON.stringify({ name: "x".repeat(1024 * 1024) });
    expect((await a.call("/fake", { method: "POST", rawBody: { content: big, contentType: "application/json" } })).status).toBe(413);
    expect((await a.call("/fake", { method: "POST", rawBody: { content: big, contentType: "application/json" }, headers: { "content-length": "5" } })).status).toBe(413);
    const ok = await a.call("/fake-upload", { method: "POST", query: { name: "a" }, rawBody: { content: "0123456789", contentType: "application/octet-stream" } });
    expect([ok.status, ok.body]).toEqual([200, { size: 10 }]);
    expect((await a.call("/fake-upload", { method: "POST", query: { name: "a" }, rawBody: { content: "0123456789A", contentType: "application/octet-stream" } })).status).toBe(413);
  });
});

describe("scopes", () => {
  it("any-of: one scope is enough, none gives 403 listing the alternatives", async () => {
    expect((await api(["tasks:read"]).call("/fake-any")).status).toBe(200);
    const no = await api(["files:read"]).call("/fake-any");
    expect(no.status).toBe(403);
    expect(no.body.error.missingScopes).toEqual(["jobs:read", "tasks:read"]);
  });

  it("function scopes depend on the fields sent", async () => {
    const a = api(["customers:write"]);
    expect((await a.call("/fake-dynamic", { method: "POST", body: {} })).status).toBe(200);
    const r = await a.call("/fake-dynamic", { method: "POST", body: { contact: "x@y.it" } });
    expect(r.status).toBe(403);
    expect(r.body.error.missingScopes).toEqual(["customers:contact"]);
  });

  it("403 counts in the `forbidden` aggregate and is audited; the handler does not run", async () => {
    const a = api(["files:read"]);
    await a.call("/fake", { method: "POST", body: { name: "n" } });
    expect(fakeState.writes).toBe(0);
    flushAggregates(a.db);
    expect(a.db.select().from(apiAuditAgg).where(eq(apiAuditAgg.kind, "forbidden")).all()[0]?.count).toBe(1);
  });
});

describe("rate limit", () => {
  it("429 with Retry-After once the minute budget is spent; applies before the scope check; no audit row for the refusal", async () => {
    const a = api(["files:read"]);
    for (let i = 0; i < RATE_LIMITS.read; i++) await a.call("/fake-any"); // 403s count too
    const r = await a.call("/fake-any");
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("rate_limited");
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(r.headers.get("ratelimit")).toContain("remaining=0");
    expect(a.db.select().from(apiAudit).all()).toHaveLength(RATE_LIMITS.read);
    flushAggregates(a.db);
    expect(a.db.select().from(apiAuditAgg).where(eq(apiAuditAgg.kind, "rate_limited")).all()[0]?.count).toBe(1);
  });

  it("a batch costs one unit per id, all or nothing", async () => {
    const a = api(["mail:triage"]);
    const ids = Array.from({ length: 25 }, (_, i) => `m${i}`);
    expect((await a.call("/fake-batch", { method: "POST", body: { ids } })).status).toBe(200); // 25 of 30
    const r = await a.call("/fake-batch", { method: "POST", body: { ids: ids.slice(0, 10) } }); // needs 10, 5 left
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBeTruthy();
    expect((await a.call("/fake-batch", { method: "POST", body: { ids: ids.slice(0, 4) } })).status).toBe(200); // 4 left after the refused call took only its first unit
  });
});

describe("idempotency", () => {
  it("replays the stored answer with Idempotent-Replayed and runs the handler once", async () => {
    const a = api();
    const first = await a.call("/fake", { method: "POST", body: { name: "a" }, idempotencyKey: "key-12345678" });
    const again = await a.call("/fake", { method: "POST", body: { name: "a" }, idempotencyKey: "key-12345678" });
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotent-replayed")).toBeNull();
    expect(again.status).toBe(201);
    expect(again.body).toEqual(first.body);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(fakeState.writes).toBe(1);
  });

  it("the same key with another body is 422 idempotency_key_reused; key with another path param too", async () => {
    const a = api();
    await a.call("/fake", { method: "POST", body: { name: "a" }, idempotencyKey: "key-12345678" });
    const r = await a.call("/fake", { method: "POST", body: { name: "b" }, idempotencyKey: "key-12345678" });
    expect([r.status, r.body.error.code]).toEqual([422, "idempotency_key_reused"]);
    await a.call("/fake/1", { method: "PATCH", body: { name: "a" }, idempotencyKey: "key-patch-111", ifMatch: etagOf({ id: "1", name: "n" }) });
    const other = await a.call("/fake/2", { method: "PATCH", body: { name: "a" }, idempotencyKey: "key-patch-111", ifMatch: etagOf({ id: "2", name: "n" }) });
    expect(other.body.error.code).toBe("idempotency_key_reused");
  });

  it("a pending reservation is 409 idempotency_in_progress", async () => {
    const a = api();
    // the same fingerprint the pipeline would compute is not needed: any other hash is `mismatch`, so claim with the real request first
    const pending = await a.call("/fake", { method: "POST", body: { name: "a" }, idempotencyKey: "key-pending-1" });
    a.db.update(apiIdempotency).set({ state: "pending", responseJson: null, status: null }).where(eq(apiIdempotency.key, "key-pending-1")).run();
    const r = await a.call("/fake", { method: "POST", body: { name: "a" }, idempotencyKey: "key-pending-1" });
    expect([pending.status, r.status, r.body.error.code]).toEqual([201, 409, "idempotency_in_progress"]);
  });

  it("a pending reservation older than 10 minutes is 409 idempotency_outcome_unknown", async () => {
    const a = api();
    await a.call("/fake", { method: "POST", body: { name: "a" }, idempotencyKey: "key-stale-123" });
    a.db.update(apiIdempotency).set({ state: "pending", responseJson: null, createdAt: new Date(API_NOW.getTime() - 11 * 60_000) }).where(eq(apiIdempotency.key, "key-stale-123")).run();
    const r = await a.call("/fake", { method: "POST", body: { name: "a" }, idempotencyKey: "key-stale-123" });
    expect(r.body.error.code).toBe("idempotency_outcome_unknown");
  });

  it("validation runs before the key is reserved: a 422 does not burn the key", async () => {
    const a = api();
    expect((await a.call("/fake", { method: "POST", body: { name: "" }, idempotencyKey: "key-valid-123" })).status).toBe(422);
    expect(a.db.select().from(apiIdempotency).all()).toHaveLength(0);
    expect((await a.call("/fake", { method: "POST", body: { name: "ok" }, idempotencyKey: "key-valid-123" })).status).toBe(201);
  });

  it("stores only the DTO, never headers or tokens", async () => {
    const a = api();
    const r = await a.call("/fake", { method: "POST", body: { name: "a" }, idempotencyKey: "key-store-123", headers: { "x-extra": "1" } });
    const row = a.db.select().from(apiIdempotency).all()[0];
    expect(JSON.parse(row.responseJson ?? "null")).toEqual(r.body);
    expect(row.responseJson).not.toContain(a.key.plaintext);
    // a deterministic handler error is stored and replayed
    const e1 = await a.call("/fake/1", { method: "PATCH", body: { name: "x" }, idempotencyKey: "key-err-12345", ifMatch: '"stale"' });
    expect(e1.status).toBe(412);
    expect(a.db.select().from(apiIdempotency).where(eq(apiIdempotency.key, "key-err-12345")).all()).toHaveLength(0); // a refused precondition releases the key
  });

  it("a deterministic handler error is stored and replayed with the new requestId, without running again", async () => {
    const a = api();
    const first = await a.call("/fake-fail", { method: "POST", idempotencyKey: "key-fail-1234" });
    const again = await a.call("/fake-fail", { method: "POST", idempotencyKey: "key-fail-1234" });
    expect([first.status, again.status]).toEqual([404, 404]);
    expect(again.body.error).toEqual(first.body.error);
    expect(again.body.requestId).toBe(again.headers.get("x-request-id"));
    expect(again.body.requestId).not.toBe(first.body.requestId);
    expect(fakeState.writes).toBe(1);
  });

  it("a refused quota releases the reservation so the retry can succeed", async () => {
    const a = api(["mail:draft"], { key: { quotas: { drafts: 1 } } });
    expect((await a.call("/fake-quota", { method: "POST", idempotencyKey: "key-quota-111" })).status).toBe(200);
    const over = await a.call("/fake-quota", { method: "POST", idempotencyKey: "key-quota-222" });
    expect([over.status, over.body.error.code]).toEqual([429, "quota_exceeded"]);
    expect(a.db.select().from(apiIdempotency).where(eq(apiIdempotency.key, "key-quota-222")).all()).toHaveLength(0);
    expect(a.db.select().from(apiQuota).all()[0].count).toBe(1);
  });

  it("a request already done replays even when the quota is now spent", async () => {
    const a = api(["mail:draft"], { key: { quotas: { drafts: 1 } } });
    await a.call("/fake-quota", { method: "POST", idempotencyKey: "key-quota-111" });
    const again = await a.call("/fake-quota", { method: "POST", idempotencyKey: "key-quota-111" });
    expect([again.status, again.headers.get("idempotent-replayed")]).toEqual([200, "true"]);
  });
});

describe("If-Match", () => {
  const good = etagOf({ id: "1", name: "n" });
  it("matching ETag writes, mismatching is 412, `*` is refused like a stale tag", async () => {
    const a = api();
    expect((await a.call("/fake/1", { method: "PATCH", body: { name: "x" }, ifMatch: good })).status).toBe(200);
    const bad = await a.call("/fake/1", { method: "PATCH", body: { name: "x" }, ifMatch: '"nope"' });
    expect([bad.status, bad.body.error.code]).toEqual([412, "precondition_failed"]);
    const star = await a.call("/fake/1", { method: "PATCH", body: { name: "x" }, ifMatch: "*" });
    expect([star.status, star.body.error.code]).toEqual([412, "precondition_failed"]);
    expect(fakeState.writes).toBe(1);
  });
});

describe("audit", () => {
  it("writes one row per authenticated request with server-derived fields and no body, query or secrets", async () => {
    const a = api();
    const r = await a.call("/fake", { method: "POST", body: { name: "private-name" }, headers: { "user-agent": "agent/1.0" } });
    await a.call("/fake/9", { query: {} });
    const rows = a.db.select().from(apiAudit).all();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      apiKeyId: a.key.id,
      userId: a.account.id,
      requestId: r.headers.get("x-request-id"),
      method: "POST",
      operationId: "fake.create",
      resourceType: "fake",
      resourceId: "f1",
      status: 201,
      errorCode: null,
      ip: "9.9.9.9",
      userAgent: "agent/1.0",
    });
    expect(rows[1]).toMatchObject({ operationId: "fake.read", resourceId: "9", status: 200 });
    expect(JSON.stringify(rows)).not.toContain("private-name");
    expect(JSON.stringify(rows)).not.toContain(a.key.plaintext);
  });

  it("records the error code of a failed call", async () => {
    const a = api();
    await a.call("/fake", { method: "POST", body: {} });
    expect(a.db.select().from(apiAudit).all()[0]).toMatchObject({ status: 422, errorCode: "validation_failed" });
  });
});

describe("authentication failures", () => {
  it("401s are aggregated per IP and per key, not written to api_audit; the answer is always the same", async () => {
    const a = api();
    const bodies = new Set<string>();
    for (const key of [null, "garbage", `${a.key.plaintext}x`, a.key.plaintext.slice(0, -2) + "zz"]) {
      const r = await a.call("/fake/1", { key });
      expect(r.status).toBe(401);
      bodies.add(JSON.stringify(r.body.error));
    }
    expect(bodies.size).toBe(1);
    expect(a.db.select().from(apiAudit).all()).toHaveLength(0);
    flushAggregates(a.db);
    const agg = a.db.select().from(apiAuditAgg).all();
    expect(agg.some((x) => x.kind === "auth_fail" && x.subject === "ip:9.9.9.9" && x.count >= 2)).toBe(true);
  });

  it("CIDR allowlist: a request from outside is 401", async () => {
    const a = api(ALL_SCOPES, { key: { allowedCidrs: ["10.0.0.0/8"] } });
    expect((await a.call("/fake/1", { ip: "10.1.2.3" })).status).toBe(200);
    const out = await a.call("/fake/1", { ip: "9.9.9.9" });
    expect([out.status, out.body.error.code]).toEqual([401, "invalid_api_key"]);
  });
});

describe("revalidation", () => {
  it("ctx.revalidate calls the injected function and is a no-op by default", async () => {
    const a = api();
    const calls: string[] = [];
    const res = await handleHttp(
      new Request("https://crm.test/api/v1/fake", {
        method: "POST",
        headers: { authorization: `Bearer ${a.key.plaintext}`, "content-type": "application/json", "idempotency-key": "key-reval-123" },
        body: JSON.stringify({ name: "a" }),
      }),
      { db: a.db, deps: a.deps, registry: R, now: API_NOW, revalidate: (p) => calls.push(p) },
    );
    expect(res.status).toBe(201);
    expect(calls).toEqual(["/fake"]);
    expect((await a.call("/fake", { method: "POST", body: { name: "b" } })).status).toBe(201); // helper injects a no-op
  });
});

describe("/me", () => {
  it("describes the key, the account, scopes and quotas, and exposes no secret", async () => {
    const a = setupApi({ scopes: ["customers:read", "mail:draft"], key: { name: "Agente Mario" } });
    const r = await a.call("/me");
    expect(r.status).toBe(200);
    expect(r.body.key).toMatchObject({ id: a.key.id, name: "Agente Mario", expiresAt: new Date(API_NOW.getTime() + 90 * 86_400_000).toISOString(), allowedCidrs: null });
    expect(r.body.account).toEqual({ id: a.account.id, name: "Agente" });
    expect(r.body.scopes.sort()).toEqual(["customers:read", "mail:draft"]);
    expect(r.body.quotas.day).toBe("2026-12-08");
    expect(r.body.quotas.limits.drafts).toBe(100);
    expect(r.body.quotas.used.drafts).toBe(0);
    expect(JSON.stringify(r.body)).not.toMatch(/secret|hash|pepper|inkcrm_/i);
  });
});

describe("/openapi.json", () => {
  it("is OpenAPI 3.1 generated from the registry, with scopes, error codes and the idempotency and If-Match headers", async () => {
    const real = await setupApi({ scopes: ["customers:read"] }).call("/openapi.json");
    expect(real.status).toBe(200);
    expect(real.body.openapi).toBe("3.1.0");
    expect(real.body.components.securitySchemes.bearerAuth).toMatchObject({ type: "http", scheme: "bearer" });
    for (const op of registry) expect(real.body.paths[op.path][op.method.toLowerCase()].operationId).toBe(op.id);
    expect(real.body.paths["/me"].get["x-scopes"]).toEqual([]);

    // the generator over the fake operations covers every parameter and body shape
    const { buildOpenApi } = await import("@/server/api/openapi");
    const doc = buildOpenApi(R) as { paths: Record<string, Record<string, Record<string, unknown>>> };
    const patch = doc.paths["/fake/{id}"].patch as { parameters: { name: string; in: string }[]; responses: Record<string, unknown>; "x-scopes": string[] };
    expect(patch.parameters.map((p) => `${p.in}:${p.name}`).sort()).toEqual(["header:Idempotency-Key", "header:If-Match", "path:id"]);
    expect(Object.keys(patch.responses)).toEqual(expect.arrayContaining(["200", "401", "403", "404", "412", "422", "428", "429"]));
    expect(patch["x-scopes"]).toEqual(["customers:write"]);
    expect(doc.paths["/fake-any"].get["x-scopes-any-of"]).toEqual(["jobs:read", "tasks:read"]);
    expect(doc.paths["/fake-dynamic"].post["x-scopes-dynamic"]).toBe(true);
    expect((doc.paths["/fake/{id}"].get.responses as Record<string, { headers: Record<string, unknown> }>)["200"].headers.ETag).toBeDefined();
  });
});

describe("router", () => {
  it("prefers literal segments over parameters, rejects duplicates, answers 405 with the allowed methods", () => {
    const mk = (method: "GET" | "POST", path: string, id: string) => ({ ...fakeOps[0], id, method, path });
    const router = createRouter([mk("GET", "/files/{id}", "param"), mk("GET", "/files/download", "literal"), mk("POST", "/files/{id}", "post")]);
    expect(router.match("GET", ["files", "download"])).toMatchObject({ kind: "match", op: { id: "literal" } });
    expect(router.match("GET", ["files", "abc"])).toMatchObject({ kind: "match", op: { id: "param" }, params: { id: "abc" } });
    expect(router.match("GET", ["files", "a%20b"])).toMatchObject({ params: { id: "a b" } });
    expect(router.match("DELETE", ["files", "abc"])).toEqual({ kind: "method_not_allowed", allow: ["GET", "POST"] });
    expect(router.match("GET", ["nope"])).toEqual({ kind: "not_found" });
    expect(router.match("GET", ["files", "%E0%A4%A"])).toEqual({ kind: "not_found" }); // malformed escape
    expect(() => createRouter([mk("GET", "/x/{a}", "1"), mk("GET", "/x/{b}", "2")])).toThrow(/twice/);
  });
});

describe("ETag set by the handler", () => {
  it("an operation with etag: true keeps the ETag its handler returns (scope-filtered sub-objects)", async () => {
    const own = defineOperation({
      id: "fake.etag",
      method: "GET",
      path: "/fake-etag",
      scopes: ["customers:read"],
      rateClass: "read",
      input: {},
      output: z.object({ id: z.string(), extra: z.string().optional() }),
      mutation: false,
      ifMatch: false,
      etag: true,
      audit: { resourceType: "fake", resourceId: () => null },
      summary: "own etag",
      description: "own etag",
      async handler() {
        return { body: { id: "1", extra: "sub-object" }, headers: { ETag: etagOf({ id: "1" }) } };
      },
    });
    const a = api(ALL_SCOPES, { registry: [own] });
    const r = await a.call("/fake-etag");
    expect(r.status).toBe(200);
    expect(r.headers.get("etag")).toBe(etagOf({ id: "1" }));
    expect(r.headers.get("etag")).not.toBe(etagOf(r.body));
  });
});
