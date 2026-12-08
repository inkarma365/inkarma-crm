import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiAuditAgg, apiKey, user } from "@/db/schema";
import { flushAggregates, resetAuditAggregates } from "@/server/api/audit";
import { authenticate, isApiEnabled } from "@/server/api/auth";
import { ApiError } from "@/server/api/errors";
import { type CreateApiKeyInput, createApiKey, parseApiKey, resetPepperWarning, revokeApiKey } from "@/server/api/keys";
import { resetRateLimits } from "@/server/api/rate-limit";
import { createServiceAccount, setServiceAccountActive } from "@/server/api/service-accounts";
import { updateSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";

const now = new Date("2026-12-08T10:00:00Z");

beforeEach(() => {
  resetRateLimits();
  resetAuditAggregates();
  resetPepperWarning();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  delete process.env.TRUSTED_PROXY_HOPS;
});

function setup(over: Partial<CreateApiKeyInput> = {}) {
  const db = createTestDb();
  db.insert(user).values({ id: "admin1", name: "Admin", email: "a@x.it", role: "admin", createdAt: now, updatedAt: now }).run();
  const acct = createServiceAccount(db, { name: "Agente" }, "admin1");
  const { key, plaintext } = createApiKey(db, { name: "k", userId: acct.id, scopes: ["jobs:read"], ...over }, "admin1", now);
  return { db, acct, key, plaintext };
}

const req = (token: string | null, ip: string | null = "9.9.9.9", url = "https://crm.test/api/v1/customers", extra: Record<string, string> = {}) =>
  new Request(url, {
    headers: { ...(token !== null ? { authorization: token } : {}), ...(ip ? { "x-real-ip": ip } : {}), ...extra },
  });

function fails(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error("expected an ApiError");
}

describe("authenticate: success", () => {
  it("returns the principal: key row, service account, scopes, quotas, ip", () => {
    const { db, acct, key, plaintext } = setup({ scopes: ["jobs:read", "tasks:read"] });
    const p = authenticate(db, req(`Bearer ${plaintext}`), now);
    expect(p.apiKey.id).toBe(key.id);
    expect(p.user).toEqual({ id: acct.id, name: "Agente" });
    expect(p.scopes).toEqual(["jobs:read", "tasks:read"]);
    expect(p.quotas.drafts).toBe(100);
    expect(p.ip).toBe("9.9.9.9");
  });

  it("accepts a lower-case bearer scheme; ignores cookies", () => {
    const { db, plaintext } = setup();
    expect(authenticate(db, req(`bearer ${plaintext}`), now).apiKey.keyId).toBe(parseApiKey(plaintext)!.keyId);
    expect(fails(() => authenticate(db, req(null, "9.9.9.9", undefined, { cookie: `session=${plaintext}` }), now)).code).toBe("invalid_api_key");
  });

  it("updates lastUsedAt and lastUsedIp at most once a minute", () => {
    const { db, key, plaintext } = setup();
    const used = () => db.select().from(apiKey).where(eq(apiKey.id, key.id)).get()!;
    authenticate(db, req(`Bearer ${plaintext}`, "1.1.1.1"), now);
    expect([used().lastUsedAt, used().lastUsedIp]).toEqual([now, "1.1.1.1"]);
    authenticate(db, req(`Bearer ${plaintext}`, "2.2.2.2"), new Date(now.getTime() + 30_000));
    expect([used().lastUsedAt, used().lastUsedIp]).toEqual([now, "1.1.1.1"]);
    const t = new Date(now.getTime() + 61_000);
    authenticate(db, req(`Bearer ${plaintext}`, "2.2.2.2"), t);
    expect([used().lastUsedAt, used().lastUsedIp]).toEqual([t, "2.2.2.2"]);
  });
});

describe("authenticate: every failure is the same generic 401", () => {
  const generic = (e: ApiError) => {
    expect([e.status, e.code, e.message]).toEqual([401, "invalid_api_key", "Missing or invalid API key"]);
  };

  it("missing, malformed and unknown credentials", () => {
    const { db, plaintext } = setup();
    const { secret } = parseApiKey(plaintext)!;
    for (const h of [null, "", "Bearer", "Bearer ", "Basic abc", plaintext, `Bearer ${plaintext}x`, "Bearer inkcrm_aaaaaaaaaaaa_" + secret, "Bearer nonsense"]) {
      generic(fails(() => authenticate(db, req(h), now)));
    }
  });

  it("right keyId, wrong secret", () => {
    const { db, plaintext } = setup();
    const wrong = plaintext.slice(0, -1) + (plaintext.endsWith("A") ? "B" : "A");
    generic(fails(() => authenticate(db, req(`Bearer ${wrong}`), now)));
  });

  it("revoked, expired (at the exact instant too), deactivated service account", () => {
    const { db, acct, key, plaintext } = setup();
    const auth = (at: Date) => () => authenticate(db, req(`Bearer ${plaintext}`), at);
    generic(fails(auth(new Date(key.expiresAt.getTime()))));
    generic(fails(auth(new Date(key.expiresAt.getTime() + 1))));
    expect(auth(new Date(key.expiresAt.getTime() - 1))().apiKey.id).toBe(key.id);
    setServiceAccountActive(db, acct.id, false, now);
    generic(fails(auth(now)));
    setServiceAccountActive(db, acct.id, true, now);
    expect(auth(now)().apiKey.id).toBe(key.id);
    revokeApiKey(db, key.id, "admin1", now);
    generic(fails(auth(now)));
  });

  it("a key whose user is not a service account is refused", () => {
    const { db, acct, plaintext } = setup();
    db.update(user).set({ isService: false }).where(eq(user.id, acct.id)).run();
    generic(fails(() => authenticate(db, req(`Bearer ${plaintext}`), now)));
  });
});

describe("authenticate: CIDR allowlist", () => {
  it("accepts an address inside, refuses outside and an undeterminable IP", () => {
    const { db, plaintext } = setup({ allowedCidrs: ["10.0.0.0/8", "2001:db8::/32"] });
    const ok = (ip: string | null) => () => authenticate(db, req(`Bearer ${plaintext}`, ip), now);
    expect(ok("10.2.3.4")().ip).toBe("10.2.3.4");
    expect(ok("2001:db8::5")().ip).toBe("2001:db8::5");
    expect(ok("::ffff:10.2.3.4")().ip).toBe("::ffff:10.2.3.4");
    expect(fails(ok("11.0.0.1")).code).toBe("invalid_api_key");
    expect(fails(ok(null)).code).toBe("invalid_api_key");
  });

  it("an IP header is trusted according to TRUSTED_PROXY_HOPS only", () => {
    const { db, plaintext } = setup({ allowedCidrs: ["10.0.0.0/8"] });
    process.env.TRUSTED_PROXY_HOPS = "1";
    const viaXff = new Request("https://crm.test/api/v1/x", { headers: { authorization: `Bearer ${plaintext}`, "x-forwarded-for": "6.6.6.6, 10.1.1.1", "x-real-ip": "6.6.6.6" } });
    expect(authenticate(db, viaXff, now).ip).toBe("10.1.1.1");
    const spoof = new Request("https://crm.test/api/v1/x", { headers: { authorization: `Bearer ${plaintext}`, "x-forwarded-for": "10.1.1.1, 6.6.6.6" } });
    expect(fails(() => authenticate(db, spoof, now)).code).toBe("invalid_api_key");
  });

  it("no allowlist means any address, even an unknown one", () => {
    const { db, plaintext } = setup();
    expect(authenticate(db, req(`Bearer ${plaintext}`, null), now).ip).toBeNull();
  });
});

describe("authenticate: key in the query string", () => {
  it("is a 400, whatever the parameter among api_key, key, token", () => {
    const { db, plaintext } = setup();
    for (const p of ["api_key", "key", "token"]) {
      const e = fails(() => authenticate(db, req(`Bearer ${plaintext}`, "9.9.9.9", `https://crm.test/api/v1/x?${p}=${plaintext}`), now));
      expect([e.status, e.code]).toEqual([400, "api_key_in_query"]);
    }
    expect(authenticate(db, req(`Bearer ${plaintext}`, "9.9.9.9", "https://crm.test/api/v1/x?limit=5"), now).apiKey.id).toBeTruthy();
  });
});

describe("authenticate: brute-force limiter", () => {
  it("20 failures from one IP block it for 15 minutes, even with a valid key; other IPs are unaffected", () => {
    const { db, plaintext } = setup();
    for (let i = 0; i < 20; i++) expect(fails(() => authenticate(db, req("Bearer nope", "5.5.5.5"), now)).status).toBe(401);
    const blocked = fails(() => authenticate(db, req(`Bearer ${plaintext}`, "5.5.5.5"), now));
    expect([blocked.status, blocked.code, blocked.retryAfterS]).toEqual([429, "rate_limited", 900]);
    expect(authenticate(db, req(`Bearer ${plaintext}`, "6.6.6.6"), now).apiKey.keyId).toBeTruthy();
    expect(authenticate(db, req(`Bearer ${plaintext}`, "5.5.5.5"), new Date(now.getTime() + 15 * 60_000 + 1)).apiKey.keyId).toBeTruthy();
  });

  it("a request with no Authorization header is not counted as a failure", () => {
    const { db, plaintext } = setup();
    for (let i = 0; i < 40; i++) expect(fails(() => authenticate(db, req(null, "5.5.5.5"), now)).status).toBe(401);
    expect(authenticate(db, req(`Bearer ${plaintext}`, "5.5.5.5"), now).apiKey.keyId).toBeTruthy();
  });

  it("failures and blocks are aggregated per IP, and per key when the key exists", () => {
    const { db, key, plaintext } = setup();
    const wrong = plaintext.slice(0, -1) + (plaintext.endsWith("A") ? "B" : "A");
    fails(() => authenticate(db, req("Bearer nope", "5.5.5.5"), now));
    fails(() => authenticate(db, req(`Bearer ${wrong}`, "5.5.5.5"), now));
    flushAggregates(db);
    const rows = db.select().from(apiAuditAgg).all();
    const count = (subject: string) => rows.find((r) => r.subject === subject && r.kind === "auth_fail")?.count;
    expect(count("ip:5.5.5.5")).toBe(2);
    expect(count(`key:${key.id}`)).toBe(1);
  });
});

describe("isApiEnabled", () => {
  it("follows the setting, which is off by default; API_DISABLED=1 always wins", () => {
    const { db } = setup();
    expect(isApiEnabled(db, {})).toBe(false);
    updateSettings(db, { api: { enabled: true } });
    expect(isApiEnabled(db, {})).toBe(true);
    expect(isApiEnabled(db, { API_DISABLED: "0" })).toBe(true);
    expect(isApiEnabled(db, { API_DISABLED: "1" })).toBe(false);
    updateSettings(db, { api: { enabled: false } });
    expect(isApiEnabled(db, {})).toBe(false);
  });
});
