import { beforeEach, describe, expect, it } from "vitest";
import {
  AUTH_BLOCK_MS,
  AUTH_MAX_IPS,
  authBlockedFor,
  authFailureEntries,
  consumeRate,
  rateLimitHeaders,
  recordAuthFailure,
  resetRateLimits,
} from "@/server/api/rate-limit";

const T0 = 1_800_000_000_000;

beforeEach(() => resetRateLimits());

describe("token bucket", () => {
  it("allows the class limit per minute, then refuses with Retry-After", () => {
    for (let i = 0; i < 30; i++) expect(consumeRate("k1", "write", 1, T0).ok).toBe(true);
    const r = consumeRate("k1", "write", 1, T0);
    expect(r.ok).toBe(false);
    expect(r.remaining).toBe(0);
    expect(r.retryAfterS).toBe(2); // 30 tokens/min = one every 2 s
  });

  it("limits are 120 / 30 / 10 per minute", () => {
    expect(consumeRate("k", "read", 1, T0).limit).toBe(120);
    expect(consumeRate("k", "write", 1, T0).limit).toBe(30);
    expect(consumeRate("k", "costly", 1, T0).limit).toBe(10);
    for (let i = 0; i < 9; i++) consumeRate("k", "costly", 1, T0);
    expect(consumeRate("k", "costly", 1, T0).ok).toBe(false);
    expect(consumeRate("k", "read", 1, T0).ok).toBe(true); // classes are separate
  });

  it("refills continuously and never beyond the capacity", () => {
    for (let i = 0; i < 10; i++) consumeRate("k", "costly", 1, T0);
    expect(consumeRate("k", "costly", 1, T0).ok).toBe(false);
    expect(consumeRate("k", "costly", 1, T0 + 6_000).ok).toBe(true); // 1 token / 6 s
    expect(consumeRate("k", "costly", 1, T0 + 6_000).ok).toBe(false);
    const full = consumeRate("k", "costly", 1, T0 + 10 * 60_000);
    expect(full.remaining).toBe(9);
  });

  it("buckets are per key", () => {
    for (let i = 0; i < 10; i++) consumeRate("a", "costly", 1, T0);
    expect(consumeRate("a", "costly", 1, T0).ok).toBe(false);
    expect(consumeRate("b", "costly", 1, T0).ok).toBe(true);
  });

  it("a batch takes n tokens or none; more than the capacity is refused", () => {
    expect(consumeRate("k", "read", 100, T0).ok).toBe(true);
    const r = consumeRate("k", "read", 30, T0);
    expect(r.ok).toBe(false);
    expect(r.remaining).toBe(20); // nothing was taken
    expect(consumeRate("k", "read", 20, T0).ok).toBe(true);
    expect(consumeRate("k2", "read", 121, T0).ok).toBe(false);
  });

  it("headers: policy, remaining, and Retry-After only on refusal", () => {
    const ok = rateLimitHeaders(consumeRate("k", "write", 1, T0));
    expect(ok["RateLimit-Policy"]).toBe("30;w=60");
    expect(ok.RateLimit).toBe("limit=30, remaining=29, reset=2");
    expect(ok["Retry-After"]).toBeUndefined();
    for (let i = 0; i < 29; i++) consumeRate("k", "write", 1, T0);
    expect(rateLimitHeaders(consumeRate("k", "write", 1, T0))["Retry-After"]).toBe("2");
  });
});

describe("authentication failure limiter", () => {
  it("20 failures within a minute block the IP for 15 minutes", () => {
    for (let i = 0; i < 19; i++) recordAuthFailure("1.1.1.1", T0 + i);
    expect(authBlockedFor("1.1.1.1", T0 + 100)).toBeNull();
    recordAuthFailure("1.1.1.1", T0 + 20);
    expect(authBlockedFor("1.1.1.1", T0 + 21)).toBe(900);
    expect(authBlockedFor("1.1.1.1", T0 + AUTH_BLOCK_MS - 1)).toBe(1);
    expect(authBlockedFor("1.1.1.1", T0 + 20 + AUTH_BLOCK_MS)).toBeNull();
    expect(authBlockedFor("2.2.2.2", T0 + 21)).toBeNull();
  });

  it("failures spread over more than a minute never reach the limit", () => {
    for (let i = 0; i < 100; i++) recordAuthFailure("1.1.1.1", T0 + i * 4_000);
    expect(authBlockedFor("1.1.1.1", T0 + 100 * 4_000)).toBeNull();
  });

  it("an unknown IP shares one entry", () => {
    for (let i = 0; i < 20; i++) recordAuthFailure(null, T0);
    expect(authBlockedFor(null, T0 + 1)).not.toBeNull();
    expect(authBlockedFor("1.1.1.1", T0 + 1)).toBeNull();
  });

  it("the map is an LRU capped at 10,000 IPs", () => {
    for (let i = 0; i < AUTH_MAX_IPS; i++) recordAuthFailure(`ip-${i}`, T0);
    expect(authFailureEntries()).toBe(AUTH_MAX_IPS);
    recordAuthFailure("ip-0", T0); // touched: now the most recent
    recordAuthFailure("new", T0); // evicts the least recently used: ip-1
    expect(authFailureEntries()).toBe(AUTH_MAX_IPS);
    for (let i = 0; i < 19; i++) recordAuthFailure("ip-0", T0); // ip-0 survived with its count: 2 + 19 = 21
    expect(authBlockedFor("ip-0", T0)).not.toBeNull();
    for (let i = 0; i < 19; i++) recordAuthFailure("ip-1", T0); // ip-1 was evicted: starts again at 0, ends at 19 (kept, it would be 20)
    expect(authBlockedFor("ip-1", T0)).toBeNull();
  });

  it("state lives on globalThis and resetRateLimits clears it", () => {
    consumeRate("k", "read", 1, T0);
    recordAuthFailure("1.1.1.1", T0);
    const g = globalThis as { __apiRateLimit?: { buckets: Map<string, unknown>; fails: Map<string, unknown> } };
    expect(g.__apiRateLimit?.buckets.size).toBe(1);
    resetRateLimits();
    expect(g.__apiRateLimit?.buckets.size).toBe(0);
    expect(authFailureEntries()).toBe(0);
  });
});
