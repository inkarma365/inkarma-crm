import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { apiIdempotency } from "@/db/schema";
import { complete, claim, IDEMPOTENCY_TTL_MS, PENDING_MAX_MS, type ClaimInput } from "@/server/api/idempotency";
import { consumeQuota, DEFAULT_QUOTAS, quotaDay, quotaUsage } from "@/server/api/quota";
import { createTestDb } from "../helpers/db";

const T0 = new Date("2026-12-08T10:00:00Z");

describe("quota", () => {
  it("consumes up to the limit and refuses the rest, without consuming it", () => {
    const db = createTestDb();
    expect(consumeQuota(db, "k1", "approvals", 20, 30, T0)).toBe(true);
    expect(consumeQuota(db, "k1", "approvals", 10, 30, T0)).toBe(true);
    expect(consumeQuota(db, "k1", "approvals", 1, 30, T0)).toBe(false);
    expect(quotaUsage(db, "k1", quotaDay(T0)).approvals).toBe(30);
  });

  it("an amount over the limit in one go is refused and leaves the usage untouched", () => {
    const db = createTestDb();
    expect(consumeQuota(db, "k1", "drafts", 5, 10, T0)).toBe(true);
    expect(consumeQuota(db, "k1", "drafts", 6, 10, T0)).toBe(false);
    expect(quotaUsage(db, "k1", quotaDay(T0)).drafts).toBe(5);
    expect(consumeQuota(db, "k1", "drafts", 5, 10, T0)).toBe(true);
  });

  it("a limit of 0 refuses everything; 0 units always pass", () => {
    const db = createTestDb();
    expect(consumeQuota(db, "k1", "costly", 1, 0, T0)).toBe(false);
    expect(consumeQuota(db, "k1", "costly", 0, 0, T0)).toBe(true);
  });

  it("rejects a negative or fractional amount", () => {
    const db = createTestDb();
    expect(() => consumeQuota(db, "k1", "drafts", -1, 10, T0)).toThrow();
    expect(() => consumeQuota(db, "k1", "drafts", 1.5, 10, T0)).toThrow();
  });

  it("is per key, per bucket and per Europe/Rome day", () => {
    const db = createTestDb();
    expect(consumeQuota(db, "k1", "drafts", 10, 10, T0)).toBe(true);
    expect(consumeQuota(db, "k2", "drafts", 10, 10, T0)).toBe(true);
    expect(consumeQuota(db, "k1", "costly", 10, 10, T0)).toBe(true);
    // 22:30Z on 8 Dec is 23:30 in Rome (still the 8th); 23:30Z is 00:30 on the 9th
    expect(quotaDay(new Date("2026-12-08T22:30:00Z"))).toBe("2026-12-08");
    expect(quotaDay(new Date("2026-12-08T23:30:00Z"))).toBe("2026-12-09");
    expect(consumeQuota(db, "k1", "drafts", 10, 10, new Date("2026-12-08T22:30:00Z"))).toBe(false);
    expect(consumeQuota(db, "k1", "drafts", 10, 10, new Date("2026-12-08T23:30:00Z"))).toBe(true);
    expect(quotaUsage(db, "k1", "2026-12-09")).toMatchObject({ drafts: 10, costly: 0 });
  });

  it("many consecutive attempts never exceed the limit", () => {
    const db = createTestDb();
    let ok = 0;
    for (let i = 0; i < 50; i++) if (consumeQuota(db, "k1", "approvals", 1, 30, T0)) ok++;
    expect(ok).toBe(30);
    expect(quotaUsage(db, "k1", quotaDay(T0)).approvals).toBe(30);
  });

  it("usage of an unused day is all zeros and the defaults match the spec", () => {
    const db = createTestDb();
    expect(Object.values(quotaUsage(db, "k1", "2026-01-01")).every((n) => n === 0)).toBe(true);
    expect(DEFAULT_QUOTAS).toEqual({
      approvals: 30,
      drafts: 100,
      ai_tokens: 200_000,
      upload_bytes: 500 * 1024 * 1024,
      download_bytes: 2 * 1024 * 1024 * 1024,
      costly: 100,
    });
  });
});

