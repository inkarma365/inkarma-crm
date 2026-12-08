import { and, eq, isNull, lte, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { apiKey, user, type ApiQuotas } from "@/db/schema";
import { clientIp } from "@/lib/client-ip";
import { getSettings } from "@/server/settings";
import { recordAggregate } from "./audit";
import { ipInCidrs } from "./cidr";
import { badRequest, invalidApiKey, rateLimited } from "./errors";
import { CURRENT_PEPPER_VERSION, hashSecret, parseApiKey, verifySecret } from "./keys";
import { DEFAULT_QUOTAS } from "./quota";
import { authBlockedFor, recordAuthFailure } from "./rate-limit";
import { isApiScope, type ApiScope } from "./scopes";

/** Kill switch (docs/api/DESIGN.md §3): `API_DISABLED=1` always wins, else the "API esterna attiva" setting. */
export function isApiEnabled(db: Db, env: Record<string, string | undefined> = process.env): boolean {
  if (env.API_DISABLED?.trim() === "1") return false;
  return getSettings(db).api.enabled;
}

export type ApiPrincipal = {
  /** The key row. Never serialise it: it carries the secret hash. */
  apiKey: typeof apiKey.$inferSelect;
  /** The service account the key acts as; its id is the `byUserId` of every service call. */
  user: { id: string; name: string };
  scopes: ApiScope[];
  /** Daily limits, with defaults for any bucket a key row predates. */
  quotas: ApiQuotas;
  ip: string | null;
};

const QUERY_KEY_NAMES = ["api_key", "key", "token"];
const BEARER_RE = /^Bearer ([^\s]+)$/i;
const LAST_USED_EVERY_MS = 60_000;

/**
 * Authenticates a request (docs/api/DESIGN.md §5, steps 2 and 3). Throws an `ApiError`: 400 for a
 * key in the query string, 429 while the IP is blocked for too many failures, and a generic 401
 * `invalid_api_key` for every other problem (missing or malformed header, unknown key, wrong secret,
 * revoked, expired, deactivated service account, address outside the allowlist). Cookies are ignored.
 * Failures count against the IP and go into the per-minute aggregates. `lastUsedAt` and `lastUsedIp`
 * are refreshed at most once a minute.
 */
export function authenticate(db: Db, req: Request, now: Date = new Date()): ApiPrincipal {
  const nowMs = now.getTime();
  const ip = clientIp(req.headers);
  const ipSubject = `ip:${ip ?? "unknown"}` as const;

  const url = new URL(req.url);
  if (QUERY_KEY_NAMES.some((n) => url.searchParams.has(n))) {
    throw badRequest("api_key_in_query", "Send the API key in the Authorization header, never in the URL");
  }

  const blocked = authBlockedFor(ip, nowMs);
  if (blocked !== null) {
    recordAggregate("rate_limited", ipSubject, nowMs);
    throw rateLimited(blocked);
  }

  const header = req.headers.get("authorization");
  if (header === null) throw invalidApiKey(); // nothing was tried: not counted as a failure
  const fail = (keyRowId?: string): never => {
    recordAuthFailure(ip, nowMs);
    recordAggregate("auth_fail", ipSubject, nowMs);
    if (keyRowId) recordAggregate("auth_fail", `key:${keyRowId}`, nowMs);
    throw invalidApiKey();
  };

  const token = BEARER_RE.exec(header.trim())?.[1];
  const parsed = token ? parseApiKey(token) : null;
  if (!parsed) return fail();

  const row = db.select().from(apiKey).where(eq(apiKey.keyId, parsed.keyId)).get();
  if (!row) {
    hashSecret(parsed.secret, CURRENT_PEPPER_VERSION); // a dummy HMAC: timing does not tell an unknown keyId
    return fail();
  }
  if (!verifySecret(parsed.secret, row.secretHash, row.pepperVersion)) return fail(row.id);

  if (row.revokedAt || row.expiresAt.getTime() <= nowMs) return fail(row.id);
  const acct = db
    .select({ id: user.id, name: user.name, banned: user.banned, isService: user.isService })
    .from(user)
    .where(eq(user.id, row.userId))
    .get();
  if (!acct || !acct.isService || acct.banned) return fail(row.id);
  if (row.allowedCidrs && row.allowedCidrs.length > 0 && (!ip || !ipInCidrs(ip, row.allowedCidrs))) return fail(row.id);

  db.update(apiKey)
    .set({ lastUsedAt: now, lastUsedIp: ip })
    .where(and(eq(apiKey.id, row.id), or(isNull(apiKey.lastUsedAt), lte(apiKey.lastUsedAt, new Date(nowMs - LAST_USED_EVERY_MS)))))
    .run();

  return {
    apiKey: row,
    user: { id: acct.id, name: acct.name },
    scopes: row.scopes.filter(isApiScope),
    quotas: { ...DEFAULT_QUOTAS, ...row.quotas },
    ip,
  };
}
