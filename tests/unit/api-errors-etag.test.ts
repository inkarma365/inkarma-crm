import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { UserError } from "@/server/errors";
import {
  type ApiError,
  insufficientScope,
  invalidApiKey,
  mapServiceError,
  notFound,
  quotaExceeded,
  rateLimited,
  toErrorResponse,
  validation,
} from "@/server/api/errors";
import { canonicalJson, checkIfMatch, etagOf } from "@/server/api/etag";

afterEach(() => vi.restoreAllMocks());

describe("errors", () => {
  it("factories carry the documented status and code", () => {
    const rows: [ApiError, number, string][] = [
      [notFound(), 404, "not_found"],
      [invalidApiKey(), 401, "invalid_api_key"],
      [insufficientScope(["jobs:read"]), 403, "insufficient_scope"],
      [rateLimited(3), 429, "rate_limited"],
      [quotaExceeded("drafts"), 429, "quota_exceeded"],
    ];
    for (const [e, status, code] of rows) {
      expect(e.status).toBe(status);
      expect(e.code).toBe(code);
    }
  });

  it("toErrorResponse: shape, missing scopes, Retry-After", () => {
    const r = toErrorResponse(insufficientScope(["jobs:write", "tasks:write"]), "req-1");
    expect(r.status).toBe(403);
    expect(r.body).toEqual({
      error: { code: "insufficient_scope", message: "Missing scope: jobs:write, tasks:write", missingScopes: ["jobs:write", "tasks:write"] },
      requestId: "req-1",
    });
    expect(toErrorResponse(rateLimited(2.2), "r").headers["Retry-After"]).toBe("3");
  });

  it("validation: dotted paths, one message per field", () => {
    const res = z.object({ a: z.object({ b: z.string() }), c: z.number() }).strict().safeParse({ a: { b: 1 }, c: "x", d: 1 });
    expect(res.success).toBe(false);
    if (res.success) return;
    const e = validation(res.error);
    expect(e.status).toBe(422);
    expect(e.code).toBe("validation_failed");
    expect(Object.keys(e.fields ?? {}).sort()).toEqual(["_", "a.b", "c"]);
    expect(toErrorResponse(e, "r").body).toMatchObject({ error: { fields: { c: expect.any(String) } } });
  });

  it("an unmapped UserError is 422 unprocessable with the service message", () => {
    const r = toErrorResponse(new UserError("Progetto chiuso"), "r");
    expect(r.status).toBe(422);
    expect(r.body).toEqual({ error: { code: "unprocessable", message: "Progetto chiuso" }, requestId: "r" });
  });

  it("an unknown error is 500 internal_error, no details, logged", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = toErrorResponse(new Error("SQLITE_CORRUPT secret path /data/x"), "r");
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toMatch(/SQLITE|secret|\/data/);
    expect(r.body).toMatchObject({ error: { code: "internal_error" } });
    expect(log).toHaveBeenCalledOnce();
  });

  it("mapServiceError: explicit map by message, ApiError passes through, fallbacks otherwise", () => {
    const map = { FORBIDDEN_CONST: notFound(), OTHER: () => quotaExceeded("x") };
    expect(mapServiceError(new UserError("FORBIDDEN_CONST"), map).status).toBe(404);
    expect(mapServiceError(new UserError("OTHER"), map).code).toBe("quota_exceeded");
    expect(mapServiceError(new UserError("not mapped"), map).code).toBe("unprocessable");
    const api = rateLimited(1);
    expect(mapServiceError(api, map)).toBe(api);
    expect(mapServiceError(new UserError("toString"), map).code).toBe("unprocessable"); // no prototype lookups
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(mapServiceError(new Error("x"), map).status).toBe(500);
  });
});

describe("etag", () => {
  it("canonical JSON sorts keys at every level", () => {
    expect(canonicalJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[{"y":2,"z":1}]},"b":1}');
  });

  it("is a quoted base64url sha256, independent of key order, sensitive to content", () => {
    const e = etagOf({ id: "1", n: 2 });
    expect(e).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
    expect(etagOf({ n: 2, id: "1" })).toBe(e);
    expect(etagOf({ id: "1", n: 3 })).not.toBe(e);
  });

  it("checkIfMatch", () => {
    const dto = { id: "1", v: 1 };
    const e = etagOf(dto);
    expect(checkIfMatch(e, dto)).toBe("match");
    expect(checkIfMatch(`"zzz", ${e}`, dto)).toBe("match");
    expect(checkIfMatch("*", dto)).toBe("mismatch");
    expect(checkIfMatch(`*, ${e}`, dto)).toBe("mismatch");
    expect(checkIfMatch(etagOf({ id: "1", v: 2 }), dto)).toBe("mismatch");
    expect(checkIfMatch(`W/${e}`, dto)).toBe("mismatch");
    expect(checkIfMatch(null, dto)).toBe("missing");
    expect(checkIfMatch("  ", dto)).toBe("missing");
  });
});
