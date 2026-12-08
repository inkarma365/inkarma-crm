import { createHash } from "node:crypto";

/** JSON with object keys sorted at every level (undefined properties dropped, as JSON.stringify does). */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v instanceof Date) return v.toISOString();
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortKeys(o[k])]));
  }
  return v;
}

/** Strong ETag of a DTO: `"` + sha256 (base64url) of its canonical JSON + `"`. */
export function etagOf(dto: unknown): string {
  return `"${createHash("sha256").update(canonicalJson(dto)).digest("base64url")}"`;
}

export type IfMatch = "missing" | "match" | "mismatch";

/**
 * `If-Match` against the current DTO. Missing header → "missing" (the caller answers 428). A list of
 * ETags is accepted; the comparison is strong (a weak `W/` tag never matches). `*` is refused and
 * answers like a stale tag (412): an agent must send the ETag it read.
 */
export function checkIfMatch(header: string | null | undefined, currentDto: unknown): IfMatch {
  if (header === null || header === undefined || header.trim() === "") return "missing";
  const current = etagOf(currentDto);
  const tags = header.split(",").map((t) => t.trim());
  // `*` is refused: an agent must send the real ETag it read (optimistic locking is the point of If-Match)
  if (tags.includes("*")) return "mismatch";
  return tags.includes(current) ? "match" : "mismatch";
}
