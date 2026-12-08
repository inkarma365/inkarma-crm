import { describe, expect, it } from "vitest";
import { apiAudit } from "@/db/schema";
import { revokeApiKey } from "@/server/api/keys";
import { API_SCOPES } from "@/server/api/scopes";
import { registry } from "@/server/api/registry";
import type { ApiOperation, OperationInput } from "@/server/api/registry/types";
import { setServiceAccountActive } from "@/server/api/service-accounts";
import { API_NOW, createHumanSession, setupApi, type CallOptions } from "../helpers/api";
import { fakeOps } from "../helpers/api-fake-ops";

/**
 * Security tests generated from the registry: every operation, present and future, goes through the
 * same checks. The fake operations (tests/helpers/api-fake-ops.ts) cover the mutation, any-of and
 * function-scope branches while the registry is still small.
 */
const ALL = [...registry, ...fakeOps.filter((o) => o.id !== "fake.boom")];

function sampleInput(op: ApiOperation): OperationInput {
  return { params: op.sample?.params ?? {}, query: op.sample?.query ?? {}, body: op.sample?.body ?? {}, raw: null } as OperationInput;
}

/** Scopes that satisfy the operation (for its sample input). */
function neededScopes(op: ApiOperation): string[] {
  if (typeof op.scopes === "function") return [...op.scopes(sampleInput(op))];
  return Array.isArray(op.scopes) ? [...op.scopes] : [...(op.scopes as { anyOf: string[] }).anyOf.slice(0, 1)];
}

/** A request the operation accepts: concrete path, sample query and body. */
function requestFor(op: ApiOperation): { path: string; opts: CallOptions } {
  const path = op.path.replace(/\{(\w+)\}/g, (_m, name: string) => op.sample?.params?.[name] ?? "x1");
  const opts: CallOptions = { method: op.method, query: op.sample?.query };
  if (op.bodyKind === "raw") opts.rawBody = { content: "abc", contentType: "application/octet-stream" };
  else if (op.input.body) opts.body = op.sample?.body ?? {};
  return { path, opts };
}

describe("registry sanity", () => {
  it("ids and (method, path) are unique", () => {
    expect(new Set(ALL.map((o) => o.id)).size).toBe(ALL.length);
    expect(new Set(ALL.map((o) => `${o.method} ${o.path}`)).size).toBe(ALL.length);
  });
  it("mutation flag matches the HTTP method", () => {
    for (const op of ALL) expect(op.mutation).toBe(op.method !== "GET");
  });
});

describe.each(ALL.map((op) => [op.id, op] as const))("%s", (_id, op) => {
  const { path, opts } = requestFor(op);

  it("no key: 401", async () => {
    const api = setupApi({ registry: ALL });
    const r = await api.call(path, { ...opts, key: null });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe("invalid_api_key");
  });

  it("revoked key: 401", async () => {
    const api = setupApi({ scopes: neededScopes(op), registry: ALL });
    revokeApiKey(api.db, api.key.id, "admin1", API_NOW);
    expect((await api.call(path, opts)).status).toBe(401);
  });

  it("expired key: 401", async () => {
    const api = setupApi({ scopes: neededScopes(op), key: { expiresInDays: 1 }, registry: ALL });
    expect((await api.call(path, { ...opts, now: new Date(API_NOW.getTime() + 2 * 86_400_000) })).status).toBe(401);
  });

  it("deactivated service account: 401", async () => {
    const api = setupApi({ scopes: neededScopes(op), registry: ALL });
    setServiceAccountActive(api.db, api.account.id, false, API_NOW);
    expect((await api.call(path, opts)).status).toBe(401);
  });

  it("a REAL session cookie without a key: 401 (cookies are ignored)", async () => {
    const api = setupApi({ scopes: neededScopes(op), registry: ALL });
    const human = await createHumanSession(api.db);
    // the cookie is genuine: Better Auth itself resolves it to the person
    expect(human.cookie).toMatch(/session_token=/);
    expect(human.userId).not.toBeNull();
    const r = await api.call(path, { ...opts, key: null, headers: { cookie: human.cookie } });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe("invalid_api_key");
  });

  it.each(["api_key", "key", "token"])("key in the query string (?%s=): 400", async (name) => {
    const api = setupApi({ scopes: neededScopes(op), registry: ALL });
    const r = await api.call(path, { ...opts, query: { ...opts.query, [name]: api.key.plaintext } });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("api_key_in_query");
  });

  it("kill switch (setting off): 503, with or without a valid key", async () => {
    const api = setupApi({ scopes: neededScopes(op), enabled: false, registry: ALL });
    expect((await api.call(path, opts)).status).toBe(503);
    expect((await api.call(path, { ...opts, key: null })).status).toBe(503);
  });

  it("kill switch (API_DISABLED=1): 503", async () => {
    const api = setupApi({ scopes: neededScopes(op), registry: ALL });
    process.env.API_DISABLED = "1";
    try {
      expect((await api.call(path, opts)).status).toBe(503);
    } finally {
      delete process.env.API_DISABLED;
    }
  });

  const needs = neededScopes(op);
  if (needs.length > 0) {
    it("missing scope: 403 with the missing scopes, and nothing runs", async () => {
      const unrelated = API_SCOPES.find((s) => !needs.includes(s.scope))!.scope;
      const api = setupApi({ scopes: [unrelated], registry: ALL });
      const r = await api.call(path, opts);
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe("insufficient_scope");
      expect(r.body.error.missingScopes.length).toBeGreaterThan(0);
      expect(api.db.select().from(apiAudit).all().at(-1)?.status).toBe(403);
    });
  }

  if (op.mutation) {
    it("mutation without Idempotency-Key: 428", async () => {
      const api = setupApi({ scopes: needs, registry: ALL });
      const r = await api.call(path, { ...opts, idempotencyKey: false });
      expect(r.status).toBe(428);
      expect(r.body.error.code).toBe("idempotency_key_required");
    });
    it("malformed Idempotency-Key: 400", async () => {
      const api = setupApi({ scopes: needs, registry: ALL });
      expect((await api.call(path, { ...opts, idempotencyKey: "short" })).status).toBe(400);
    });
  }

  if (op.ifMatch) {
    it("modification without If-Match: 428", async () => {
      const api = setupApi({ scopes: needs, registry: ALL });
      const r = await api.call(path, opts);
      expect(r.status).toBe(428);
      expect(r.body.error.code).toBe("precondition_required");
    });
  }

  it("every success answer is private, uncacheable, sniff-proof and has no CORS header", async () => {
    const api = setupApi({ scopes: needs, registry: ALL });
    const r = await api.call(path, { ...opts, ifMatch: "*" });
    expect(r.status).toBeLessThan(500);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect([...r.headers.keys()].filter((h) => h.startsWith("access-control-"))).toEqual([]);
  });
});
