import { describe, expect, it } from "vitest";
import {
  incidents, nonUpRuns, roundStates, timelineBuckets, uptimePercent, formatMinutes, TIMELINE_BUCKET_MS, type Round,
} from "@/domain/health";
import { DEFAULT_SETTINGS } from "@/domain/defaults";
import { healthSettingsSchema, isHealthHost } from "@/domain/settings-validation";
import { createTestDb } from "../helpers/db";
import { getSettings, updateSettings } from "@/server/settings";

const MIN = 60_000;
const t0 = Date.parse("2026-12-06T09:00:00Z");
const round = (i: number, passed: number, total = 2, certDaysLeft: number | null = null): Round => ({ at: t0 + i * 2 * MIN, total, passed, certDaysLeft });

describe("roundStates", () => {
  it("is up when every check passes", () => {
    expect(roundStates([round(0, 2)], 2)).toEqual(["up"]);
  });

  it("is degraded when some checks fail", () => {
    expect(roundStates([round(0, 1)], 2)).toEqual(["degraded"]);
  });

  it("is down only after N consecutive rounds with every check failing", () => {
    expect(roundStates([round(0, 0), round(1, 0), round(2, 0)], 2)).toEqual(["degraded", "down", "down"]);
    expect(roundStates([round(0, 0), round(1, 1), round(2, 0)], 2)).toEqual(["degraded", "degraded", "degraded"]);
    expect(roundStates([round(0, 0)], 1)).toEqual(["down"]);
  });

  it("recovers as soon as a round passes", () => {
    expect(roundStates([round(0, 0), round(1, 0), round(2, 2)], 2)).toEqual(["degraded", "down", "up"]);
  });

  it("is degraded when a certificate expires in fewer than 14 days", () => {
    expect(roundStates([round(0, 2, 2, 13), round(1, 2, 2, 14), round(2, 2, 2, null)], 2)).toEqual(["degraded", "up", "up"]);
  });
});

describe("timeline, uptime and incidents", () => {
  const now = t0 + 60 * MIN;
  const rounds = [round(0, 2), round(1, 0), round(2, 0), round(3, 2), round(4, 1)];
  const states = roundStates(rounds, 2);

  it("buckets 24 hours in 15 minutes, worst state wins, empty buckets have no state", () => {
    const buckets = timelineBuckets(rounds, states, now);
    expect(buckets).toHaveLength(96);
    expect(buckets.at(-1)!.start).toBe(Math.floor(now / TIMELINE_BUCKET_MS) * TIMELINE_BUCKET_MS);
    const bucket = buckets.find((b) => b.start === Math.floor(t0 / TIMELINE_BUCKET_MS) * TIMELINE_BUCKET_MS)!;
    expect(bucket.state).toBe("down"); // rounds 0-3 (09:00-09:06) share the first bucket
    expect(buckets[0].state).toBeNull();
  });

  it("computes the share of rounds not down, floored to two decimals", () => {
    expect(states).toEqual(["up", "degraded", "down", "up", "degraded"]);
    expect(uptimePercent(rounds, states, 0)).toBe(80);
    expect(uptimePercent(rounds, states, t0 + 100 * MIN)).toBeNull();
    const many = Array.from({ length: 3 }, (_, i) => round(i, 2));
    expect(uptimePercent([...many, round(3, 0), round(4, 0)], [...roundStates(many, 2), "degraded", "down"], 0)).toBe(80);
    const ninetyNine = Array.from({ length: 999 }, (_, i) => round(i, 2));
    expect(uptimePercent([...ninetyNine, round(999, 0)], [...ninetyNine.map(() => "up" as const), "down"], 0)).toBe(99.9);
  });

  it("lists incidents with the worst state and the first round back up", () => {
    expect(incidents(rounds, states, 0)).toEqual([
      { state: "down", start: rounds[1].at, end: rounds[3].at },
      { state: "degraded", start: rounds[4].at, end: null },
    ]);
  });

  it("formats durations in Italian", () => {
    expect([0, 5, 65, 3000].map(formatMinutes)).toEqual(["meno di un minuto", "5 min", "1 h 05 min", "2 g 2 h"]);
  });
});

