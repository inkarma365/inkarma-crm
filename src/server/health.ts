import { recoveryMessage } from "@/i18n/notify-duration";
import { randomUUID } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { connect as netConnect, isIP, type Socket } from "node:net";
import { connect as tlsConnect, TLSSocket } from "node:tls";
import { and, desc, eq, gte, inArray, isNull, lt, max, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { healthCheck, user } from "@/db/schema";
import type { HealthCheckConfig, HealthSettings, HealthTarget } from "@/domain/defaults";
import {
  CERT_WARN_DAYS,
  certDaysLeft,
  HEALTH_RETENTION_DAYS,
  incidentMinutes,
  incidents,
  INCIDENT_DAYS,
  overallState,
  roundStates,
  timelineBuckets,
  uptimePercent,
  type HealthState,
  type Round,
} from "@/domain/health";
import { isHealthHost, isIpLiteral } from "@/domain/settings-validation";
import type { Deps, NotifyPayload } from "@/server/deps";
import type { Locale } from "@/i18n/locales";
import notifyText from "@/i18n/messages/notify-text";
import { tFor } from "@/i18n/translate";
import { fireNotify } from "@/server/jobs";
import { getSettings } from "@/server/settings";

const DAY_MS = 86_400_000;
const MAX_REDIRECTS = 3;
const CONCURRENCY = 5;
const HTTPS_TIMEOUT_MS = 10_000;
const TCP_TIMEOUT_MS = 10_000;
const DNS_TIMEOUT_MS = 5_000;
const SMTP_PORTS = new Set([25, 465, 587]);
const IMAP_PORTS = new Set([143, 993]);
export const HEALTH_ALERT_URL = "/impostazioni/stato-server";

// ── Network layer (injected: tests never touch the network) ───────────────────────────────────

export type HttpsProbe = { status: number; location: string | null; certExpiresAt: number | null };
export type TcpProbe = { greeting: string | null; certExpiresAt: number | null };

export type HealthNet = {
  /** One GET, redirects NOT followed. */
  httpsGet(url: URL, signal: AbortSignal): Promise<HttpsProbe>;
  /** Connects (TLS handshake when `tls`) and, with `greeting`, reads the first line the server sends. */
  tcp(opts: { host: string; port: number; tls: boolean; greeting: boolean }, signal: AbortSignal): Promise<TcpProbe>;
  resolve(host: string, signal: AbortSignal): Promise<string[]>;
};

function certExpiry(socket: unknown): number | null {
  if (!(socket instanceof TLSSocket)) return null;
  const expiry = Date.parse(socket.getPeerCertificate().valid_to ?? "");
  return Number.isFinite(expiry) ? expiry : null;
}

const tlsServername = (host: string) => (isIP(host) ? undefined : host.replace(/\.$/, ""));

export const realNet: HealthNet = {
  httpsGet(url, signal) {
    return new Promise((resolve, reject) => {
      const host = url.hostname.replace(/^\[|\]$/g, "");
      const req = httpsRequest(url, {
        agent: false,
        signal,
        rejectUnauthorized: true,
        servername: tlsServername(host) ?? "",
        headers: { "User-Agent": "inKarmaCRM-Health/1.0", Accept: "*/*" },
      }, (res) => {
        const probe = { status: res.statusCode ?? 0, location: res.headers.location ?? null, certExpiresAt: certExpiry(res.socket) };
        res.destroy();
        resolve(probe);
      });
      req.on("error", reject);
      req.end();
    });
  },

  tcp({ host, port, tls, greeting }, signal) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        fn();
        socket.destroy();
      };
      const onAbort = () => done(() => reject(signal.reason));

      let buffer = "";
      const ready = () => {
        if (!greeting) return done(() => resolve({ greeting: null, certExpiresAt: certExpiry(socket) }));
        socket.setEncoding("utf8");
        socket.on("data", (chunk: string) => {
          buffer += chunk;
          const eol = buffer.indexOf("\n");
          if (eol >= 0 || buffer.length > 512) {
            done(() => resolve({ greeting: buffer.slice(0, eol >= 0 ? eol : 512).trim(), certExpiresAt: certExpiry(socket) }));
          }
        });
      };
      const socket: Socket = tls
        ? tlsConnect({ host, port, servername: tlsServername(host), rejectUnauthorized: true }, ready)
        : netConnect({ host, port }, ready);
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
      socket.on("error", (e) => done(() => reject(e)));
      socket.on("close", () => done(() => reject(new Error("Connessione chiusa dal server"))));
    });
  },

  async resolve(host) {
    if (isIP(host)) return [host];
    // a Resolver has its own timeout: dns.lookup cannot be cancelled and would hold a libuv thread
    const resolver = new Resolver({ timeout: DNS_TIMEOUT_MS, tries: 1 });
    const [v4, v6] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
    const found = [v4, v6].flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    if (found.length === 0) throw v4.status === "rejected" ? v4.reason : new Error("Nessun indirizzo");
    return found;
  },
};

