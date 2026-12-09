import { describe, expect, it } from "vitest";
import { registry } from "@/server/api/registry";

/** Operations that are legitimately open to any valid key: they read nothing of the CRM. Adding one needs a review. */
const NO_SCOPE_ALLOWLIST = ["me.get", "openapi.get"];

describe("registry guards", () => {
  it("an operation with scopes: [] is on the explicit allowlist", () => {
    const open = registry.filter((op) => Array.isArray(op.scopes) && op.scopes.length === 0).map((op) => op.id).sort();
    expect(open).toEqual([...NO_SCOPE_ALLOWLIST].sort());
  });

  it("an any-of scope list is never empty", () => {
    for (const op of registry) {
      const s = op.scopes as unknown;
      if (s && typeof s === "object" && !Array.isArray(s)) expect((s as { anyOf: string[] }).anyOf.length, op.id).toBeGreaterThan(0);
    }
  });

  it("every operation with {param} in its path declares a params schema covering each one", () => {
    for (const op of registry) {
      const names = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      if (names.length === 0) continue;
      const params = op.input.params;
      expect(params, `${op.id} has path parameters but no params schema`).toBeDefined();
      const shape = (params as unknown as { shape?: Record<string, unknown> }).shape ?? {};
      for (const n of names) expect(Object.keys(shape), `${op.id} params lacks {${n}}`).toContain(n);
    }
  });
});
