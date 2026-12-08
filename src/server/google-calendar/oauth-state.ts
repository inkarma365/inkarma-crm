import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Name of the short-lived cookie that carries the OAuth `state` and PKCE verifier between connect and callback. */
export const OAUTH_COOKIE = "gcal_oauth";
/** The cookie (and the whole consent round-trip) is valid for 10 minutes. */
export const OAUTH_TTL_MS = 10 * 60 * 1000;

const DEV_SECRET = "inkarma-dev-only-gcal-oauth-secret";
const KEY_LABEL = "inkarma-gcal-oauth-v1";

/** HMAC secret: BETTER_AUTH_SECRET (required in production by env-check); a fixed value in dev and tests. */
export function oauthStateSecret(env: Record<string, string | undefined> = process.env): string {
  const s = env.BETTER_AUTH_SECRET?.trim();
  if (s) return s;
  if (env.NODE_ENV === "production") throw new Error("BETTER_AUTH_SECRET non impostata: collegamento Google Calendar non disponibile");
  return DEV_SECRET;
}

/** Domain-separated key: the session secret itself is never used to sign this cookie. */
function signingKey(secret: string): Buffer {
  return createHmac("sha256", secret).update(KEY_LABEL).digest();
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", signingKey(secret)).update(payload).digest("base64url");
}

/**
 * New `state` + PKCE pair for one connect attempt. `cookieValue` is signed and bound to the user:
 * base64url(JSON {u, s, v, exp}) + "." + HMAC. `state` and `codeChallenge` go to Google; the
 * verifier only lives inside the cookie.
 */
export function createOAuthState(
  userId: string,
  secret: string = oauthStateSecret(),
  now: Date = new Date(),
): { cookieValue: string; state: string; codeChallenge: string } {
  const state = randomBytes(32).toString("base64url");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  const payload = Buffer.from(JSON.stringify({ u: userId, s: state, v: codeVerifier, exp: now.getTime() + OAUTH_TTL_MS })).toString("base64url");
  return { cookieValue: `${payload}.${sign(payload, secret)}`, state, codeChallenge };
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The verifier when the cookie is authentic, unexpired, and matches this user and the `state` Google returned; otherwise null. */
export function readOAuthState(
  cookieValue: string | undefined | null,
  userId: string,
  state: string | undefined | null,
  secret: string = oauthStateSecret(),
  now: Date = new Date(),
): { codeVerifier: string } | null {
  if (!cookieValue || !state) return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 2) return null;
  const [payload, mac] = parts;
  if (!safeEqual(mac, sign(payload, secret))) return null;
  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { u, s, v, exp } = data as Record<string, unknown>;
  if (typeof u !== "string" || typeof s !== "string" || typeof v !== "string" || typeof exp !== "number") return null;
  if (now.getTime() >= exp) return null;
  if (!safeEqual(u, userId) || !safeEqual(s, state)) return null;
  return { codeVerifier: v };
}
