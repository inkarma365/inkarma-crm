/**
 * Proof-of-work for the public form. Pure: the HMAC signing and the single-use bookkeeping live in
 * `src/server/tickets/antibot.ts`; here the payload type, its encoding and the hash check.
 *
 * Challenge string: `base64url(JSON payload) + "." + base64url(HMAC)`.
 * Solution: a decimal `nonce` (at most 12 digits) with `SHA-256(salt + ":" + nonce)` having at least
 * `bits` leading zero bits.
 */

export type PowChallengePayload = {
  /** Challenge id (single use). */
  id: string;
  /** 16 random bytes, base64url. */
  salt: string;
  bits: number;
  /** Issued at / expires at, ms since epoch. */
  iat: number;
  exp: number;
};

/** Milliseconds a challenge stays valid (2 hours). */
export const POW_TTL_MS = 2 * 60 * 60 * 1000;
/** A form cannot be sent sooner than this after the challenge was issued. */
export const POW_MIN_AGE_MS = 3_000;
export const POW_BITS = { normale: 17, alta: 19 } as const;
/** Extra bits when the last hour had more than 30 submissions. */
export const POW_LOAD_BITS = 3;
export const POW_NONCE_MAX_DIGITS = 12;

/** Number of leading zero bits of `bytes`. */
export function leadingZeroBits(bytes: Uint8Array): number {
  let bits = 0;
  for (const b of bytes) {
    if (b === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(b) - 24;
  }
  return bits;
}

/** The string that is hashed for a given salt and nonce. */
export function powInput(salt: string, nonce: string): string {
  return `${salt}:${nonce}`;
}

/** True for a plain decimal nonce of at most 12 digits (no sign, no spaces, no exponent). */
export function isPowNonce(nonce: string): boolean {
  return new RegExp(`^\\d{1,${POW_NONCE_MAX_DIGITS}}$`).test(nonce);
}

/** True when `nonce` solves the challenge: `sha256` is injected (node:crypto on the server, `src/lib/sha256.ts` in the browser). */
export function checkPow(salt: string, nonce: string, bits: number, sha256: (input: string) => Uint8Array): boolean {
  if (!isPowNonce(nonce) || !Number.isInteger(bits) || bits < 0 || bits > 64) return false;
  return leadingZeroBits(sha256(powInput(salt, nonce))) >= bits;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** `base64url(JSON payload)`: the part of a challenge that is signed. */
export function encodePowPayload(p: PowChallengePayload): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(p)));
}

/** Decodes and shape-checks the payload part of a challenge; null on anything unexpected. */
export function decodePowPayload(encoded: string): PowChallengePayload | null {
  const bytes = fromBase64Url(encoded);
  if (!bytes || bytes.length > 1024) return null;
  let v: unknown;
  try {
    v = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || o.id.length < 1 || o.id.length > 64) return null;
  if (typeof o.salt !== "string" || o.salt.length < 8 || o.salt.length > 64) return null;
  if (typeof o.bits !== "number" || !Number.isInteger(o.bits) || o.bits < 1 || o.bits > 40) return null;
  if (typeof o.iat !== "number" || !Number.isFinite(o.iat) || typeof o.exp !== "number" || !Number.isFinite(o.exp)) return null;
  return { id: o.id, salt: o.salt, bits: o.bits, iat: o.iat, exp: o.exp };
}

/** Splits `payload.signature`; null when it is not exactly two non-empty parts. */
export function splitChallenge(challenge: string): { payload: string; signature: string } | null {
  const parts = challenge.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { payload: parts[0], signature: parts[1] };
}
