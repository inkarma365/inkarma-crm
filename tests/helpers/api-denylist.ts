import { expect } from "vitest";

/**
 * The denylist of docs/api/DESIGN.md §8: no key and no string value of an API answer may match it.
 * Reusable by every operation test: run it on the body of a call made with a COMPLETE fixture (every
 * optional field filled), so a field that leaks has something to leak.
 */
export const DENYLIST = /token|secret|hash|password|signToken|publicToken|wa\.me|\/s\/|\/firma\/|\/t\//i;

/** Dotted paths (`items.0.untrusted.name`) of every key or string value that matches the denylist. */
export function denylistViolations(value: unknown, path = "$"): string[] {
  if (typeof value === "string") return DENYLIST.test(value) ? [`${path} = ${JSON.stringify(value.slice(0, 80))}`] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => denylistViolations(v, `${path}.${i}`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => [...(DENYLIST.test(k) ? [`${path}.${k} (key)`] : []), ...denylistViolations(v, `${path}.${k}`)]);
  }
  return [];
}

/** Fails, listing the offending paths, when the body of an answer matches the denylist. */
export function expectNoDenylisted(body: unknown): void {
  expect(denylistViolations(body)).toEqual([]);
}
