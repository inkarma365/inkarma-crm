/**
 * Antibot layers of the public ticket form (docs/assistenza/DESIGN.md «Antibot»): signed
 * proof-of-work challenges, rate limits shared between processes (`ticket_rate`), email domain check
 * (MX), blocked senders and the load alarm. SERVER ONLY.
 *
 * Every limit lives in the database, never in memory: during a `pm2 reload` two processes run for a
 * few seconds and both must see the same counters and the same used challenges.
 */
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { promises as dns } from "node:dns";
import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { ticketBlock, ticketPowUsed, ticketRate, user as userTable } from "@/db/schema";
import { isEmailAddress } from "@/domain/mail/addresses";
import {
  checkPow,
  decodePowPayload,
  encodePowPayload,
  POW_BITS,
  POW_LOAD_BITS,
  POW_MIN_AGE_MS,
  POW_TTL_MS,
  splitChallenge,
  type PowChallengePayload,
} from "@/domain/tickets/pow";
import { normalizeDomain } from "@/domain/tickets/text";
import { pushToUser } from "@/server/notify";
import { sendPush as realSendPush, type SendPush } from "@/server/push";
import { getSettings } from "@/server/settings";

const DEV_SECRET = "inkarma-dev-only-ticket-secret";
const POW_LABEL = "inkarma-ticket-pow-v1";
const RATE_LABEL = "inkarma-ticket-rate-v1";
const IP_LABEL = "inkarma-ticket-ip-v1";

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Submissions in the last hour above which the challenge gets harder / above which the form closes. */
export const LOAD_BITS_THRESHOLD = 30;
export const LOAD_CLOSE_THRESHOLD = 100;

// ── Keys ─────────────────────────────────────────────────────────────────────────────────────

/** HMAC secret: BETTER_AUTH_SECRET (required in production); a fixed value in dev and tests. */
export function ticketSecret(env: Record<string, string | undefined> = process.env): string {
  const s = env.BETTER_AUTH_SECRET?.trim();
  if (s) return s;
  if (env.NODE_ENV === "production") throw new Error("BETTER_AUTH_SECRET non impostata: assistenza online non disponibile");
  return DEV_SECRET;
}

/** Domain-separated key: the session secret itself never signs anything of the tickets. */
function keyFor(label: string, env?: Record<string, string | undefined>): Buffer {
  return createHmac("sha256", ticketSecret(env)).update(label).digest();
}

function mac(label: string, value: string): string {
  return createHmac("sha256", keyFor(label)).update(value).digest("base64url");
}

/** HMAC of the client IP stored on the ticket (never the IP itself). */
export function ipHash(ip: string): string {
  return mac(IP_LABEL, ip).slice(0, 32);
}

/** Bucket of a rate limit for an IP: `<action>:ip:<hmac>`. */
export function ipBucket(action: string, ip: string): string {
  return `${action}:ip:${mac(RATE_LABEL, `ip:${ip}`).slice(0, 32)}`;
}

/** Bucket of a rate limit for an email address (case-insensitive). */
export function emailBucket(action: string, email: string): string {
  return `${action}:email:${mac(RATE_LABEL, `email:${email.trim().toLowerCase()}`).slice(0, 32)}`;
}

/** Bucket of a rate limit for a ticket id (portal actions). */
export function ticketBucket(action: string, ticketId: string): string {
  return `${action}:ticket:${ticketId}`;
}

/** Buckets shared by everybody. */
export const GLOBAL_SUBMIT_BUCKET = "submit:all";
const LOAD_ALERT_BUCKET = "alert:load";

// ── Rate limits on the database ──────────────────────────────────────────────────────────────

/** Records one event in `bucket`. */
export function hit(db: Db, bucket: string, now: Date): void {
  db.insert(ticketRate).values({ bucket, at: now }).run();
}

/** Events of `bucket` in the last `sinceMs` milliseconds. */
export function count(db: Db, bucket: string, sinceMs: number, now: Date): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(ticketRate)
    .where(and(eq(ticketRate.bucket, bucket), gt(ticketRate.at, new Date(now.getTime() - sinceMs))))
    .get();
  return Number(row?.n ?? 0);
}

export type RateLimit = { windowMs: number; max: number };

/**
 * Takes a slot of `bucket`: true (and one event recorded) when every limit still has room, false
 * (nothing recorded) otherwise. Count and insert run in ONE immediate transaction, so two
 * processes cannot both take the last slot.
 */
export function takeSlot(db: Db, bucket: string, limits: readonly RateLimit[], now: Date): boolean {
  return db.transaction(
    (tx) => {
      const t = tx as unknown as Db;
      for (const l of limits) if (count(t, bucket, l.windowMs, now) >= l.max) return false;
      hit(t, bucket, now);
      return true;
    },
    { behavior: "immediate" },
  );
}

/** Automatic emails to one address: at most 3 per hour and 10 per day. */
export const AUTO_MAIL_LIMITS: readonly RateLimit[] = [
  { windowMs: HOUR, max: 3 },
  { windowMs: DAY, max: 10 },
];

