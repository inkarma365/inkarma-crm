import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import type { Db } from "@/db/client";
import { createAuth } from "@/lib/auth-core";
import { user } from "@/db/schema";
import { resetAuditAggregates } from "@/server/api/audit";
import { type CreateApiKeyInput, createApiKey, resetPepperWarning } from "@/server/api/keys";
import { handleHttp } from "@/server/api/pipeline";
import { resetRateLimits } from "@/server/api/rate-limit";
import type { ApiOperation } from "@/server/api/registry/types";
import { createServiceAccount } from "@/server/api/service-accounts";
import { updateSettings } from "@/server/settings";
import { createTestDb } from "./db";
import { testDeps } from "./deps";

/** Fixed instant of every helper call (keys are created and expire relative to it). */
export const API_NOW = new Date("2026-12-08T10:00:00Z");

/** Clears the in-memory API state (rate limits, auth blocks, failure aggregates). `setupApi` calls it. */
export function resetApiState(): void {
  resetRateLimits();
  resetAuditAggregates();
  resetPepperWarning();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  delete process.env.TRUSTED_PROXY_HOPS;
  delete process.env.API_DISABLED;
}

/**
 * Signs a human in through the real Better Auth instance and returns the `Cookie` header a browser
 * would send (real cookie name, signed value), plus the session as Better Auth itself resolves it.
 * Use it to prove that a session is never accepted where an API key is required.
 */
export async function createHumanSession(db: Db, email = "persona@x.it", password = "Password-123") {
  const auth = createAuth(db);
  await auth.api.createUser({ body: { email, name: "Persona", password, role: "user" } });
  const { headers } = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
  const cookie = headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const resolved = await auth.api.getSession({ headers: new Headers({ cookie }) });
  return { cookie, userId: resolved?.user.id ?? null, email };
}

export type ApiKeyFixture = { id: string; keyId: string; plaintext: string };

export type CallOptions = {
  method?: string;
  /** Path under /api/v1 (`"/customers/abc?limit=5"`). */
  query?: Record<string, string>;
  /** JSON body (sent with Content-Type: application/json) unless `rawBody` is given. */
  body?: unknown;
  /** Raw body with its own Content-Type (uploads). */
  rawBody?: { content: BodyInit; contentType: string };
  headers?: Record<string, string>;
  /** Plaintext key to authenticate with (default: the fixture's key). `null` sends no Authorization header. */
  key?: string | null;
  /** `"auto"` (default) adds a fresh Idempotency-Key to POST/PUT/PATCH/DELETE; a string uses it; `false` sends none. */
  idempotencyKey?: string | false | "auto";
  /** If-Match header. */
  ifMatch?: string;
  /** Client IP, via X-Real-IP (default 9.9.9.9). `null` sends none. */
  ip?: string | null;
  /** Serve this operation list instead of the registry. */
  registry?: readonly ApiOperation[];
  now?: Date;
};

export type ApiResult = {
  status: number;
  headers: Headers;
  /** Parsed JSON body (null when the body is not JSON or empty). */
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  res: Response;
};

/**
 * A database with the API enabled, one service account and a key, plus `call()` to drive `handleHttp`.
 *
 *   const api = setupApi({ scopes: ["customers:read"] });
 *   const r = await api.call("/customers", { query: { limit: "5" } });
 *   const other = api.addKey(["customers:write"]);       // another key on the same account
 *   await api.call("/customers", { method: "POST", body: {...}, key: other.plaintext });
 */
export function setupApi(
  init: { scopes?: string[]; enabled?: boolean; key?: Partial<CreateApiKeyInput>; registry?: readonly ApiOperation[] } = {},
) {
  resetApiState();
  const db: Db = createTestDb();
  db.insert(user).values({ id: "admin1", name: "Admin", email: "admin@x.it", role: "admin", createdAt: API_NOW, updatedAt: API_NOW }).run();
  if (init.enabled !== false) updateSettings(db, { api: { enabled: true } });
  const account = createServiceAccount(db, { name: "Agente" }, "admin1");
  const { deps, sent, notified } = testDeps({ now: () => API_NOW });

  function addKey(scopes: string[], over: Partial<CreateApiKeyInput> = {}): ApiKeyFixture & { info: ReturnType<typeof createApiKey>["key"] } {
    const { key, plaintext } = createApiKey(
      db,
      { name: `key-${randomUUID().slice(0, 4)}`, userId: account.id, scopes, confirmSeparation: true, ...over },
      "admin1",
      API_NOW,
    );
    return { id: key.id, keyId: key.keyId, plaintext, info: key };
  }

  // a key needs at least one scope: operations that need none (`/me`) are called with a placeholder
  const main = addKey(init.scopes?.length ? init.scopes : ["catalog:read"], init.key);

  async function call(path: string, o: CallOptions = {}): Promise<ApiResult> {
    const method = (o.method ?? "GET").toUpperCase();
    const url = new URL(`https://crm.test/api/v1${path.startsWith("/") ? path : `/${path}`}`);
    for (const [k, v] of Object.entries(o.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = {};
    const token = o.key === undefined ? main.plaintext : o.key;
    if (token !== null) headers.authorization = `Bearer ${token}`;
    const ip = o.ip === undefined ? "9.9.9.9" : o.ip;
    if (ip) headers["x-real-ip"] = ip;
    let body: BodyInit | undefined;
    if (o.rawBody) {
      body = o.rawBody.content;
      headers["content-type"] = o.rawBody.contentType;
    } else if (o.body !== undefined) {
      body = JSON.stringify(o.body);
      headers["content-type"] = "application/json";
    }
    const mutating = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
    const idem = o.idempotencyKey ?? "auto";
    if (mutating && idem !== false) headers["idempotency-key"] = idem === "auto" ? randomUUID() : idem;
    if (o.ifMatch !== undefined) headers["if-match"] = o.ifMatch;
    Object.assign(headers, o.headers);
    const req = new Request(url, { method, headers, body });
    const res = await handleHttp(req, { db, deps, now: o.now ?? API_NOW, registry: o.registry ?? init.registry, revalidate: () => {} });
    const text = await res.clone().text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, body: json, res };
  }

  return { db, account, deps, sent, notified, key: main, addKey, call, now: API_NOW };
}

export type ApiFixture = ReturnType<typeof setupApi>;