const input = (over: Partial<ClaimInput> = {}): ClaimInput => ({
  apiKeyId: "k1",
  key: "idem-key-0001",
  method: "POST",
  route: "/tasks",
  requestHash: "hash-a",
  now: T0,
  ...over,
});

describe("idempotency", () => {
  it("first claim is new; a second with the same hash while pending is in_progress", () => {
    const db = createTestDb();
    expect(claim(db, input())).toEqual({ kind: "new" });
    expect(claim(db, input())).toEqual({ kind: "in_progress" });
  });

  it("after complete, the same hash replays the stored status and body", () => {
    const db = createTestDb();
    claim(db, input());
    complete(db, { apiKeyId: "k1", key: "idem-key-0001", status: 201, body: { task: { id: "t1" } } });
    expect(claim(db, input({ now: new Date(T0.getTime() + 1000) }))).toEqual({ kind: "replay", status: 201, body: { task: { id: "t1" } } });
  });

  it("a different hash on an existing key is a mismatch, pending or done", () => {
    const db = createTestDb();
    claim(db, input());
    expect(claim(db, input({ requestHash: "hash-b" }))).toEqual({ kind: "mismatch" });
    complete(db, { apiKeyId: "k1", key: "idem-key-0001", status: 200, body: {} });
    expect(claim(db, input({ requestHash: "hash-b" }))).toEqual({ kind: "mismatch" });
  });

  it("keys are per API key", () => {
    const db = createTestDb();
    expect(claim(db, input())).toEqual({ kind: "new" });
    expect(claim(db, input({ apiKeyId: "k2" }))).toEqual({ kind: "new" });
  });

  it("a pending claim older than 10 minutes becomes unknown, and stays unknown", () => {
    const db = createTestDb();
    claim(db, input());
    expect(claim(db, input({ now: new Date(T0.getTime() + PENDING_MAX_MS) }))).toEqual({ kind: "in_progress" });
    expect(claim(db, input({ now: new Date(T0.getTime() + PENDING_MAX_MS + 1) }))).toEqual({ kind: "unknown" });
    expect(db.select().from(apiIdempotency).where(eq(apiIdempotency.key, "idem-key-0001")).get()?.state).toBe("unknown");
    expect(claim(db, input({ now: new Date(T0.getTime() + 1000) }))).toEqual({ kind: "unknown" });
  });

  it("a late complete fills an unknown reservation, so a retry replays the real outcome", () => {
    const db = createTestDb();
    claim(db, input());
    claim(db, input({ now: new Date(T0.getTime() + PENDING_MAX_MS + 1) }));
    complete(db, { apiKeyId: "k1", key: "idem-key-0001", status: 200, body: { ok: true } });
    expect(claim(db, input({ now: new Date(T0.getTime() + PENDING_MAX_MS + 2) }))).toEqual({ kind: "replay", status: 200, body: { ok: true } });
  });

  it("complete does not overwrite a stored answer", () => {
    const db = createTestDb();
    claim(db, input());
    complete(db, { apiKeyId: "k1", key: "idem-key-0001", status: 200, body: { v: 1 } });
    complete(db, { apiKeyId: "k1", key: "idem-key-0001", status: 500, body: { v: 2 } });
    expect(claim(db, input())).toEqual({ kind: "replay", status: 200, body: { v: 1 } });
  });

  it("a reservation older than 7 days is dropped and the key can be used again", () => {
    const db = createTestDb();
    claim(db, input());
    complete(db, { apiKeyId: "k1", key: "idem-key-0001", status: 200, body: {} });
    expect(claim(db, input({ now: new Date(T0.getTime() + IDEMPOTENCY_TTL_MS - 1) })).kind).toBe("replay");
    expect(claim(db, input({ requestHash: "hash-b", now: new Date(T0.getTime() + IDEMPOTENCY_TTL_MS + 1) }))).toEqual({ kind: "new" });
  });

  it("stores a null body as null", () => {
    const db = createTestDb();
    claim(db, input());
    complete(db, { apiKeyId: "k1", key: "idem-key-0001", status: 204, body: undefined });
    expect(claim(db, input())).toEqual({ kind: "replay", status: 204, body: null });
  });
});
