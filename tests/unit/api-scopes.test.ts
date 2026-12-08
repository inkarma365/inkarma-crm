import { describe, expect, it } from "vitest";
import { API_SCOPES, PRESETS, hasScopes, isApiScope, missingScopes, needsSeparationWarning } from "@/server/api/scopes";

describe("scopes", () => {
  it("every scope has an Italian description and the high-risk set matches the spec", () => {
    expect(API_SCOPES).toHaveLength(24);
    expect(new Set(API_SCOPES.map((s) => s.scope)).size).toBe(24);
    for (const s of API_SCOPES) expect(s.description.length).toBeGreaterThan(10);
    expect(API_SCOPES.filter((s) => s.highRisk).map((s) => s.scope).sort()).toEqual(
      ["customers:contact", "files:share", "jobs:close", "jobs:notify", "mail:ai", "mail:read"].sort(),
    );
  });

  it("isApiScope", () => {
    expect(isApiScope("jobs:read")).toBe(true);
    expect(isApiScope("jobs:delete")).toBe(false);
    expect(isApiScope(3)).toBe(false);
  });

  it("presets: read-only has every *:read but mail:read, operational adds the writes, none has a high-risk scope", () => {
    const ro = [...PRESETS.readOnly.scopes].sort();
    expect(ro).toEqual(["calendar:read", "catalog:read", "customers:read", "domains:read", "files:read", "jobs:read", "services:read", "tasks:read"]);
    const op = new Set<string>(PRESETS.operational.scopes);
    for (const s of ro) expect(op.has(s)).toBe(true);
    for (const s of ["customers:write", "services:write", "jobs:write", "tasks:write", "calendar:write", "domains:write"]) expect(op.has(s)).toBe(true);
    expect(op.size).toBe(ro.length + 6);
    for (const s of API_SCOPES.filter((x) => x.highRisk)) expect(op.has(s.scope)).toBe(false);
    expect(op.has("customers:documents")).toBe(false);
  });

  it("hasScopes and missingScopes: all of", () => {
    expect(hasScopes(["jobs:read", "jobs:write"], ["jobs:read"])).toBe(true);
    expect(hasScopes(["jobs:read"], ["jobs:read", "jobs:write"])).toBe(false);
    expect(missingScopes(["jobs:read"], ["jobs:read", "jobs:write", "tasks:read"])).toEqual(["jobs:write", "tasks:read"]);
    expect(hasScopes([], [])).toBe(true);
  });

  it("any-of requirement", () => {
    const req = { anyOf: ["jobs:notify", "files:share"] } as const;
    expect(hasScopes(["files:share"], req)).toBe(true);
    expect(hasScopes(["jobs:notify"], req)).toBe(true);
    expect(hasScopes(["jobs:read"], req)).toBe(false);
    expect(missingScopes(["jobs:read"], req)).toEqual(["jobs:notify", "files:share"]);
    expect(missingScopes(["jobs:notify"], req)).toEqual([]);
  });

  it("separation warning: mail:read with a third-party scope", () => {
    expect(needsSeparationWarning(["mail:read", "jobs:notify"])).toBe(true);
    expect(needsSeparationWarning(["mail:read", "files:share"])).toBe(true);
    expect(needsSeparationWarning(["mail:read", "customers:contact"])).toBe(true);
    expect(needsSeparationWarning(["mail:read", "mail:draft"])).toBe(false);
    expect(needsSeparationWarning(["jobs:notify", "files:share"])).toBe(false);
  });
});