/** True when an automatic email to `address` may go out (and records it). */
export function takeAutoMailSlot(db: Db, address: string, now: Date): boolean {
  return takeSlot(db, emailBucket("automail", address), AUTO_MAIL_LIMITS, now);
}

/** Deletes old rate events and used challenges (called by the worker). */
export function purgeAntibot(db: Db, now: Date): number {
  const old = db.delete(ticketRate).where(lt(ticketRate.at, new Date(now.getTime() - 2 * DAY))).run().changes;
  const used = db.delete(ticketPowUsed).where(lt(ticketPowUsed.expiresAt, now)).run().changes;
  return Number(old) + Number(used);
}

// ── Load ─────────────────────────────────────────────────────────────────────────────────────

/** Records one accepted submission of the public form (for the load figures). */
export function recordSubmission(db: Db, now: Date): void {
  hit(db, GLOBAL_SUBMIT_BUCKET, now);
}

/** Submissions accepted in the last hour. */
export function submissionsLastHour(db: Db, now: Date): number {
  return count(db, GLOBAL_SUBMIT_BUCKET, HOUR, now);
}

/** Push to the administrators (one per hour): the public form is closed for load. Never throws. */
export async function pushLoadAlert(db: Db, send: SendPush = realSendPush): Promise<void> {
  try {
    const admins = db
      .select({ id: userTable.id })
      .from(userTable)
      .where(and(eq(userTable.role, "admin"), eq(userTable.banned, false)))
      .all();
    const message = {
      title: "Troppe richieste di assistenza",
      body: "Il modulo pubblico ha ricevuto più di 100 richieste nell'ultima ora ed è stato chiuso per qualche minuto.",
      url: "/impostazioni/assistenza",
      tag: "ticket:load",
    };
    await Promise.all(admins.map((a) => pushToUser(db, a.id, message, send)));
  } catch (e) {
    console.error("[tickets] avviso di carico non riuscito", e instanceof Error ? e.message : e);
  }
}

/**
 * True when the form received more than 100 submissions in the last hour (it answers «Troppe
 * richieste in questo momento»). The first time in each hour the administrators get a push
 * (fire and forget; `deps.sendPush` for tests).
 */
export function loadTooHigh(db: Db, now: Date, deps: { sendPush?: SendPush } = {}): boolean {
  if (submissionsLastHour(db, now) <= LOAD_CLOSE_THRESHOLD) return false;
  if (takeSlot(db, LOAD_ALERT_BUCKET, [{ windowMs: HOUR, max: 1 }], now)) void pushLoadAlert(db, deps.sendPush);
  return true;
}

// ── Proof-of-work ────────────────────────────────────────────────────────────────────────────

const nodeSha256 = (input: string): Uint8Array => createHash("sha256").update(input).digest();

/** Minimum bits for a new challenge now: the level of the settings, +3 under load. */
export function currentPowBits(db: Db, now: Date): number {
  const base = POW_BITS[getSettings(db).tickets.antiBot];
  return base + (submissionsLastHour(db, now) > LOAD_BITS_THRESHOLD ? POW_LOAD_BITS : 0);
}

export type IssuedChallenge = { challenge: string; salt: string; bits: number; iat: number; exp: number };

/** A new signed challenge; the solution is a nonce for `salt` (see `src/domain/tickets/pow.ts`). Writes nothing. */
export function issueChallenge(db: Db, now: Date): IssuedChallenge {
  const payload: PowChallengePayload = {
    id: randomUUID(),
    salt: randomBytes(16).toString("base64url"),
    bits: currentPowBits(db, now),
    iat: now.getTime(),
    exp: now.getTime() + POW_TTL_MS,
  };
  const encoded = encodePowPayload(payload);
  return { challenge: `${encoded}.${mac(POW_LABEL, encoded)}`, salt: payload.salt, bits: payload.bits, iat: payload.iat, exp: payload.exp };
}

export type ChallengeFailure = "invalida" | "scaduta" | "troppo_presto" | "difficolta" | "soluzione" | "gia_usata";
export type ChallengeResult = { ok: true } | { ok: false; reason: ChallengeFailure };

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Checks a solved challenge: signature (constant time), not expired, at least 3 s since it was
 * issued, bits not below the current minimum, the hash, and single use (`ticket_pow_used` insert:
 * a conflict means somebody — maybe the other process — already redeemed it).
 */
export function verifyChallenge(db: Db, challenge: string, nonce: string, now: Date): ChallengeResult {
  const parts = splitChallenge(challenge);
  if (!parts) return { ok: false, reason: "invalida" };
  if (!safeEqual(parts.signature, mac(POW_LABEL, parts.payload))) return { ok: false, reason: "invalida" };
  const p = decodePowPayload(parts.payload);
  if (!p) return { ok: false, reason: "invalida" };
  if (p.exp <= now.getTime()) return { ok: false, reason: "scaduta" };
  if (now.getTime() - p.iat < POW_MIN_AGE_MS) return { ok: false, reason: "troppo_presto" };
  if (p.bits < currentPowBits(db, now)) return { ok: false, reason: "difficolta" };
  if (!checkPow(p.salt, nonce, p.bits, nodeSha256)) return { ok: false, reason: "soluzione" };
  const res = db
    .insert(ticketPowUsed)
    .values({ id: p.id, expiresAt: new Date(p.exp) })
    .onConflictDoNothing()
    .run();
  if (Number(res.changes) === 0) return { ok: false, reason: "gia_usata" };
  return { ok: true };
}

