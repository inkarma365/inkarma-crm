// Access rules of public shares: which paths a link may serve, the optional password (scrypt),
// the signed "unlocked" cookie and the in-memory limit on wrong passwords. Pure helpers: no DB,
// no storage, so the security-critical bits are easy to test on their own.
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

/** Folder (at the storage root) where transfers keep their uploads; only things inside it are ever auto-deleted. */
export const TRANSFER_ROOT = "Trasferimenti";

// ---------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------

/**
 * True when `p` is a path a share may serve: it is one of the shared paths or inside one of them.
 * Both sides must already be normalized (normalizeDrivePath). Anything with a "." / ".." / empty
 * segment, a backslash or a control character is refused here too, whatever the normalizer did:
 * this check is the last line of defence of the public download routes.
 */
export function isPathShared(sharedPaths: readonly string[], p: string): boolean {
  if (!isCleanPath(p) || p === "") return false;
  return sharedPaths.some((s) => isCleanPath(s) && s !== "" && (p === s || p.startsWith(s + "/")));
}

/** A relative POSIX path made only of real segments (no "", ".", ".." or control characters). */
export function isCleanPath(p: string): boolean {
  if (p === "") return true;
  if (p.startsWith("/") || p.endsWith("/") || /[\\\u0000-\u001f\u007f]/.test(p)) return false;
  return p.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

/** True for a path strictly inside the transfers folder ("Trasferimenti/x", not "Trasferimenti" itself). */
export function isInsideTransferRoot(p: string): boolean {
  return isCleanPath(p) && p.startsWith(TRANSFER_ROOT + "/");
}

/** True when one of the two paths contains the other (or they are equal). */
export function pathsOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
}

// ---------------------------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------------------------

/** Random bytes of a share token (base64url: 43 characters). */
export const SHARE_TOKEN_BYTES = 32;

export function newShareToken(): string {
  return randomBytes(SHARE_TOKEN_BYTES).toString("base64url");
}

/** What is stored to look a token up: sha256, base64url (the clear token is never stored). */
export function hashShareToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

// ---------------------------------------------------------------------------------------------
// Password (scrypt)
// ---------------------------------------------------------------------------------------------

export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 128;
const SCRYPT = { N: 16384, r: 8, p: 1, keyLen: 32, saltLen: 16 } as const;
/** Upper bounds accepted when reading a stored hash back (a damaged row must not cost seconds of CPU). */
const SCRYPT_LIMITS = { N: 1 << 17, r: 16, p: 4 } as const;

