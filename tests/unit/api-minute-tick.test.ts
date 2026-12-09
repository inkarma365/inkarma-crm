import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiAction, user } from "@/db/schema";
import {
  ANOMALY_THRESHOLD,
  INTERRUPTED_ACTION_ERROR,
  cleanupApi,
  failInterruptedActions,
  minuteTick,
  recordAggregate,
  resetAuditAggregates,
} from "@/server/api/audit";
import { createApiKey } from "@/server/api/keys";
import { createServiceAccount } from "@/server/api/service-accounts";
import type { NotifyPayload } from "@/server/deps";
import { createTestDb } from "../helpers/db";

const now = new Date("2026-12-08T10:00:20Z");
const MIN = 60_000;

beforeEach(() => resetAuditAggregates());

function setup() {
  const db = createTestDb();
  db.insert(user).values({ id: "admin1", name: "Admin", email: "a@x.it", role: "admin", createdAt: now, updatedAt: now }).run();
  db.insert(user).values({ id: "admin2", name: "Admin2", email: "a2@x.it", role: "admin", createdAt: now, updatedAt: now }).run();
  const acct = createServiceAccount(db, { name: "Agente" }, "admin1");
  const key = createApiKey(db, { name: "Agente prod", userId: acct.id, scopes: ["jobs:read"] }, "admin1", now).key;
  const notify = vi.fn<(p: NotifyPayload) => Promise<void>>().mockResolvedValue();
  return { db, acct, key, notify };
}

describe("approvals stuck in approved after a crash", () => {
  const insert = (db: ReturnType<typeof setup>["db"], userId: string, id: string, status: "approved" | "done", decidedAgoMin: number) =>
    db.insert(apiAction).values({
      id, apiKeyId: "k", userId, kind: "quote.send", status, targetType: "job", targetId: "j", payload: {}, recipients: [],
      createdAt: new Date(now.getTime() - 3 * 60 * MIN), decidedAt: new Date(now.getTime() - decidedAgoMin * MIN),
    }).run();
  const get = (db: ReturnType<typeof setup>["db"], id: string) => db.select().from(apiAction).where(eq(apiAction.id, id)).get()!;

  it("turns approved rows older than 15 minutes into failed with the fixed message; leaves the rest", () => {
    const { db, acct } = setup();
    insert(db, acct.id, "stuck", "approved", 16);
    insert(db, acct.id, "running", "approved", 5);
    insert(db, acct.id, "finished", "done", 60);
    expect(failInterruptedActions(db, now)).toBe(1);
    expect(get(db, "stuck")).toMatchObject({ status: "failed", error: INTERRUPTED_ACTION_ERROR });
    expect(INTERRUPTED_ACTION_ERROR).toMatch(/incert/);
    expect(get(db, "running").status).toBe("approved");
    expect(get(db, "finished").status).toBe("done");
    expect(failInterruptedActions(db, now)).toBe(0); // never touched again, never retried
  });

  it("the minute tick and the daily cleanup both do it", async () => {
    const { db, acct, notify } = setup();
    insert(db, acct.id, "a", "approved", 20);
    insert(db, acct.id, "b", "approved", 20);
    await minuteTick(db, now, { notify });
    expect(get(db, "a").status).toBe("failed");
    db.update(apiAction).set({ status: "approved" }).where(eq(apiAction.id, "b")).run();
    expect((await cleanupApi(db, now)).actionsInterrupted).toBe(1);
    expect(get(db, "b").status).toBe("failed");
  });
});

describe("grouped anomaly notifications", () => {
  const burst = (keyId: string, n: number, at = now.getTime()) => {
    for (let i = 0; i < n; i++) recordAggregate(i % 3 === 0 ? "auth_fail" : i % 3 === 1 ? "forbidden" : "rate_limited", `key:${keyId}`, at);
  };

  it("sums 401, 403 and 429 of the last hour per key and tells the admins above the threshold", async () => {
    const { db, key, notify } = setup();
    burst(key.id, ANOMALY_THRESHOLD + 1);
    await minuteTick(db, now, { notify });
    expect(notify).toHaveBeenCalledTimes(1);
    const p = notify.mock.calls[0][0];
    expect([...p.userIds].sort()).toEqual(["admin1", "admin2"]);
    expect(p.text!("it").body).toContain("Agente prod");
    expect(p.url).toBe("/impostazioni/api");
  });

  it("stays quiet at or below the threshold, and ignores ip subjects", async () => {
    const { db, key, notify } = setup();
    burst(key.id, ANOMALY_THRESHOLD);
    for (let i = 0; i < 100; i++) recordAggregate("auth_fail", "ip:1.2.3.4", now.getTime());
    await minuteTick(db, now, { notify });
    expect(notify).not.toHaveBeenCalled();
  });

  it("at most one notification per key per hour, then again", async () => {
    const { db, key, notify } = setup();
    burst(key.id, 30);
    await minuteTick(db, now, { notify });
    burst(key.id, 30, now.getTime() + 5 * MIN);
    await minuteTick(db, new Date(now.getTime() + 5 * MIN), { notify });
    expect(notify).toHaveBeenCalledTimes(1);
    const later = new Date(now.getTime() + 61 * MIN);
    burst(key.id, 30, later.getTime());
    await minuteTick(db, later, { notify });
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("failures older than one hour do not count; each key is counted on its own", async () => {
    const { db, key, notify } = setup();
    burst(key.id, 15, now.getTime() - 2 * 60 * MIN);
    burst(key.id, 15, now.getTime());
    burst("other-key", 15);
    await minuteTick(db, now, { notify });
    expect(notify).not.toHaveBeenCalled();
  });

  it("never sends to service accounts, and a failing notify does not throw", async () => {
    const { db, key, acct, notify } = setup();
    burst(key.id, 30);
    await minuteTick(db, now, { notify });
    expect(notify.mock.calls[0][0].userIds).not.toContain(acct.id);
    resetAuditAggregates();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = vi.fn<(p: NotifyPayload) => Promise<void>>().mockRejectedValue(new Error("smtp down"));
    burst(key.id, 30, now.getTime() + 2 * 60 * MIN);
    await expect(minuteTick(db, new Date(now.getTime() + 2 * 60 * MIN), { notify: failing })).resolves.toBeUndefined();
    expect(failing).toHaveBeenCalledTimes(1);
  });
});