describe("health settings validation", () => {
  const target = (over: Record<string, unknown> = {}) => ({
    id: "t1", label: "Posta", host: "mail.example.com", checks: [{ id: "c1", kind: "https", path: "/" }], ...over,
  });
  const settings = (over: Record<string, unknown> = {}) => ({ ...DEFAULT_SETTINGS.health, targets: [target()], ...over });

  it("defaults to no targets, every 2 minutes, down after 2 failures", () => {
    expect(DEFAULT_SETTINGS.health).toEqual({ targets: [], checkEveryMinutes: 2, downAfterFailures: 2, alertUserIds: [], alertOnRecovery: true });
    expect(getSettings(createTestDb()).health).toEqual(DEFAULT_SETTINGS.health);
  });

  it("accepts hostnames and IP literals, nothing else", () => {
    for (const host of ["mail.example.com", "localhost", "127.0.0.1", "2001:db8::1", "a-b.example.com."]) expect(isHealthHost(host), host).toBe(true);
    for (const host of ["", "https://example.com", "example.com:443", "example.com/path", "user@example.com", "exa mple.com", "-bad.example.com", "a..b"]) {
      expect(isHealthHost(host), host).toBe(false);
    }
  });

  it("validates the three kinds of check", () => {
    const checks = [
      { id: "a", kind: "https", path: "/health", expectStatus: 204 },
      { id: "b", kind: "tcp", port: 465, tls: true, label: "SMTPS" },
      { id: "c", kind: "dns" },
    ];
    expect(healthSettingsSchema.safeParse(settings({ targets: [target({ checks })] })).success).toBe(true);
    for (const bad of [
      { id: "a", kind: "https", path: "health" },
      { id: "a", kind: "https", path: "/", expectStatus: 99 },
      { id: "a", kind: "tcp", port: 0, tls: true, label: "x" },
      { id: "a", kind: "tcp", port: 70000, tls: true, label: "x" },
      { id: "a", kind: "tcp", port: 22, tls: false, label: "" },
      { id: "a", kind: "ftp" },
    ]) {
      expect(healthSettingsSchema.safeParse(settings({ targets: [target({ checks: [bad] })] })).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("limits targets (20) and checks (8), refuses duplicate ids and a bad host", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => target({ id: `t${i}` }));
    expect(healthSettingsSchema.safeParse(settings({ targets: many(20) })).success).toBe(true);
    expect(healthSettingsSchema.safeParse(settings({ targets: many(21) })).success).toBe(false);
    const checks = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, kind: "dns" }));
    expect(healthSettingsSchema.safeParse(settings({ targets: [target({ checks: checks(8) })] })).success).toBe(true);
    expect(healthSettingsSchema.safeParse(settings({ targets: [target({ checks: checks(9) })] })).success).toBe(false);
    expect(healthSettingsSchema.safeParse(settings({ targets: [target({ checks: [] })] })).success).toBe(false);
    expect(healthSettingsSchema.safeParse(settings({ targets: [target(), target()] })).success).toBe(false);
    expect(healthSettingsSchema.safeParse(settings({ targets: [target({ checks: [...checks(1), ...checks(1)] })] })).success).toBe(false);
    expect(healthSettingsSchema.safeParse(settings({ targets: [target({ host: "http://x.example.com" })] })).success).toBe(false);
    expect(healthSettingsSchema.safeParse(settings({ checkEveryMinutes: 0 })).success).toBe(false);
    expect(healthSettingsSchema.safeParse(settings({ downAfterFailures: 13 })).success).toBe(false);
  });

  it("is stored through updateSettings and replaces the target list", () => {
    const db = createTestDb();
    updateSettings(db, { health: settings() as never });
    expect(getSettings(db).health.targets).toHaveLength(1);
    updateSettings(db, { health: { targets: [] } });
    expect(getSettings(db).health.targets).toEqual([]);
    expect(() => updateSettings(db, { health: { alertUserIds: ["nobody"] } })).toThrow("destinatari");
    expect(() => updateSettings(db, { health: { targets: [target({ host: "x y" })] } as never })).toThrow();
  });
});

describe("nonUpRuns", () => {
  const B = TIMELINE_BUCKET_MS;
  const buckets = (...states: (string | null)[]) =>
    states.map((state, i) => ({ start: t0 + i * B, state: state as "up" | "degraded" | "down" | null }));

  it("is empty without buckets and when everything is up", () => {
    expect(nonUpRuns([])).toEqual([]);
    expect(nonUpRuns(buckets("up", "up", "up"))).toEqual([]);
  });

  it("merges a run at the start and one at the end", () => {
    expect(nonUpRuns(buckets("degraded", "degraded", "up", "up", "down"))).toEqual([
      { state: "degraded", start: t0, end: t0 + 2 * B },
      { state: "down", start: t0 + 4 * B, end: t0 + 5 * B },
    ]);
  });

  it("keeps two different adjacent states as separate runs, and null means no data", () => {
    expect(nonUpRuns(buckets(null, null, "down", "degraded"))).toEqual([
      { state: "none", start: t0, end: t0 + 2 * B },
      { state: "down", start: t0 + 2 * B, end: t0 + 3 * B },
      { state: "degraded", start: t0 + 3 * B, end: t0 + 4 * B },
    ]);
  });
});
