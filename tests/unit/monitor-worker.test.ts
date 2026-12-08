import { afterEach, describe, expect, it, vi } from "vitest";
import { customer, domainCheck, domainName } from "@/db/schema";
import { refreshDueWhois } from "@/server/domain-lookup";
import { runGoogleCalendarSync } from "@/server/google-calendar/sync";
import { runHealthTick } from "@/server/health";
import { purgeOldChecks, runUptimeTick, startMonitorWorker } from "@/server/monitor-worker";
import { runRenewalReminders } from "@/server/renewal-reminders";
import type { SiteCheck } from "@/server/uptime";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

vi.mock("@/server/domain-lookup", () => ({ refreshDueWhois: vi.fn() }));
vi.mock("@/server/renewal-reminders", () => ({ runRenewalReminders: vi.fn() }));
vi.mock("@/server/files/shares", () => ({ runShareMaintenance: vi.fn() }));
vi.mock("@/server/google-calendar/sync", () => ({ runGoogleCalendarSync: vi.fn() }));
vi.mock("@/server/health", () => ({ runHealthTick: vi.fn(), purgeOldHealthChecks: vi.fn() }));

const now = new Date("2026-12-06T09:00:00Z");
const online: SiteCheck = {
  status: "online", httpStatus: 200, responseMs: 12, error: null, finalUrl: null, sslExpiresAt: null, sslIssuer: null,
};

function fixture(count: number) {
  const db = createTestDb();
  db.insert(customer).values({ id: "c1", kind: "privato", name: "Cliente", createdAt: now }).run();
  for (let i = 0; i < count; i++) {
    db.insert(domainName).values({
      id: `d${i}`, name: `example${i}.it`, customerId: "c1", createdById: "admin",
      createdAt: now, updatedAt: now, monitorEnabled: i < count - 1,
    }).run();
  }
  return db;
}

let stopWorker: (() => void) | undefined;
afterEach(() => {
  stopWorker?.();
  stopWorker = undefined;
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("monitor worker", () => {
  it("checks only enabled domains, at most eight at once, and continues after one failure", async () => {
    const db = fixture(12);
    const { deps } = testDeps();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const gate = Promise.withResolvers<void>();
    const checkSite = vi.fn(async (url: string) => {
      await gate.promise;
      if (url === "https://example0.it/") throw new Error("controllo fallito");
      return online;
    });
    const tick = runUptimeTick(db, deps, { checkSite });
    expect(checkSite).toHaveBeenCalledTimes(8);
    gate.resolve();
    await tick;
    expect(checkSite).toHaveBeenCalledTimes(11);
    expect(checkSite).not.toHaveBeenCalledWith("https://example11.it/");
    expect(db.select().from(domainCheck).all()).toHaveLength(10);
    expect(log).toHaveBeenCalledExactlyOnceWith("[monitor] uptime d0:", "controllo fallito");
  });

  it("purges only checks strictly older than 30 days", () => {
    const db = fixture(1);
    const limit = now.getTime() - 30 * 24 * 60 * 60_000;
    db.insert(domainCheck).values([
      { id: "old", domainId: "d0", at: new Date(limit - 1), status: "online" },
      { id: "edge", domainId: "d0", at: new Date(limit), status: "offline" },
      { id: "new", domainId: "d0", at: now, status: "errore" },
    ]).run();
    expect(purgeOldChecks(db, now)).toBe(1);
    expect(db.select().from(domainCheck).all().map(({ id }) => id)).toEqual(["edge", "new"]);
  });

  it("starts once, skips overlapping WHOIS ticks, and still runs other steps on schedule", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const db = fixture(1);
    const { deps } = testDeps({ now: () => new Date() });
    const getDb = vi.fn(() => db);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const whois = Promise.withResolvers<number>();
    vi.mocked(refreshDueWhois).mockReturnValueOnce(whois.promise);
    vi.mocked(runRenewalReminders).mockImplementationOnce(() => { throw new Error("promemoria falliti"); });
    stopWorker = startMonitorWorker(getDb, () => deps);
    const secondGetDb = vi.fn(() => db);
    expect(startMonitorWorker(secondGetDb, () => deps)).toBe(stopWorker);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(getDb).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(getDb).toHaveBeenCalledTimes(7); // uptime, WHOIS, reminders, shares, server health, Google Calendar, purge
    expect(log).toHaveBeenCalledExactlyOnceWith("[monitor] promemoria:", "promemoria falliti");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    // the server health step ticks every 30 s (it decides itself whether a round is due): leave it out
    // Google Calendar: at 0, 2 and 4 minutes; uptime: at 0 and 5
    expect(vi.mocked(runGoogleCalendarSync)).toHaveBeenCalledTimes(3);
    expect(getDb.mock.calls.length - vi.mocked(runHealthTick).mock.calls.length).toBe(9);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(refreshDueWhois).toHaveBeenCalledTimes(1);
    expect(runRenewalReminders).toHaveBeenCalledTimes(2);
    whois.resolve(1);
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(refreshDueWhois).toHaveBeenCalledTimes(2);
    expect(secondGetDb).not.toHaveBeenCalled();
    db.insert(domainCheck).values({ id: "old", domainId: "d0", at: new Date(0), status: "online" }).run();
    await vi.advanceTimersByTimeAsync((24 * 60 - 30) * 60_000 - 1);
    expect(db.select().from(domainCheck).all()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(db.select().from(domainCheck).all()).toHaveLength(0);
    stopWorker();
    expect(vi.getTimerCount()).toBe(0);
  });
});
