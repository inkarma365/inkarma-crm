import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiAction, apiAudit, apiAuditAgg, apiIdempotency, apiKey, user } from "@/db/schema";
import { cleanupApi, flushAggregates, recordAggregate, resetAuditAggregates, writeAudit } from "@/server/api/audit";
import { createApiKey } from "@/server/api/keys";
import { createServiceAccount } from "@/server/api/service-accounts";
import type { NotifyPayload } from "@/server/deps";
import { createTestDb } from "../helpers/db";

const now = new Date("2026-12-08T10:00:20Z");
const DAY = 86_400_000;
const minute = new Date("2026-12-08T10:00:00Z");

beforeEach(() => resetAuditAggregates());

function setup() {
  const db = createTestDb();
  db.insert(user).values({ id: "admin1", name: "Admin", email: "a@x.it", role: "admin", createdAt: now, updatedAt: now }).run();
  db.insert(user).values({ id: "admin2", name: "Admin2", email: "a2@x.it", role: "admin", createdAt: now, updatedAt: now }).run();
  const acct = createServiceAccount(db, { name: "Agente" }, "admin1");
  return { db, acct };
}

describe("writeAudit", () => {
  it("writes one row, truncates the user agent to 200 characters, rounds the duration", () => {
    const { db } = setup();
    writeAudit(db, { apiKeyId: "k", userId: "u", requestId: "r1", method: "GET", operationId: "customers.list", status: 200, ip: "1.2.3.4", userAgent: "x".repeat(500), durationMs: 12.6, at: now });
    const row = db.select().from(apiAudit).get()!;
    expect(row).toMatchObject({ apiKeyId: "k", requestId: "r1", method: "GET", operationId: "customers.list", status: 200, ip: "1.2.3.4", durationMs: 13, at: now });
    expect(row.userAgent).toHaveLength(200);
    expect(row.resourceId).toBeNull();
    expect(row.errorCode).toBeNull();
  });

  it("has no column for bodies, queries or authorization headers", () => {
    const { db } = setup();
    writeAudit(db, { apiKeyId: "k", userId: "u", requestId: "r", method: "POST", status: 201, durationMs: 1 });
    const cols = Object.keys(db.select().from(apiAudit).get()!);
    expect(cols.some((c) => /body|query|header|authorization|secret|token/i.test(c))).toBe(false);
  });
});

describe("aggregates", () => {
  it("counts per minute, kind and subject, then writes and clears memory", () => {
    const { db } = setup();
    const t = now.getTime();
    for (let i = 0; i < 3; i++) recordAggregate("auth_fail", "ip:1.1.1.1", t);
    recordAggregate("auth_fail", "ip:2.2.2.2", t);
    recordAggregate("forbidden", "key:k1", t + 5_000);
    recordAggregate("auth_fail", "ip:1.1.1.1", t + 60_000); // next minute
    expect(db.select().from(apiAuditAgg).all()).toHaveLength(0); // nothing is written before the flush
    expect(flushAggregates(db)).toBe(4);
    const rows = db.select().from(apiAuditAgg).all();
    const get = (kind: string, subject: string, at: Date) => rows.find((r) => r.kind === kind && r.subject === subject && r.bucketMinute.getTime() === at.getTime())?.count;
    expect(get("auth_fail", "ip:1.1.1.1", minute)).toBe(3);
    expect(get("auth_fail", "ip:2.2.2.2", minute)).toBe(1);
    expect(get("forbidden", "key:k1", minute)).toBe(1);
    expect(get("auth_fail", "ip:1.1.1.1", new Date(minute.getTime() + 60_000))).toBe(1);
    expect(flushAggregates(db)).toBe(0);
  });

  it("a second flush in the same minute adds to the row (upsert, not overwrite)", () => {
    const { db } = setup();
    const t = now.getTime();
    recordAggregate("rate_limited", "key:k1", t);
    recordAggregate("rate_limited", "key:k1", t);
    flushAggregates(db);
    recordAggregate("rate_limited", "key:k1", t + 10_000);
    flushAggregates(db);
    const rows = db.select().from(apiAuditAgg).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(3);
  });

  it("a failed write keeps the counts for the next flush", () => {
    const { db } = setup();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    recordAggregate("auth_fail", "ip:1.1.1.1", now.getTime());
    const spy = vi.spyOn(db, "insert").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    expect(flushAggregates(db)).toBe(0);
    spy.mockRestore();
    err.mockRestore();
    expect(flushAggregates(db)).toBe(1);
    expect(db.select().from(apiAuditAgg).get()?.count).toBe(1);
  });
});

