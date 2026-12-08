import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiAction, apiAuditAgg } from "@/db/schema";
import { recordAggregate, resetAuditAggregates } from "@/server/api/audit";
import { API_FLUSH_MS, startApiWorker } from "@/server/api/worker";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

const now = new Date("2026-12-08T10:00:00Z");

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetAuditAggregates();
});

describe("api worker", () => {
  it("starts once, flushes aggregates every minute and runs the daily cleanup after a minute", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const db = createTestDb();
    const { deps } = testDeps({ now: () => new Date() });
    db.insert(apiAction)
      .values({ id: "old", apiKeyId: "k", userId: "u", kind: "quote.send", status: "pending", targetType: "job", targetId: "j", payload: {}, recipients: [], createdAt: new Date(now.getTime() - 8 * 86_400_000) })
      .run();
    const getDb = vi.fn(() => db);
    stop = startApiWorker(getDb, () => deps);
    expect(startApiWorker(vi.fn(), () => deps)).toBe(stop);

    recordAggregate("auth_fail", "ip:1.1.1.1", Date.now());
    await vi.advanceTimersByTimeAsync(API_FLUSH_MS);
    expect(db.select().from(apiAuditAgg).all()).toHaveLength(1);
    expect(db.select().from(apiAction).where(eq(apiAction.id, "old")).get()?.status).toBe("expired"); // cleanup ran at 60 s

    vi.setSystemTime(new Date(now.getTime() + API_FLUSH_MS));
    recordAggregate("auth_fail", "ip:1.1.1.1", Date.now());
    await vi.advanceTimersByTimeAsync(API_FLUSH_MS);
    expect(db.select().from(apiAuditAgg).all()).toHaveLength(2);

    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("logs a failing flush and keeps going", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { deps } = testDeps({ now: () => new Date() });
    stop = startApiWorker(() => {
      throw new Error("db gone");
    }, () => deps);
    await vi.advanceTimersByTimeAsync(2 * API_FLUSH_MS);
    expect(log).toHaveBeenCalledWith("[api] aggregati:", "db gone");
    expect(log).toHaveBeenCalledWith("[api] pulizia:", "db gone");
  });
});
