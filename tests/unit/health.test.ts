import { afterEach, describe, expect, it, vi } from "vitest";
import { healthCheck, user } from "@/db/schema";
import type { HealthCheckConfig, HealthTarget } from "@/domain/defaults";
import {
  getAdminDetails, getPublicHealth, getPublicHealthCached, clearPublicHealthCache, purgeOldHealthChecks,
  probeTarget, realNet, runCheck, runHealthRound, runHealthTick, type HealthNet, type HttpsProbe,
} from "@/server/health";
import { formatMinutes } from "@/domain/health";
import { updateSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

const DAY = 86_400_000;
const start = Date.parse("2026-12-06T09:00:00Z");

/** Fake network: every method is a vi.fn the test scripts. */
function fakeNet(over: Partial<HealthNet> = {}): HealthNet & { [K in keyof HealthNet]: ReturnType<typeof vi.fn> } {
  return {
    httpsGet: vi.fn(async () => ({ status: 200, location: null, certExpiresAt: start + 60 * DAY })),
    tcp: vi.fn(async () => ({ greeting: null, certExpiresAt: null })),
    resolve: vi.fn(async () => ["93.184.216.34"]),
    ...over,
  } as never;
}

const https: HealthCheckConfig = { id: "web", kind: "https", path: "/" };
const smtp: HealthCheckConfig = { id: "smtp", kind: "tcp", port: 465, tls: true, label: "SMTP" };
const imap: HealthCheckConfig = { id: "imap", kind: "tcp", port: 993, tls: true, label: "IMAP" };
const dns: HealthCheckConfig = { id: "dns", kind: "dns" };
const env = (net: HealthNet, timeoutMs?: number) => ({ now: () => new Date(start), net, timeoutMs });

afterEach(() => {
  vi.restoreAllMocks();
  (globalThis as { __crmHealthRunning?: boolean }).__crmHealthRunning = undefined;
  (globalThis as { __crmHealthCertAlerts?: unknown }).__crmHealthCertAlerts = undefined;
  clearPublicHealthCache();
});

describe("runCheck (fake network)", () => {
  it("https: ok on 2xx, records the certificate days, fails on 5xx", async () => {
    const net = fakeNet();
    expect(await runCheck("example.com", https, env(net))).toMatchObject({ checkKey: "web", ok: true, certDaysLeft: 60, detail: "HTTP 200" });
    expect(net.httpsGet.mock.calls[0][0].href).toBe("https://example.com/");
    net.httpsGet.mockResolvedValueOnce({ status: 503, location: null, certExpiresAt: null });
    expect(await runCheck("example.com", https, env(net))).toMatchObject({ ok: false, detail: "HTTP 503", certDaysLeft: null });
  });

  it("https: expectStatus must match exactly", async () => {
    const net = fakeNet({ httpsGet: vi.fn(async () => ({ status: 200, location: null, certExpiresAt: null })) });
    const r = await runCheck("example.com", { ...https, expectStatus: 204 }, env(net));
    expect(r).toMatchObject({ ok: false });
    expect(r.detail).toContain("atteso 204");
  });

  it("https: follows up to 3 redirects on the same host and refuses a 4th", async () => {
    const hop = (n: number) => ({ status: 301, location: `/step${n}`, certExpiresAt: null });
    const net = fakeNet();
    net.httpsGet.mockResolvedValueOnce(hop(1)).mockResolvedValueOnce(hop(2)).mockResolvedValueOnce(hop(3));
    expect(await runCheck("example.com", https, env(net))).toMatchObject({ ok: true });
    expect(net.httpsGet.mock.calls.map((c) => c[0].pathname)).toEqual(["/", "/step1", "/step2", "/step3"]);
    const loop = fakeNet({ httpsGet: vi.fn(async () => hop(1)) });
    expect(await runCheck("example.com", https, env(loop))).toMatchObject({ ok: false, detail: "Troppi redirect" });
  });

  it("https: refuses a redirect to another host or to plain http, and never requests it", async () => {
    for (const location of ["https://other.example.org/", "http://example.com/", "https://sub.example.com/", "https://example.com:8443/"]) {
      const net = fakeNet({ httpsGet: vi.fn(async () => ({ status: 302, location, certExpiresAt: null })) });
      const r = await runCheck("example.com", https, env(net));
      expect(r.ok, location).toBe(false);
      expect(r.detail).toContain("rifiutato");
      expect(net.httpsGet).toHaveBeenCalledTimes(1);
    }
  });

  it("https: a timeout fails the check without hanging", async () => {
    const net = fakeNet({ httpsGet: vi.fn((_url, signal: AbortSignal) => new Promise<HttpsProbe>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))) });
    const r = await runCheck("example.com", https, env(net, 20));
    expect(r).toMatchObject({ ok: false, latencyMs: null });
    expect(r.detail).toContain("Nessuna risposta");
  });

  it("tcp: SMTP needs a 220 greeting, IMAP needs * OK, other ports only a connection", async () => {
    const net = fakeNet();
    net.tcp.mockResolvedValueOnce({ greeting: "220 mail.example.com ESMTP", certExpiresAt: start + 10 * DAY });
    expect(await runCheck("example.com", smtp, env(net))).toMatchObject({ ok: true, certDaysLeft: 10 });
    expect(net.tcp.mock.calls[0][0]).toEqual({ host: "example.com", port: 465, tls: true, greeting: true });
    net.tcp.mockResolvedValueOnce({ greeting: "554 go away", certExpiresAt: null });
    expect(await runCheck("example.com", smtp, env(net))).toMatchObject({ ok: false });
    net.tcp.mockResolvedValueOnce({ greeting: "* OK [CAPABILITY IMAP4rev1] Dovecot ready.", certExpiresAt: null });
    expect(await runCheck("example.com", imap, env(net))).toMatchObject({ ok: true });
    net.tcp.mockResolvedValueOnce({ greeting: "220 not imap", certExpiresAt: null });
    expect(await runCheck("example.com", imap, env(net))).toMatchObject({ ok: false });
    net.tcp.mockResolvedValueOnce({ greeting: null, certExpiresAt: null });
    expect(await runCheck("example.com", { id: "ssh", kind: "tcp", port: 22, tls: false, label: "SSH" }, env(net))).toMatchObject({ ok: true });
    expect(net.tcp.mock.calls.at(-1)![0]).toMatchObject({ port: 22, tls: false, greeting: false });
  });

  it("tcp: a TLS or connection error fails with an Italian detail", async () => {
    const error = Object.assign(new Error("x"), { code: "CERT_HAS_EXPIRED" });
    const net = fakeNet({ tcp: vi.fn(async () => { throw error; }) });
    expect(await runCheck("example.com", smtp, env(net))).toMatchObject({ ok: false, detail: "Certificato scaduto" });
  });

  it("dns: ok with addresses (detail), fails with none or on error", async () => {
    const net = fakeNet();
    expect(await runCheck("example.com", dns, env(net))).toMatchObject({ ok: true, detail: "93.184.216.34" });
    net.resolve.mockResolvedValueOnce([]);
    expect(await runCheck("example.com", dns, env(net))).toMatchObject({ ok: false });
    net.resolve.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "ENOTFOUND" }));
    expect(await runCheck("example.com", dns, env(net))).toMatchObject({ ok: false, detail: "Nome non trovato (DNS)" });
  });

  it("refuses a host that is not a hostname or an IP without touching the network", async () => {
    const net = fakeNet();
    expect(await runCheck("http://example.com/x", https, env(net))).toMatchObject({ ok: false });
    expect(net.httpsGet).not.toHaveBeenCalled();
  });
});

