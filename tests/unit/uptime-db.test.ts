import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { customer, domainCheck, domainName, setting, user } from "@/db/schema";
import { checkDomainNow, type SiteCheck } from "@/server/uptime";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

const online: SiteCheck = {
  status: "online", httpStatus: 200, responseMs: 42, error: null, finalUrl: "https://example.it/",
  sslExpiresAt: new Date("2027-01-15"), sslIssuer: "Test CA",
};
const offline: SiteCheck = {
  ...online, status: "offline", httpStatus: null, responseMs: null, error: "Connessione rifiutata",
  sslExpiresAt: null, sslIssuer: null,
};
const httpError: SiteCheck = { ...offline, status: "errore", httpStatus: 503, error: "Errore 503" };

function fixture(monitorEnabled = true) {
  const db = createTestDb();
  let time = Date.parse("2026-12-01T10:00:00Z");
  const { deps, notified } = testDeps({ now: () => new Date(time) });
  const now = deps.now();
  db.insert(customer).values({ id: "c1", kind: "azienda", name: "Mario", companyName: "Esempio", createdAt: now }).run();
  db.insert(domainName).values({
    id: "d1", name: "example.it", customerId: "c1", createdById: "admin", createdAt: now, updatedAt: now, monitorEnabled,
  }).run();
  db.insert(user).values([
    { id: "admin", role: "admin", name: "Admin", email: "a@example.it", banned: null },
    { id: "staff", role: "user", name: "Staff", email: "s@example.it" },
    { id: "banned", role: "admin", name: "Banned", email: "b@example.it", banned: true },
  ]).run();
  const advance = (minutes: number) => { time += minutes * 60_000; };
  const check = (result: SiteCheck) => checkDomainNow(db, "d1", deps, async () => result);
  return { db, deps, notified, check, advance };
}

describe("checkDomainNow", () => {
  it("records the status history, preserves SSL, alerts once and measures the entire outage", async () => {
    const { db, deps, notified, check, advance } = fixture();
    const probe = vi.fn(async () => online);
    const start = deps.now();
    expect(await checkDomainNow(db, "d1", deps, probe)).toMatchObject({
      siteStatus: "online", siteStatusSince: start, sslExpiresAt: online.sslExpiresAt, sslIssuer: online.sslIssuer,
    });
    expect(probe).toHaveBeenCalledWith("https://example.it/");
    advance(5);
    const outage = deps.now();
    expect(await check(httpError)).toMatchObject({ siteStatusSince: outage, siteFailures: 1, siteAlerted: false });
    expect(notified).toHaveLength(0);
    advance(5);
    const offlineSince = deps.now();
    expect(await check(offline)).toMatchObject({
      siteStatusSince: offlineSince, siteFailures: 2, siteAlerted: true,
      sslExpiresAt: online.sslExpiresAt, sslIssuer: online.sslIssuer,
    });
    expect(notified[0]).toEqual({
      userIds: ["admin"], title: "Sito non raggiungibile: example.it",
      body: "Connessione rifiutata · cliente Esempio", url: "/domini/d1", tag: "site-d1",
    });
    advance(5);
    expect(await check(offline)).toMatchObject({ siteStatusSince: offlineSince, siteFailures: 3 });
    expect(notified).toHaveLength(1);
    advance(5);
    expect(await check(online)).toMatchObject({ siteStatusSince: deps.now(), siteFailures: 0, siteAlerted: false });
    expect(notified[1]).toMatchObject({
      title: "Sito tornato online: example.it", body: "Disservizio durato 15 min · cliente Esempio", userIds: ["admin"],
    });
    expect(db.select().from(domainCheck).all().map(({ status }) => status)).toEqual([
      "online", "errore", "offline", "offline", "online",
    ]);
  });

  it("uses configured active recipients and claims the alert across concurrent checks", async () => {
    const { db, notified, check } = fixture();
    db.insert(setting).values({
      key: "monitoring", value: { alertUserIds: ["staff", "banned", "missing"], downAfterFailures: 1, alertOnRecovery: false },
    }).run();
    await Promise.all([check(offline), check(offline)]);
    expect(db.select().from(domainName).get()).toMatchObject({ siteFailures: 2, siteAlerted: true });
    expect(notified).toHaveLength(1);
    expect(notified[0].userIds).toEqual(["staff"]);
    expect(await check(online)).toMatchObject({ siteFailures: 0, siteAlerted: false });
    expect(notified).toHaveLength(1);
  });

  it("records manual checks but suppresses alerts while monitoring is disabled", async () => {
    const { db, notified, check } = fixture(false);
    await check(offline);
    expect(await check(offline)).toMatchObject({ siteFailures: 2, siteAlerted: false });
    expect(db.select().from(domainCheck).all()).toHaveLength(2);
    expect(notified).toEqual([]);
  });

  it("uses a custom URL and discards results for changed or deleted targets", async () => {
    const { db, deps } = fixture();
    const where = eq(domainName.id, "d1");
    db.update(domainName).set({ monitorUrl: "https://example.it/health" }).where(where).run();
    const probe = vi.fn(async () => {
      db.update(domainName).set({ monitorUrl: "https://example.it/status" }).where(where).run();
      return offline;
    });
    expect(await checkDomainNow(db, "d1", deps, probe)).toMatchObject({ siteStatus: null });
    expect(probe).toHaveBeenCalledWith("https://example.it/health");
    expect(await checkDomainNow(db, "d1", deps, async () => {
      db.delete(domainName).where(where).run();
      return online;
    })).toBeNull();
    expect(db.select().from(domainCheck).all()).toEqual([]);
  });

  it("drops a slow check that started before one already recorded (no false alert)", async () => {
    const { db, deps, notified, advance } = fixture();
    db.insert(setting).values({ key: "monitoring", value: { alertUserIds: [], downAfterFailures: 1, alertOnRecovery: true } }).run();
    const gate = Promise.withResolvers<void>();
    const slow = checkDomainNow(db, "d1", deps, async () => {
      await gate.promise;
      return offline;
    });
    advance(1);
    expect(await checkDomainNow(db, "d1", deps, async () => online)).toMatchObject({ siteStatus: "online" });
    advance(1);
    gate.resolve();
    expect(await slow).toMatchObject({ siteStatus: "online", siteFailures: 0 });
    expect(db.select().from(domainCheck).all().map((c) => c.status)).toEqual(["online"]);
    expect(notified).toEqual([]);
  });
});