/** What the form tells the customer for each failure. */
export function challengeMessage(reason: ChallengeFailure): string {
  switch (reason) {
    case "troppo_presto":
      return "La verifica antispam non è ancora pronta: attenda qualche secondo e riprovi.";
    case "gia_usata":
    case "scaduta":
    case "difficolta":
    case "invalida":
    case "soluzione":
      return "La verifica antispam non è riuscita: attenda qualche secondo e riprovi.";
  }
}

// ── Email domain ─────────────────────────────────────────────────────────────────────────────

/** The three lookups used; injectable (tests, `TICKET_DNS=fake`). */
export type DnsResolver = Pick<typeof dns, "resolveMx" | "resolve4" | "resolve6">;

const DNS_TIMEOUT_MS = 3000;
const DNS_CACHE_MS = HOUR;
const DNS_CACHE_MAX = 2000;
const dnsCache = new Map<string, { ok: boolean; until: number }>();

/** Test hook: forgets cached lookups. */
export function clearDnsCache(): void {
  dnsCache.clear();
}

const code = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? "");
/** The lookup completed and the domain simply has no such records. */
const isNoData = (c: string) => c === "ENODATA" || c === "ENOTFOUND" || c === "ENOENT";

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** `TICKET_DNS=fake`: example.com/.org/.net and everything but `*.invalid` is fine. Tests and e2e only. */
function fakeDomainOk(domain: string): boolean {
  return !(domain === "invalid" || domain.endsWith(".invalid"));
}

/**
 * True when the domain of `email` can receive mail: an MX record (not the «null MX» `.`), else an
 * A/AAAA record. Lookup errors that say nothing about the domain (timeout, refused, SERVFAIL)
 * accept the address. Results are cached for an hour (in memory: it is only a performance aid).
 * `resolver` is injectable; `TICKET_DNS=fake` replaces the network in tests.
 */
export async function checkEmailDomain(
  email: string,
  resolver?: DnsResolver,
  now: Date = new Date(),
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  const at = email.lastIndexOf("@");
  const raw = at < 0 ? "" : email.slice(at + 1).trim().toLowerCase().replace(/\.$/, "");
  const domain = normalizeDomain(raw) ?? "";
  if (!domain) return false;
  if (!resolver && env.TICKET_DNS === "fake") return fakeDomainOk(domain);

  const cached = dnsCache.get(domain);
  if (cached && cached.until > now.getTime()) return cached.ok;

  const r = resolver ?? dns;
  try {
    const mx = await withTimeout(r.resolveMx(domain), DNS_TIMEOUT_MS);
    // a «null MX» (RFC 7505, exchange `.`) says the domain accepts no mail
    if (mx.length > 0) return cache(domain, mx.some((m) => !!m.exchange && m.exchange !== "."), now);
  } catch (e) {
    if (!isNoData(code(e))) return true; // network trouble: do not turn a customer away for it
  }
  // no MX record: the domain itself may receive mail (RFC 5321 implicit MX)
  let ok = false;
  for (const lookup of [() => r.resolve4(domain), () => r.resolve6(domain)]) {
    try {
      const addrs = await withTimeout(lookup(), DNS_TIMEOUT_MS);
      if (addrs.length > 0) {
        ok = true;
        break;
      }
    } catch (e) {
      if (!isNoData(code(e))) return true; // network trouble: do not turn a customer away for it
    }
  }
  return cache(domain, ok, now);
}

function cache(domain: string, ok: boolean, now: Date): boolean {
  if (dnsCache.size >= DNS_CACHE_MAX) dnsCache.clear();
  dnsCache.set(domain, { ok, until: now.getTime() + DNS_CACHE_MS });
  return ok;
}

// ── Blocks ───────────────────────────────────────────────────────────────────────────────────

/** True when the address, or its domain (or a parent domain), is in `ticket_block`. */
export function isBlocked(db: Db, email: string): boolean {
  const address = email.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at < 1 || !isEmailAddress(address)) return false;
  const labels = address.slice(at + 1).split(".");
  const domains: string[] = [];
  for (let i = 0; i + 1 < labels.length; i++) domains.push(labels.slice(i).join("."));
  const rows = db
    .select({ id: ticketBlock.id })
    .from(ticketBlock)
    .where(
      sql`(${ticketBlock.kind} = 'email' AND ${ticketBlock.value} = ${address}) OR (${ticketBlock.kind} = 'dominio' AND ${inArray(ticketBlock.value, domains.length ? domains : [""])})`,
    )
    .limit(1)
    .all();
  return rows.length > 0;
}