const target = (id: string, checks: HealthCheckConfig[] = [https, smtp], host = "mail.example.com"): HealthTarget => ({ id, label: `Server ${id}`, host, checks });

function fixture(targets: HealthTarget[], over: { downAfterFailures?: number; alertOnRecovery?: boolean } = {}) {
  const db = createTestDb();
  db.insert(user).values([
    { id: "admin", role: "admin", name: "Admin", email: "a@example.com", banned: null },
    { id: "staff", role: "user", name: "Staff", email: "s@example.com" },
    { id: "banned", role: "admin", name: "Banned", email: "b@example.com", banned: true },
  ]).run();
  updateSettings(db, { health: { targets, ...over } });
  let time = start;
  const { deps, notified } = testDeps({ now: () => new Date(time) });
  const advance = (minutes: number) => { time += minutes * 60_000; };
  return { db, deps, notified, advance };
}

const failing = (): HealthNet => fakeNet({
  httpsGet: vi.fn(async () => ({ status: 503, location: null, certExpiresAt: null })),
  tcp: vi.fn(async () => { throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); }),
});

describe("runHealthRound, alerts and public data", () => {
  it("stores one row per check, all under the same timestamp", async () => {
    const { db, deps } = fixture([target("a")]);
    expect(await runHealthRound(db, deps, { net: fakeNet({ tcp: vi.fn(async () => ({ greeting: "220 hi", certExpiresAt: null })) }) })).toBe(true);
    const rows = db.select().from(healthCheck).all();
    expect(rows.map((r) => [r.targetId, r.checkKey, r.ok])).toEqual([["a", "web", true], ["a", "smtp", true]]);
    expect(new Set(rows.map((r) => r.at.getTime())).size).toBe(1);
  });

  it("runs at most five targets at a time and a slow one does not delay the others", async () => {
    const targets = Array.from({ length: 7 }, (_, i) => target(`t${i}`, [https]));
    const { db, deps } = fixture(targets);
    let running = 0;
    let peak = 0;
    const release: (() => void)[] = [];
    const net = fakeNet({
      httpsGet: vi.fn(() => {
        running++;
        peak = Math.max(peak, running);
        return new Promise<HttpsProbe>((resolve) => release.push(() => { running--; resolve({ status: 200, location: null, certExpiresAt: null }); }));
      }),
    });
    const round = runHealthRound(db, deps, { net });
    await vi.waitFor(() => expect(net.httpsGet).toHaveBeenCalledTimes(5));
    expect(peak).toBe(5);
    release.shift()!(); // one finishes: the sixth starts although four are still pending
    await vi.waitFor(() => expect(net.httpsGet).toHaveBeenCalledTimes(6));
    while (release.length) { release.shift()!(); await new Promise((r) => setTimeout(r)); }
    await round;
    expect(db.select().from(healthCheck).all()).toHaveLength(7);
    expect(peak).toBe(5);
  });

  it("does not overlap rounds in the same process", async () => {
    const { db, deps } = fixture([target("a", [https])]);
    let release!: () => void;
    const net = fakeNet({ httpsGet: vi.fn(() => new Promise<HttpsProbe>((resolve) => { release = () => resolve({ status: 200, location: null, certExpiresAt: null }); })) });
    const first = runHealthRound(db, deps, { net });
    await vi.waitFor(() => expect(net.httpsGet).toHaveBeenCalled());
    expect(await runHealthRound(db, deps, { net })).toBe(false);
    expect(net.httpsGet).toHaveBeenCalledTimes(1);
    release();
    expect(await first).toBe(true);
    expect(await runHealthRound(db, deps, { net: fakeNet() })).toBe(true); // the guard is released
  });

  it("runHealthTick runs a round only when checkEveryMinutes has passed", async () => {
    const { db, deps, advance } = fixture([target("a", [https])]);
    const net = fakeNet();
    expect(await runHealthTick(db, deps, { net })).toBe(true);
    advance(1);
    expect(await runHealthTick(db, deps, { net })).toBe(false);
    advance(1); // 2 minutes after the first round
    expect(await runHealthTick(db, deps, { net })).toBe(true);
    expect(net.httpsGet).toHaveBeenCalledTimes(2);
    const empty = fixture([]);
    expect(await runHealthTick(empty.db, empty.deps, { net })).toBe(false);
  });

  it("alerts once when a server goes down, once when it recovers, never on a plain failure", async () => {
    const { db, deps, notified, advance } = fixture([target("a")], { downAfterFailures: 2 });
    const bad = failing();
    const good = fakeNet({ tcp: vi.fn(async () => ({ greeting: "220 hi", certExpiresAt: null })) });
    await runHealthRound(db, deps, { net: bad });
    expect(notified).toHaveLength(0); // first failed round: degraded
    advance(2);
    await runHealthRound(db, deps, { net: bad });
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ userIds: ["admin"], title: "Server non raggiungibile: Server a", url: "/impostazioni/stato-server" });
    expect(notified[0].body).toContain("Web: HTTP 503");
    advance(2);
    await runHealthRound(db, deps, { net: bad });
    advance(2);
    await runHealthRound(db, deps, { net: bad });
    expect(notified).toHaveLength(1); // still down: no repeat
    advance(2);
    await runHealthRound(db, deps, { net: good });
    expect(notified).toHaveLength(2);
    expect(notified[1]).toMatchObject({ title: "Server tornato raggiungibile: Server a", userIds: ["admin"] });
    expect(notified[1].body).toMatch(/^Disservizio durato /);
    advance(2);
    await runHealthRound(db, deps, { net: good });
    expect(notified).toHaveLength(2);
  });

  it("does not repeat the down alert after a restart and respects alertOnRecovery and alertUserIds", async () => {
    const { db, deps, notified, advance } = fixture([target("a")], { downAfterFailures: 1, alertOnRecovery: false });
    updateSettings(db, { health: { alertUserIds: ["staff"] } });
    await runHealthRound(db, deps, { net: failing() });
    expect(notified).toHaveLength(1);
    expect(notified[0].userIds).toEqual(["staff"]);
    advance(2);
    await runHealthRound(db, deps, { net: failing() }); // a "restart" keeps no memory: the stored rounds decide
    expect(notified).toHaveLength(1);
    advance(2);
    await runHealthRound(db, deps, { net: fakeNet({ tcp: vi.fn(async () => ({ greeting: "220 hi", certExpiresAt: null })) }) });
    expect(notified).toHaveLength(1); // recovery disabled
  });

  it("alerts about a certificate expiring in less than 14 days once a day", async () => {
    const { db, deps, notified, advance } = fixture([target("a", [https])]);
    const net = fakeNet({ httpsGet: vi.fn(async () => ({ status: 200, location: null, certExpiresAt: start + 5 * DAY })) });
    await runHealthRound(db, deps, { net });
    advance(2);
    await runHealthRound(db, deps, { net });
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ title: "Certificato in scadenza: Server a", body: "Il certificato scade tra 5 giorni" });
    advance(24 * 60);
    await runHealthRound(db, deps, { net });
    expect(notified).toHaveLength(2);
    const fine = fixture([target("b", [https])]);
    await runHealthRound(fine.db, fine.deps, { net: fakeNet() });
    expect(fine.notified).toHaveLength(0);
  });

  it("builds the public data: states, checks, uptime, timeline, incidents, certificate", async () => {
    const { db, deps, advance } = fixture([target("a"), target("ip", [dns], "127.0.0.1")], { downAfterFailures: 2 });
    const good = fakeNet({ tcp: vi.fn(async () => ({ greeting: "220 hi", certExpiresAt: null })) });
    await runHealthRound(db, deps, { net: good });
    for (let i = 0; i < 3; i++) { advance(2); await runHealthRound(db, deps, { net: failing() }); }
    advance(2);
    await runHealthRound(db, deps, { net: good });
    advance(2);
    const data = getPublicHealth(db, deps.now());
    const a = data.targets[0];
    expect(a).toMatchObject({ id: "a", label: "Server a", host: "mail.example.com", state: "up", certDaysLeft: 59 });
    expect(a.checks.map((c) => [c.label, c.ok])).toEqual([["Web", true], ["SMTP", true]]);
    expect(a.uptime24h).toBe(60); // 5 rounds: up, degraded, down, down, up
    expect(a.uptime7d).toBe(60);
    expect(a.timeline).toHaveLength(96);
    expect(a.timeline.at(-1)!.state).toBe("down"); // all five rounds share the last 15-minute bucket: the worst wins
    expect(a.timeline.at(-2)!.state).toBeNull();
    expect(a.incidents).toHaveLength(1);
    expect(a.incidents[0]).toMatchObject({ state: "down", minutes: 6 });
    expect(a.incidents[0].end).not.toBeNull();
    expect(data.overall).toBe("up");
    expect(data.lastCheckAt).toBe(a.lastCheckAt);
    expect(data.targets[1].host).toBeNull(); // IP literals are not published
  });

  it("counts the servers by state, with no-data and stale servers as unknown", async () => {
    const { db, deps, advance } = fixture([target("a", [https]), target("b", [https], "b.example.com"), target("c", [https], "c.example.com")], { downAfterFailures: 1 });
    const httpsGet = vi.fn(async (url: URL) => ({ status: url.hostname === "b.example.com" ? 500 : 200, location: null, certExpiresAt: null }));
    await runHealthRound(db, deps, { net: fakeNet({ httpsGet }) });
    expect(getPublicHealth(db, deps.now()).counts).toEqual({ up: 2, degraded: 0, down: 1, unknown: 0 });
    // before the first round: no data
    const fresh = fixture([target("n", [https], "n.example.com")]);
    expect(getPublicHealth(fresh.db, fresh.deps.now()).counts).toEqual({ up: 0, degraded: 0, down: 0, unknown: 1 });
    advance(60);
    // stale: the checks stopped
    expect(getPublicHealth(db, deps.now()).counts).toEqual({ up: 0, degraded: 0, down: 0, unknown: 3 });
  });

  it("seeds the failure counter with the rounds before the 7-day window", () => {
    const { db, deps } = fixture([target("a", [https])], { downAfterFailures: 3 });
    const now = deps.now().getTime();
    // failing every 2 minutes from 8 days ago until now
    for (let at = now - 8 * DAY; at <= now; at += 2 * 60_000) {
      db.insert(healthCheck).values({ id: `r${at}`, targetId: "a", checkKey: "web", at: new Date(at), ok: false, latencyMs: null, detail: null, certDaysLeft: null }).run();
    }
    const a = getPublicHealth(db, deps.now()).targets[0];
    expect(a.state).toBe("down");
    expect(a.incidents).toHaveLength(1);
    expect(a.incidents[0].state).toBe("down");
    expect(a.uptime7d).toBe(0); // the first rounds of the window are down, not degraded
  });

  it("never exposes `detail` or addresses in the serialized public data, only to the admin view", async () => {
    const { db, deps } = fixture([target("a", [https, dns, smtp])]);
    const net = fakeNet({
      httpsGet: vi.fn(async () => ({ status: 500, location: null, certExpiresAt: null })),
      resolve: vi.fn(async () => ["203.0.113.7", "2001:db8::7"]),
      tcp: vi.fn(async () => { throw new Error("connect ECONNREFUSED 203.0.113.7:465"); }),
    });
    await runHealthRound(db, deps, { net });
    const json = JSON.stringify(getPublicHealth(db, deps.now()));
    expect(json).not.toContain("detail");
    expect(json).not.toContain("203.0.113.7");
    expect(json).not.toContain("2001:db8");
    expect(json).not.toContain("HTTP 500");
    expect(json).not.toContain("ECONNREFUSED");
    const admin = JSON.stringify(getAdminDetails(db));
    expect(admin).toContain("203.0.113.7");
    expect(admin).toContain("HTTP 500");
  });

  it("is down overall when a server is down, degraded when one only has problems", async () => {
    const { db, deps, advance } = fixture([target("a", [https]), target("b", [https, smtp], "bad.example.com")], { downAfterFailures: 1 });
    const httpsGet = vi.fn(async (url: URL) => ({ status: url.hostname === "bad.example.com" ? 500 : 200, location: null, certExpiresAt: null }));
    await runHealthRound(db, deps, { net: fakeNet({ httpsGet, tcp: vi.fn(async () => ({ greeting: "220 hi", certExpiresAt: null })) }) });
    const partial = getPublicHealth(db, deps.now());
    expect(partial.targets.map((t) => t.state)).toEqual(["up", "degraded"]);
    expect(partial.overall).toBe("degraded");
    advance(2);
    await runHealthRound(db, deps, { net: fakeNet({ httpsGet, tcp: vi.fn(async () => { throw new Error("refused"); }) }) });
    const out = getPublicHealth(db, deps.now());
    expect(out.targets.map((t) => t.state)).toEqual(["up", "down"]);
    expect(out.overall).toBe("down");
  });

  it("caches the public data for 10 seconds and has no data before the first round", () => {
    const { db } = fixture([target("a")]);
    const at = new Date(start);
    const first = getPublicHealthCached(db, at);
    expect(first.overall).toBeNull();
    expect(first.targets[0]).toMatchObject({ state: null, lastCheckAt: null, checks: [], uptime24h: null });
    expect(getPublicHealthCached(db, new Date(start + 5_000))).toBe(first);
    expect(getPublicHealthCached(db, new Date(start + 11_000))).not.toBe(first);
  });

  it("the recovery alert measures the whole outage, also beyond 24 hours", async () => {
    const { db, deps, notified, advance } = fixture([target("a")], { downAfterFailures: 2 });
    const good = fakeNet({ tcp: vi.fn(async () => ({ greeting: "220 hi", certExpiresAt: null })) });
    await runHealthRound(db, deps, { net: good });
    advance(2);
    for (let i = 0; i < 31; i++) {
      await runHealthRound(db, deps, { net: failing() });
      advance(60);
    }
    await runHealthRound(db, deps, { net: good });
    // first failed round at +2 min, recovery 31 hours later
    expect(notified.at(-1)).toMatchObject({ title: "Server tornato raggiungibile: Server a", body: `Disservizio durato ${formatMinutes(31 * 60)}` });
  });

  it("shows no state, marked stale, when the checks stopped more than three periods ago", async () => {
    const { db, deps } = fixture([target("a")]);
    await runHealthRound(db, deps, { net: fakeNet({ tcp: vi.fn(async () => ({ greeting: "220 hi", certExpiresAt: null })) }) });
    expect(getPublicHealth(db, new Date(start + 9 * 60_000)).targets[0]).toMatchObject({ state: "up", stale: false });
    const late = getPublicHealth(db, new Date(start + 11 * 60_000));
    expect(late.targets[0]).toMatchObject({ state: null, stale: true });
    expect(late.overall).toBeNull();
  });

  it("the real resolver answers an IP literal without a DNS query", async () => {
    expect(await realNet.resolve("127.0.0.1", new AbortController().signal)).toEqual(["127.0.0.1"]);
  });

  it("purges history older than 30 days", () => {
    const { db } = fixture([]);
    const row = (id: string, at: number) => ({ id, targetId: "a", checkKey: "web", at: new Date(at), ok: true });
    db.insert(healthCheck).values([row("old", start - 30 * DAY - 1), row("edge", start - 30 * DAY), row("new", start)]).run();
    expect(purgeOldHealthChecks(db, new Date(start))).toBe(1);
    expect(db.select().from(healthCheck).all().map((r) => r.id).sort()).toEqual(["edge", "new"]);
  });

  it("probeTarget returns raw results (with detail) and stores nothing", async () => {
    const { db } = fixture([]);
    const results = await probeTarget(target("a", [dns]), env(fakeNet()));
    expect(results).toEqual([{ checkKey: "dns", ok: true, latencyMs: 0, detail: "93.184.216.34", certDaysLeft: null }]);
    expect(db.select().from(healthCheck).all()).toHaveLength(0);
  });
});
