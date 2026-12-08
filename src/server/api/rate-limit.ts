/**
 * In-memory rate limiting (docs/api/DESIGN.md §5, steps 3 and 4). State lives on `globalThis` so it
 * survives HMR and is shared by separate bundles; it is per process (one Node process serves the CRM).
 * Every function takes the clock as `nowMs` (default `Date.now()`) so tests control time.
 */

export type RateClass = "read" | "write" | "costly" | "triage";

/** Tokens per minute, per key and class. */
export const RATE_LIMITS: Record<RateClass, number> = { read: 120, write: 30, costly: 10, triage: 300 };

export const AUTH_FAIL_LIMIT = 20;
export const AUTH_FAIL_WINDOW_MS = 60_000;
export const AUTH_BLOCK_MS = 15 * 60_000;
export const AUTH_MAX_IPS = 10_000;

type Bucket = { tokens: number; at: number };
type FailEntry = { windowStart: number; count: number; blockedUntil: number };
type State = { buckets: Map<string, Bucket>; fails: Map<string, FailEntry> };

const g = globalThis as { __apiRateLimit?: State };
function state(): State {
  return (g.__apiRateLimit ??= { buckets: new Map(), fails: new Map() });
}

/** Clears all counters (tests). */
export function resetRateLimits(): void {
  g.__apiRateLimit = { buckets: new Map(), fails: new Map() };
}

export type RateResult = {
  ok: boolean;
  limit: number;
  /** Whole tokens left after this request. */
  remaining: number;
  /** Seconds until the bucket is full again. */
  resetS: number;
  /** Seconds to wait before `n` tokens are available (0 when ok). */
  retryAfterS: number;
};

/**
 * Token bucket per key and class: capacity = the per-minute limit, refilled continuously. Takes `n`
 * tokens (a batch counts one per id) or none at all.
 */
export function consumeRate(apiKeyId: string, cls: RateClass, n = 1, nowMs: number = Date.now()): RateResult {
  const limit = RATE_LIMITS[cls];
  const perMs = limit / 60_000;
  const buckets = state().buckets;
  const id = `${apiKeyId}:${cls}`;
  const b = buckets.get(id) ?? { tokens: limit, at: nowMs };
  b.tokens = Math.min(limit, b.tokens + Math.max(0, nowMs - b.at) * perMs);
  b.at = nowMs;
  buckets.set(id, b);
  const cost = Math.max(1, Math.floor(n));
  if (cost > limit) return { ok: false, limit, remaining: Math.floor(b.tokens), resetS: secondsToFull(b, limit, perMs), retryAfterS: 60 };
  if (b.tokens >= cost) {
    b.tokens -= cost;
    return { ok: true, limit, remaining: Math.floor(b.tokens), resetS: secondsToFull(b, limit, perMs), retryAfterS: 0 };
  }
  return {
    ok: false,
    limit,
    remaining: Math.floor(b.tokens),
    resetS: secondsToFull(b, limit, perMs),
    retryAfterS: Math.max(1, Math.ceil((cost - b.tokens) / perMs / 1000)),
  };
}

function secondsToFull(b: Bucket, limit: number, perMs: number): number {
  return Math.ceil((limit - b.tokens) / perMs / 1000);
}

/** `RateLimit-Policy` and `RateLimit` headers (the IETF draft form), plus `Retry-After` on refusal. */
export function rateLimitHeaders(r: RateResult): Record<string, string> {
  const h: Record<string, string> = {
    "RateLimit-Policy": `${r.limit};w=60`,
    RateLimit: `limit=${r.limit}, remaining=${r.remaining}, reset=${r.resetS}`,
  };
  if (!r.ok) h["Retry-After"] = String(r.retryAfterS);
  return h;
}

// ── authentication failures per IP ───────────────────────────────────────────────────────────

/** An unknown IP (no trusted header) shares one entry: it fails closed rather than unlimited. */
const ipKey = (ip: string | null) => ip ?? "unknown";

/** Seconds the IP is blocked for, or null when it may try. Call before verifying the key. */
export function authBlockedFor(ip: string | null, nowMs: number = Date.now()): number | null {
  const e = state().fails.get(ipKey(ip));
  if (!e || e.blockedUntil <= nowMs) return null;
  return Math.ceil((e.blockedUntil - nowMs) / 1000);
}

/** Counts a failed authentication; the 20th within a minute starts a 15-minute block. LRU of 10,000 IPs. */
export function recordAuthFailure(ip: string | null, nowMs: number = Date.now()): void {
  const fails = state().fails;
  const k = ipKey(ip);
  const prev = fails.get(k);
  const e: FailEntry =
    prev && nowMs - prev.windowStart < AUTH_FAIL_WINDOW_MS ? prev : { windowStart: nowMs, count: 0, blockedUntil: prev?.blockedUntil ?? 0 };
  e.count++;
  if (e.count >= AUTH_FAIL_LIMIT) e.blockedUntil = nowMs + AUTH_BLOCK_MS;
  fails.delete(k); // re-insert: most recently used last
  fails.set(k, e);
  while (fails.size > AUTH_MAX_IPS) {
    const oldest = fails.keys().next().value;
    if (oldest === undefined) break;
    fails.delete(oldest);
  }
}

/** Size of the failure map (tests). */
export function authFailureEntries(): number {
  return state().fails.size;
}