describe("cleanupApi", () => {
  const audit = (db: ReturnType<typeof setup>["db"], at: Date, id = `r-${at.getTime()}`) =>
    writeAudit(db, { apiKeyId: "k", userId: "u", requestId: id, method: "GET", status: 200, durationMs: 1, at });

  it("applies the retention of the spec: 90 days audit, 30 aggregates, 7 idempotency", async () => {
    const { db } = setup();
    audit(db, new Date(now.getTime() - 91 * DAY), "old");
    audit(db, new Date(now.getTime() - 89 * DAY), "new");
    for (const [d, subject] of [[31, "ip:old"], [29, "ip:new"]] as const) {
      db.insert(apiAuditAgg).values({ bucketMinute: new Date(now.getTime() - d * DAY), kind: "auth_fail", subject, count: 1 }).run();
    }
    for (const [d, key] of [[8, "old-key-1"], [6, "new-key-1"]] as const) {
      db.insert(apiIdempotency).values({ apiKeyId: "k", key, method: "POST", route: "/x", requestHash: "h", createdAt: new Date(now.getTime() - d * DAY) }).run();
    }
    const r = await cleanupApi(db, now);
    expect(r).toMatchObject({ audit: 1, agg: 1, idempotency: 1 });
    expect(db.select().from(apiAudit).all().map((x) => x.requestId)).toEqual(["new"]);
    expect(db.select().from(apiAuditAgg).all().map((x) => x.subject)).toEqual(["ip:new"]);
    expect(db.select().from(apiIdempotency).all().map((x) => x.key)).toEqual(["new-key-1"]);
  });

  it("pending actions older than 7 days become expired; newer and decided ones stay", async () => {
    const { db, acct } = setup();
    const ins = (id: string, status: "pending" | "done", ageDays: number) =>
      db.insert(apiAction).values({ id, apiKeyId: "k", userId: acct.id, kind: "quote.send", status, targetType: "job", targetId: "j", payload: {}, recipients: [], createdAt: new Date(now.getTime() - ageDays * DAY) }).run();
    ins("old-pending", "pending", 8);
    ins("new-pending", "pending", 6);
    ins("old-done", "done", 30);
    expect((await cleanupApi(db, now)).actionsExpired).toBe(1);
    const st = (id: string) => db.select().from(apiAction).where(eq(apiAction.id, id)).get()!;
    expect(st("old-pending").status).toBe("expired");
    expect(st("old-pending").decidedAt).toEqual(now);
    expect(st("new-pending").status).toBe("pending");
    expect(st("old-done").status).toBe("done");
  });

  describe("expiry warnings", () => {
    function keys() {
      const { db, acct } = setup();
      const mk = (days: number, name: string) => createApiKey(db, { name, userId: acct.id, scopes: ["jobs:read"], expiresInDays: days }, "admin1", now).key;
      return { db, mk, acct };
    }

    it("tells the admins once per key that expires within 7 days", async () => {
      const { db, mk } = keys();
      const soon = mk(5, "Agente soon");
      mk(30, "Agente later");
      const notify = vi.fn<(p: NotifyPayload) => Promise<void>>().mockResolvedValue();
      expect((await cleanupApi(db, now, { notify })).keyWarnings).toBe(1);
      expect(notify).toHaveBeenCalledTimes(1);
      const p = notify.mock.calls[0][0];
      expect(p.userIds.sort()).toEqual(["admin1", "admin2"]);
      expect(p.text!("it").body).toContain("Agente soon");
      expect(p.text!("it").body).toContain("5 giorni");
      expect(p.text!("hr").title).not.toBe(p.text!("it").title); // each admin reads their own language
      expect(p.url).toBe("/impostazioni/api");
      expect(db.select().from(apiKey).where(eq(apiKey.id, soon.id)).get()?.expiryWarnedAt).toEqual(now);
      expect((await cleanupApi(db, new Date(now.getTime() + 1000), { notify })).keyWarnings).toBe(0);
      expect(notify).toHaveBeenCalledTimes(1);
    });

    it("skips revoked and already expired keys; a key entering the window later is warned then", async () => {
      const { db, mk } = keys();
      const revoked = mk(3, "revoked");
      db.update(apiKey).set({ revokedAt: now }).where(eq(apiKey.id, revoked.id)).run();
      const notify = vi.fn<(p: NotifyPayload) => Promise<void>>().mockResolvedValue();
      const later = mk(20, "later");
      expect((await cleanupApi(db, now, { notify })).keyWarnings).toBe(0);
      const in14 = new Date(now.getTime() + 14 * DAY);
      expect((await cleanupApi(db, in14, { notify })).keyWarnings).toBe(1);
      expect(db.select().from(apiKey).where(eq(apiKey.id, later.id)).get()?.expiryWarnedAt).toEqual(in14);
      const past = new Date(now.getTime() + 40 * DAY);
      expect((await cleanupApi(db, past, { notify })).keyWarnings).toBe(0); // expired keys are not warned about
    });

    it("without notify deps the warnings are skipped and not marked; a failing notify does not throw", async () => {
      const { db, mk } = keys();
      const k = mk(2, "k");
      expect((await cleanupApi(db, now)).keyWarnings).toBe(0);
      expect(db.select().from(apiKey).where(eq(apiKey.id, k.id)).get()?.expiryWarnedAt).toBeNull();
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const notify = vi.fn<(p: NotifyPayload) => Promise<void>>().mockRejectedValue(new Error("smtp down"));
      expect((await cleanupApi(db, now, { notify })).keyWarnings).toBe(1);
      err.mockRestore();
    });
  });
});