function scryptAsync(password: string, salt: Buffer, keyLen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, keyLen, opts, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

const maxmemFor = (N: number, r: number) => 256 * N * r; // 2x the 128*N*r the algorithm needs

/** `scrypt$N$r$p$salt$hash` (salt and hash base64url), random 16-byte salt, 32-byte key. */
export async function hashSharePassword(password: string): Promise<string> {
  const salt = randomBytes(SCRYPT.saltLen);
  const key = await scryptAsync(password, salt, SCRYPT.keyLen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: maxmemFor(SCRYPT.N, SCRYPT.r),
  });
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

/** Constant-time check of a password against a stored hash; false for anything malformed. */
export async function verifySharePassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0)) return false;
  if (N > SCRYPT_LIMITS.N || r > SCRYPT_LIMITS.r || p > SCRYPT_LIMITS.p || (N & (N - 1)) !== 0) return false;
  const salt = Buffer.from(parts[4], "base64url");
  const expected = Buffer.from(parts[5], "base64url");
  if (salt.length === 0 || expected.length === 0) return false;
  try {
    const key = await scryptAsync(password, salt, expected.length, { N, r, p, maxmem: maxmemFor(N, r) });
    return key.length === expected.length && timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// "Unlocked" cookie
// ---------------------------------------------------------------------------------------------

/** The cookie lives 12 hours and only opens the share it was issued for. */
export const UNLOCK_TTL_MS = 12 * 60 * 60 * 1000;
const DEV_UNLOCK_SECRET = "inkarma-dev-only-share-secret";

/** Cookie name for a share (the id is a UUID: only hex digits and dashes). */
export function unlockCookieName(shareId: string): string {
  return `share-${shareId}`;
}

/**
 * HMAC key derived from SECRETS_KEY (or BETTER_AUTH_SECRET), never the raw secret, with a label of
 * its own: the same secret signs nothing else the same way. Dev and tests fall back to a fixed
 * value; production without either variable is an error (env-check refuses to start anyway).
 */
function unlockKey(env: Record<string, string | undefined>): Buffer {
  const secret = env.SECRETS_KEY?.trim() || env.BETTER_AUTH_SECRET?.trim();
  if (!secret && env.NODE_ENV === "production") throw new Error("SECRETS_KEY non impostata: link con password non disponibili");
  return createHmac("sha256", secret || DEV_UNLOCK_SECRET).update("inkarma-share-unlock-v1").digest();
}

function unlockSignature(shareId: string, expSec: number, env: Record<string, string | undefined>): Buffer {
  return createHmac("sha256", unlockKey(env)).update(`${shareId}.${expSec}`).digest();
}

/** `shareId.expiresAtSeconds.signature` (signature base64url), valid for 12 hours from `now`. */
export function signUnlockCookie(shareId: string, now: Date, env: Record<string, string | undefined> = process.env): string {
  const expSec = Math.floor((now.getTime() + UNLOCK_TTL_MS) / 1000);
  return `${shareId}.${expSec}.${unlockSignature(shareId, expSec, env).toString("base64url")}`;
}

/** True only for an untampered, unexpired cookie issued for exactly this share. */
export function verifyUnlockCookie(
  value: string | null | undefined,
  shareId: string,
  now: Date,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!value) return false;
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== shareId || !/^\d{1,12}$/.test(parts[1])) return false;
  const expSec = Number(parts[1]);
  const nowSec = now.getTime() / 1000;
  if (expSec <= nowSec || expSec > nowSec + UNLOCK_TTL_MS / 1000 + 60) return false;
  let given: Buffer;
  try {
    given = Buffer.from(parts[2], "base64url");
    const expected = unlockSignature(shareId, expSec, env);
    return given.length === expected.length && timingSafeEqual(given, expected);
  } catch {
    return false;
  }
}

/** Value of cookie `name` in a `Cookie` request header, or null. */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Wrong-password limit (memory only: one pm2 process; a restart forgives, which is fine)
// ---------------------------------------------------------------------------------------------

export const PASSWORD_ATTEMPTS_PER_HOUR = 10;
const WINDOW_MS = 60 * 60 * 1000;
const MAX_TRACKED = 5000;

const g = globalThis as { __shareAttempts?: Map<string, number[]> };
const attempts = (g.__shareAttempts ??= new Map<string, number[]>());

const attemptKey = (shareId: string, ip: string | null) => `${shareId}|${ip ?? "?"}`;

function recent(key: string, now: number): number[] {
  const list = (attempts.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length === 0) attempts.delete(key);
  else attempts.set(key, list);
  return list;
}

/** False once this IP has already got the password wrong 10 times in the last hour for this share. */
export function passwordAttemptsLeft(shareId: string, ip: string | null, now: Date): boolean {
  return recent(attemptKey(shareId, ip), now.getTime()).length < PASSWORD_ATTEMPTS_PER_HOUR;
}

export function recordPasswordFailure(shareId: string, ip: string | null, now: Date): void {
  const key = attemptKey(shareId, ip);
  const list = recent(key, now.getTime());
  list.push(now.getTime());
  attempts.set(key, list);
  if (attempts.size > MAX_TRACKED) {
    // bound the memory: forget the entries whose newest failure is oldest
    const oldest = [...attempts.entries()].sort((a, b) => (a[1].at(-1) ?? 0) - (b[1].at(-1) ?? 0)).slice(0, MAX_TRACKED / 5);
    for (const [k] of oldest) attempts.delete(k);
  }
}

export function clearPasswordFailures(shareId: string, ip: string | null): void {
  attempts.delete(attemptKey(shareId, ip));
}

/** Test helper: forget every counter. */
export function resetPasswordAttempts(): void {
  attempts.clear();
}

// ---------------------------------------------------------------------------------------------
// Small formatters
// ---------------------------------------------------------------------------------------------

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** 1536 → "1,5 KB" (it-IT, base 1024). */
export function formatShareBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value < 100 ? 1 : 0;
  const text = new Intl.NumberFormat("it-IT", { maximumFractionDigits: digits }).format(Number(value.toFixed(digits)));
  return `${text} ${UNITS[unit]}`;
}