// ── Checks ────────────────────────────────────────────────────────────────────────────────────

export type CheckResult = {
  checkKey: string;
  ok: boolean;
  latencyMs: number | null;
  /** Admin-only: error / status text and resolved addresses. Never published. */
  detail: string | null;
  certDaysLeft: number | null;
};

export type HealthEnv = {
  now: () => Date;
  net?: HealthNet;
  /** Overrides every check timeout (tests). */
  timeoutMs?: number;
};

class Timeout extends Error {
  constructor(ms: number) {
    super(`Nessuna risposta entro ${Math.round(ms / 100) / 10} s`);
  }
}

/** Runs `fn` with its own abort signal; rejects with `Timeout` when it takes longer than `ms`. */
async function withTimeout<T>(ms: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Timeout(ms);
      controller.abort(error);
      reject(error);
    }, ms);
  });
  try {
    return await Promise.race([fn(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
    // Whatever is still running (the loser of the race) is cancelled; its rejection is swallowed.
    if (!controller.signal.aborted) controller.abort();
  }
}

const NETWORK_ERRORS: Record<string, string> = {
  ENOTFOUND: "Nome non trovato (DNS)",
  EAI_AGAIN: "Ricerca DNS non riuscita",
  ENODATA: "Nessun indirizzo (DNS)",
  ECONNREFUSED: "Connessione rifiutata",
  ECONNRESET: "Connessione interrotta",
  ETIMEDOUT: "Connessione scaduta",
  EHOSTUNREACH: "Server non raggiungibile",
  ENETUNREACH: "Rete non raggiungibile",
  CERT_HAS_EXPIRED: "Certificato scaduto",
  DEPTH_ZERO_SELF_SIGNED_CERT: "Certificato autofirmato",
  SELF_SIGNED_CERT_IN_CHAIN: "Certificato autofirmato",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "Certificato non verificabile",
  ERR_TLS_CERT_ALTNAME_INVALID: "Certificato non valido per questo nome",
};

function describeError(e: unknown): string {
  if (e instanceof Timeout || e instanceof FailedCheck) return e.message;
  const error = e as NodeJS.ErrnoException | undefined;
  const code = error?.code ?? (e instanceof AggregateError ? (e.errors[0] as NodeJS.ErrnoException | undefined)?.code : undefined);
  if (code && Object.hasOwn(NETWORK_ERRORS, code)) return NETWORK_ERRORS[code];
  // i18n: data (stored in health_check.detail, Italian)
  return code ? `Errore di rete (${code})` : "Errore di rete";
}

/** A failure with a message already meant for the admin. */
class FailedCheck extends Error {}

function urlFor(host: string, path: string): URL {
  const bare = host.replace(/\.$/, "");
  return new URL(`https://${bare.includes(":") ? `[${bare}]` : bare}${path}`);
}

const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();

async function probeHttps(host: string, check: Extract<HealthCheckConfig, { kind: "https" }>, env: Required<Pick<HealthEnv, "net">> & HealthEnv) {
  const ms = env.timeoutMs ?? HTTPS_TIMEOUT_MS;
  const home = hostOf(urlFor(host, "/"));
  return withTimeout(ms, async (signal) => {
    const start = env.now().getTime();
    let url = urlFor(host, check.path);
    let certExpiresAt: number | null = null;
    for (let hops = 0; ; hops++) {
      const res = await env.net.httpsGet(url, signal);
      certExpiresAt ??= res.certExpiresAt;
      if (res.status >= 300 && res.status < 400 && res.location && [301, 302, 303, 307, 308].includes(res.status)) {
        if (hops === MAX_REDIRECTS) throw new FailedCheck("Troppi redirect");
        let next: URL;
        try {
          next = new URL(res.location, url);
        } catch {
          throw new FailedCheck("Redirect non valido");
        }
        if (next.protocol !== "https:" || hostOf(next) !== home || next.port !== url.port) {
          throw new FailedCheck("Redirect verso un altro indirizzo rifiutato");
        }
        url = next;
        continue;
      }
      const ok = check.expectStatus !== undefined ? res.status === check.expectStatus : res.status < 400;
      return {
        ok,
        latencyMs: Math.max(0, env.now().getTime() - start),
        detail: ok ? `HTTP ${res.status}` : check.expectStatus !== undefined
          ? `HTTP ${res.status} (atteso ${check.expectStatus})` : `HTTP ${res.status}`,
        certExpiresAt,
      };
    }
  });
}

const GREETING: { test: (port: number) => boolean; pattern: RegExp; name: string }[] = [
  // i18n: data (protocol names stored in the check detail)
  { test: (port) => SMTP_PORTS.has(port), pattern: /^220[ -]/, name: "SMTP (220)" },
  // i18n: data (protocol names stored in the check detail)
  { test: (port) => IMAP_PORTS.has(port), pattern: /^\* OK\b/i, name: "IMAP (* OK)" },
];

async function probeTcp(host: string, check: Extract<HealthCheckConfig, { kind: "tcp" }>, env: Required<Pick<HealthEnv, "net">> & HealthEnv) {
  const ms = env.timeoutMs ?? TCP_TIMEOUT_MS;
  const expected = GREETING.find((g) => g.test(check.port));
  return withTimeout(ms, async (signal) => {
    const start = env.now().getTime();
    const res = await env.net.tcp({ host, port: check.port, tls: check.tls, greeting: !!expected }, signal);
    const latencyMs = Math.max(0, env.now().getTime() - start);
    if (expected && !expected.pattern.test(res.greeting ?? "")) {
      return { ok: false, latencyMs, detail: `Saluto del server non valido (atteso ${expected.name}): ${(res.greeting ?? "").slice(0, 80)}`, certExpiresAt: res.certExpiresAt };
    }
    return { ok: true, latencyMs, detail: expected ? `Saluto: ${res.greeting?.slice(0, 80)}` : "Connessione riuscita", certExpiresAt: res.certExpiresAt };
  });
}

async function probeDns(host: string, env: Required<Pick<HealthEnv, "net">> & HealthEnv) {
  const ms = env.timeoutMs ?? DNS_TIMEOUT_MS;
  return withTimeout(ms, async (signal) => {
    const start = env.now().getTime();
    const addresses = await env.net.resolve(host, signal);
    const latencyMs = Math.max(0, env.now().getTime() - start);
    if (addresses.length === 0) return { ok: false, latencyMs, detail: "Nessun indirizzo trovato", certExpiresAt: null };
    return { ok: true, latencyMs, detail: addresses.slice(0, 6).join(", "), certExpiresAt: null };
  });
}

/** Label shown for a check on the public page. */
export function checkLabel(check: HealthCheckConfig): string {
  // i18n: data (technical check names)
  return check.kind === "https" ? "Web" : check.kind === "dns" ? "DNS" : check.label;
}

/** Runs one check. Never throws: a failure is a result with `ok: false` and an admin-only detail. */
export async function runCheck(host: string, check: HealthCheckConfig, env: HealthEnv): Promise<CheckResult> {
  const full = { ...env, net: env.net ?? realNet };
  try {
    if (!isHealthHost(host)) throw new FailedCheck("Indirizzo del server non valido");
    const r = check.kind === "https" ? await probeHttps(host, check, full)
      : check.kind === "tcp" ? await probeTcp(host, check, full)
        : await probeDns(host, full);
    return {
      checkKey: check.id,
      ok: r.ok,
      latencyMs: r.latencyMs,
      detail: r.detail,
      certDaysLeft: r.certExpiresAt === null ? null : certDaysLeft(r.certExpiresAt, env.now().getTime()),
    };
  } catch (e) {
    return { checkKey: check.id, ok: false, latencyMs: null, detail: describeError(e), certDaysLeft: null };
  }
}

/** All the checks of one server, concurrently, under one timestamp (the start of the round). */
export async function runTarget(target: HealthTarget, env: HealthEnv): Promise<{ at: Date; results: CheckResult[] }> {
  const at = env.now();
  const results = await Promise.all(target.checks.map((check) => runCheck(target.host, check, env)));
  return { at, results };
}

async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// ── Storage and state ─────────────────────────────────────────────────────────────────────────

export function recordResults(db: Db, targetId: string, at: Date, results: CheckResult[]): void {
  db.transaction((tx) => {
    for (const r of results) {
      tx.insert(healthCheck).values({
        id: randomUUID(), targetId, checkKey: r.checkKey, at, ok: r.ok,
        latencyMs: r.latencyMs, detail: r.detail, certDaysLeft: r.certDaysLeft,
      }).run();
    }
  });
}

type RoundRow = { at: Date; total: number; passed: number | null; cert: number | null };

const toRound = (row: RoundRow): Round => ({
  // node:sqlite returns aggregates as bigint
  at: row.at.getTime(), total: Number(row.total), passed: Number(row.passed ?? 0), certDaysLeft: row.cert === null ? null : Number(row.cert),
});

const roundColumns = {
  at: healthCheck.at,
  total: sql<number>`count(*)`,
  passed: sql<number>`sum(${healthCheck.ok})`,
  cert: sql<number | null>`min(${healthCheck.certDaysLeft})`,
};

/** Rounds of one target since `since`, ascending. */
function loadRounds(db: Db, targetId: string, since: number): Round[] {
  return db.select(roundColumns).from(healthCheck)
    .where(and(eq(healthCheck.targetId, targetId), gte(healthCheck.at, new Date(since))))
    .groupBy(healthCheck.at).orderBy(healthCheck.at).all().map(toRound);
}

/** The `count` rounds of one target just before `before`, ascending (seed for the consecutive-failure counter). */
function loadRoundsBefore(db: Db, targetId: string, before: number, count: number): Round[] {
  if (count <= 0) return [];
  return db.select(roundColumns).from(healthCheck)
    .where(and(eq(healthCheck.targetId, targetId), lt(healthCheck.at, new Date(before))))
    .groupBy(healthCheck.at).orderBy(desc(healthCheck.at)).limit(count).all().map(toRound).reverse();
}

/** The last `count` rounds of one target, ascending. */
function loadLastRounds(db: Db, targetId: string, count: number): Round[] {
  return db.select(roundColumns).from(healthCheck).where(eq(healthCheck.targetId, targetId))
    .groupBy(healthCheck.at).orderBy(desc(healthCheck.at)).limit(count).all().map(toRound).reverse();
}

/**
 * First round of the outage that ends at `at`: the round after the last one with any passing check
 * (however long ago: an outage can outlast the 24 h the page shows). Undefined without history.
 */
function outageStart(db: Db, targetId: string, at: Date): number | undefined {
  const lastAlive = db.select({ at: healthCheck.at }).from(healthCheck)
    .where(and(eq(healthCheck.targetId, targetId), lt(healthCheck.at, at)))
    .groupBy(healthCheck.at).having(sql`sum(${healthCheck.ok}) > 0`).orderBy(desc(healthCheck.at)).limit(1).get();
  const first = db.select({ at: sql<number | null>`min(${healthCheck.at})`.mapWith(Number) }).from(healthCheck)
    .where(and(eq(healthCheck.targetId, targetId), lt(healthCheck.at, at), ...(lastAlive ? [sql`${healthCheck.at} > ${lastAlive.at.getTime()}`] : []))).get();
  return first?.at ?? undefined;
}

export function purgeOldHealthChecks(db: Db, now: Date): number {
  const cutoff = new Date(now.getTime() - HEALTH_RETENTION_DAYS * DAY_MS);
  return Number(db.delete(healthCheck).where(lt(healthCheck.at, cutoff)).run().changes);
}

// ── Public and admin read models ──────────────────────────────────────────────────────────────

export type PublicCheck = { key: string; label: string; ok: boolean; latencyMs: number | null };
export type PublicIncident = { state: "degraded" | "down"; start: string; end: string | null; minutes: number };
export type PublicTarget = {
  id: string;
  label: string;
  /** Null for an IP literal: addresses are not published. */
  host: string | null;
  /** Null without data, or when the last round is too old (`stale`). */
  state: HealthState | null;
  /** The checker stopped: the last round is older than 3 periods (10 minutes at least). */
  stale: boolean;
  lastCheckAt: string | null;
  checks: PublicCheck[];
  certDaysLeft: number | null;
  uptime24h: number | null;
  uptime7d: number | null;
  timeline: { start: string; state: HealthState | null }[];
  incidents: PublicIncident[];
};
export type PublicHealth = {
  generatedAt: string;
  overall: HealthState | null;
  /** Servers per current state; `unknown` = no state (no data yet, or stale). */
  counts: { up: number; degraded: number; down: number; unknown: number };
  lastCheckAt: string | null;
  targets: PublicTarget[];
};

/**
 * Everything the public page shows. Built only from the fields below: `detail` and resolved
 * addresses never enter this structure.
 */
export function getPublicHealth(db: Db, now: Date, settings: HealthSettings = getSettings(db).health): PublicHealth {
  const nowMs = now.getTime();
  const since7d = nowMs - INCIDENT_DAYS * DAY_MS;
  const targets = settings.targets.map((t): PublicTarget => {
    // The rounds just before the window seed the consecutive-failure counter: without them a server
    // failing for more than 7 days would show its first rounds in the window as «degraded», not «down».
    const seed = loadRoundsBefore(db, t.id, since7d, settings.downAfterFailures - 1);
    const rounds = loadRounds(db, t.id, since7d);
    const states = roundStates([...seed, ...rounds], settings.downAfterFailures).slice(seed.length);
    const last = rounds.at(-1);
    const latest = last
      ? db.select({ checkKey: healthCheck.checkKey, ok: healthCheck.ok, latencyMs: healthCheck.latencyMs })
        .from(healthCheck).where(and(eq(healthCheck.targetId, t.id), eq(healthCheck.at, new Date(last.at)))).all()
      : [];
    const byKey = new Map(latest.map((row) => [row.checkKey, row]));
    const stale = !!last && nowMs - last.at > Math.max(3 * settings.checkEveryMinutes, 10) * 60_000;
    return {
      id: t.id,
      label: t.label,
      host: isIpLiteral(t.host) ? null : t.host,
      state: last && !stale ? states.at(-1)! : null,
      stale,
      lastCheckAt: last ? new Date(last.at).toISOString() : null,
      checks: t.checks.flatMap((c) => {
        const row = byKey.get(c.id);
        return row ? [{ key: c.id, label: checkLabel(c), ok: row.ok, latencyMs: row.latencyMs }] : [];
      }),
      certDaysLeft: last?.certDaysLeft ?? null,
      uptime24h: uptimePercent(rounds, states, nowMs - DAY_MS),
      uptime7d: uptimePercent(rounds, states, since7d),
      timeline: timelineBuckets(rounds, states, nowMs).map((b) => ({ start: new Date(b.start).toISOString(), state: b.state })),
      incidents: incidents(rounds, states, since7d).reverse().map((i) => ({
        state: i.state,
        start: new Date(i.start).toISOString(),
        end: i.end === null ? null : new Date(i.end).toISOString(),
        minutes: incidentMinutes(i, nowMs),
      })),
    };
  });
  const lastTimes = targets.flatMap((t) => (t.lastCheckAt ? [t.lastCheckAt] : [])).sort();
  const counts = { up: 0, degraded: 0, down: 0, unknown: 0 };
  for (const t of targets) counts[t.state ?? "unknown"]++;
  return {
    generatedAt: now.toISOString(),
    overall: overallState(targets.map((t) => t.state)),
    counts,
    lastCheckAt: lastTimes.at(-1) ?? null,
    targets,
  };
}

let publicCache: { at: number; data: PublicHealth } | null = null;
const PUBLIC_CACHE_MS = 10_000;

/** `getPublicHealth` memoised for 10 s: the page is public and refreshes itself every minute. */
export function getPublicHealthCached(db: Db, now: Date): PublicHealth {
  if (publicCache && now.getTime() - publicCache.at < PUBLIC_CACHE_MS && now.getTime() >= publicCache.at) return publicCache.data;
  const data = getPublicHealth(db, now);
  publicCache = { at: now.getTime(), data };
  return data;
}

export function clearPublicHealthCache(): void {
  publicCache = null;
}

export type AdminCheckDetail = { key: string; label: string; ok: boolean; latencyMs: number | null; detail: string | null; certDaysLeft: number | null };

/** Latest result of every check with its admin-only detail, by target id. */
export function getAdminDetails(db: Db, settings: HealthSettings = getSettings(db).health): Record<string, AdminCheckDetail[]> {
  const out: Record<string, AdminCheckDetail[]> = {};
  for (const t of settings.targets) {
    const lastAt = db.select({ at: max(healthCheck.at) }).from(healthCheck).where(eq(healthCheck.targetId, t.id)).get()?.at;
    if (!lastAt) continue;
    const rows = db.select().from(healthCheck).where(and(eq(healthCheck.targetId, t.id), eq(healthCheck.at, lastAt))).all();
    const byKey = new Map(rows.map((r) => [r.checkKey, r]));
    out[t.id] = t.checks.flatMap((c) => {
      const r = byKey.get(c.id);
      return r ? [{ key: c.id, label: checkLabel(c), ok: r.ok, latencyMs: r.latencyMs, detail: r.detail, certDaysLeft: r.certDaysLeft }] : [];
    });
  }
  return out;
}

// ── Rounds and alerts ─────────────────────────────────────────────────────────────────────────

type HealthGlobal = typeof globalThis & {
  __crmHealthRunning?: boolean;
  __crmHealthCertAlerts?: Map<string, string>;
};

const romeDay = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" }).format(d);

function recipients(db: Db, settings: HealthSettings): string[] {
  const { alertUserIds } = settings;
  return db.select({ id: user.id }).from(user)
    .where(and(
      or(isNull(user.banned), eq(user.banned, false)),
      alertUserIds.length ? inArray(user.id, alertUserIds) : eq(user.role, "admin"),
    )).all().map(({ id }) => id);
}

/** `r.detail` is stored text (Italian, see runCheck): it is data and goes out as it is. */
function failureSummary(target: HealthTarget, results: CheckResult[], locale: Locale = "it"): string {
  const failed = results.filter((r) => !r.ok).map((r) => {
    const check = target.checks.find((c) => c.id === r.checkKey);
    return `${check ? checkLabel(check) : r.checkKey}: ${locale === "hr" && r.detail ? `${tFor(notifyText, locale)("health.checkFailed")}: ${r.detail}` : (r.detail ?? tFor(notifyText, locale)("health.checkFailed"))}`;
  });
  return failed.slice(0, 3).join(" · ");
}

/**
 * Alerts after a round of `target` was stored: «down» when the server enters the down state,
 * «recovered» when it leaves it (if enabled), and «certificate» once a day while one expires soon.
 * The previous state comes from the stored rounds, so a restart does not repeat an alert.
 */
function alertsFor(db: Db, deps: Deps, settings: HealthSettings, target: HealthTarget, at: Date, results: CheckResult[]): NotifyPayload[] {
  const rounds = loadLastRounds(db, target.id, settings.downAfterFailures + 2);
  const states = roundStates(rounds, settings.downAfterFailures);
  const now = states.at(-1);
  const before = states.length > 1 ? states.at(-2) : undefined;
  if (!now) return [];
  const to = recipients(db, settings);
  const out: NotifyPayload[] = [];
  const base = { userIds: to, url: HEALTH_ALERT_URL, tag: `health-${target.id}` };

  if (now === "down" && before !== "down") {
    out.push({
      ...base,
      text: (locale) => {
        const t = tFor(notifyText, locale);
        return {
          title: t("health.downTitle", { label: target.label }),
          body: failureSummary(target, results, locale) || t("health.downFallback"),
        };
      },
    });
  } else if (before === "down" && now !== "down" && settings.alertOnRecovery) {
    const start = outageStart(db, target.id, at);
    const minutes = start === undefined ? 0 : Math.round((at.getTime() - start) / 60_000);
    out.push({
      ...base,
      text: (locale) => {
        const t = tFor(notifyText, locale);
        return {
          title: t("health.recoveredTitle", { label: target.label }),
          body:
            start === undefined
              ? t("health.recoveredBody")
              : recoveryMessage(minutes, locale, "health"),
        };
      },
    });
  }

  const cert = results.reduce<number | null>((m, r) => (r.certDaysLeft === null ? m : m === null ? r.certDaysLeft : Math.min(m, r.certDaysLeft)), null);
  if (cert !== null && cert < CERT_WARN_DAYS) {
    const g = globalThis as HealthGlobal;
    const sent = (g.__crmHealthCertAlerts ??= new Map());
    const day = romeDay(deps.now());
    if (sent.get(target.id) !== day) {
      sent.set(target.id, day);
      out.push({
        ...base, tag: `health-cert-${target.id}`,
        text: (locale) => {
          const t = tFor(notifyText, locale);
          return {
            title: t("health.certTitle", { label: target.label }),
            body:
              cert < 0
                ? t("health.certExpired")
                : cert === 0
                  ? t("health.certToday")
                  : t.plural("health.certDays", cert),
          };
        },
      });
    }
  }
  return out;
}

export type RunOptions = { net?: HealthNet; timeoutMs?: number };

/**
 * One round: every target of the settings, at most 5 at a time, each check under its own timeout.
 * Results are stored and alerts sent. Returns false when a round is already running in this process.
 */
export async function runHealthRound(db: Db, deps: Deps, opts: RunOptions = {}): Promise<boolean> {
  const g = globalThis as HealthGlobal;
  if (g.__crmHealthRunning) return false;
  g.__crmHealthRunning = true;
  try {
    const settings = getSettings(db).health;
    const env: HealthEnv = { now: deps.now, net: opts.net, timeoutMs: opts.timeoutMs };
    await mapPool(settings.targets, CONCURRENCY, async (target) => {
      try {
        const { at, results } = await runTarget(target, env);
        recordResults(db, target.id, at, results);
        for (const notice of alertsFor(db, deps, settings, target, at, results)) fireNotify(deps, notice);
      } catch (e) {
        console.error(`[health] ${target.id}:`, e instanceof Error ? e.message : e);
      }
    });
    return true;
  } finally {
    g.__crmHealthRunning = false;
  }
}

/** Worker step: runs a round when `checkEveryMinutes` has passed since the last stored one. */
export async function runHealthTick(db: Db, deps: Deps, opts: RunOptions = {}): Promise<boolean> {
  const settings = getSettings(db).health;
  if (settings.targets.length === 0) return false;
  const last = db.select({ at: max(healthCheck.at) }).from(healthCheck).get()?.at;
  // 5 s of slack: the worker ticks every 30 s and a round is stamped when its checks start.
  if (last && deps.now().getTime() - last.getTime() < settings.checkEveryMinutes * 60_000 - 5_000) return false;
  return runHealthRound(db, deps, opts);
}

/** «Prova ora»: runs the checks of a (possibly unsaved) target once, stores nothing. */
export async function probeTarget(target: HealthTarget, env: HealthEnv): Promise<CheckResult[]> {
  return (await runTarget(target, env)).results;
}
