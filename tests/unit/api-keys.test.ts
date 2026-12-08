import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiAction, apiKey, user } from "@/db/schema";
import { UserError } from "@/server/errors";
import {
  createApiKey,
  generateApiKey,
  getPepper,
  hashSecret,
  parseApiKey,
  resetPepperWarning,
  revokeApiKey,
  updateApiKey,
  verifySecret,
} from "@/server/api/keys";
import { createServiceAccount } from "@/server/api/service-accounts";
import { DEFAULT_QUOTAS } from "@/server/api/quota";
import { createTestDb } from "../helpers/db";

const now = new Date("2026-12-08T10:00:00Z");
const DAY = 86_400_000;

function setup() {
  const db = createTestDb();
  db.insert(user).values({ id: "admin1", name: "Admin", email: "a@x.it", role: "admin", createdAt: now, updatedAt: now }).run();
  db.insert(user).values({ id: "u1", name: "Person", email: "u@x.it", role: "user", createdAt: now, updatedAt: now }).run();
  const acct = createServiceAccount(db, { name: "Agente" }, "admin1");
  return { db, acct };
}

afterEach(() => vi.restoreAllMocks());

describe("key format", () => {
  it("generateApiKey matches the strict regex and parseApiKey round-trips", () => {
    for (let i = 0; i < 50; i++) {
      const k = generateApiKey();
      expect(k.keyId).toMatch(/^[a-z2-7]{12}$/);
      expect(k.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(k.plaintext).toBe(`inkcrm_${k.keyId}_${k.secret}`);
      expect(parseApiKey(k.plaintext)).toEqual({ keyId: k.keyId, secret: k.secret });
    }
    expect(generateApiKey().plaintext).not.toBe(generateApiKey().plaintext);
  });

  it("parseApiKey rejects anything that is not exactly the format", () => {
    const { plaintext } = generateApiKey();
    const bad = [
      "",
      plaintext + "x",
      plaintext.slice(0, -1),
      ` ${plaintext}`,
      `${plaintext}\n`,
      plaintext.replace("inkcrm_", "inkcrx_"),
      plaintext.replace(/^inkcrm_[a-z2-7]/, "inkcrm_1"), // 1 is not base32
      plaintext.replace(/^inkcrm_[a-z2-7]/, "inkcrm_A"), // upper case
      "inkcrm_abcdefghijkl_" + "a".repeat(44),
      "inkcrm_abcdefghijkl_" + "a".repeat(42) + "+",
      "Bearer " + plaintext,
    ];
    for (const b of bad) expect(parseApiKey(b), b).toBeNull();
  });
});

describe("pepper and hashing", () => {
  it("hashSecret is a deterministic hex HMAC that depends on the secret", () => {
    const a = hashSecret("secret-a");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSecret("secret-a")).toBe(a);
    expect(hashSecret("secret-b")).not.toBe(a);
    expect(a).not.toContain("secret-a");
  });

  it("verifySecret accepts the right secret only, and survives a malformed stored hash", () => {
    const h = hashSecret("s1");
    expect(verifySecret("s1", h)).toBe(true);
    expect(verifySecret("s2", h)).toBe(false);
    expect(verifySecret("s1", "")).toBe(false);
    expect(verifySecret("s1", "zz")).toBe(false);
    expect(verifySecret("s1", h.slice(0, 10))).toBe(false);
  });

  it("the pepper changes the hash; hex and base64 forms are accepted; short or unknown ones are refused", () => {
    const b64 = Buffer.alloc(32, 7).toString("base64");
    const hex = Buffer.alloc(32, 7).toString("hex");
    expect(getPepper(1, { API_KEY_PEPPER: b64 }).equals(Buffer.alloc(32, 7))).toBe(true);
    expect(getPepper(1, { API_KEY_PEPPER: hex }).equals(Buffer.alloc(32, 7))).toBe(true);
    expect(() => getPepper(1, { API_KEY_PEPPER: "c2hvcnQ=" })).toThrow(/32 bytes/);
    expect(() => getPepper(2, { API_KEY_PEPPER: b64 })).toThrow(/version/);
  });

  it("without the variable: a deterministic fallback with one warning in dev and test, an error in production", () => {
    resetPepperWarning();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = getPepper(1, {});
    const b = getPepper(1, { NODE_ENV: "test" });
    expect(a.equals(b)).toBe(true);
    expect(a.length).toBe(32);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(() => getPepper(1, { NODE_ENV: "production" })).toThrow(/API_KEY_PEPPER/);
  });
});

describe("createApiKey", () => {
  it("returns the plaintext once and stores only a verifiable hash", () => {
    const { db, acct } = setup();
    const { key, plaintext } = createApiKey(db, { name: "  Bot  ", userId: acct.id, scopes: ["jobs:read", "customers:read"] }, "admin1", now);
    expect(parseApiKey(plaintext)?.keyId).toBe(key.keyId);
    expect(key).not.toHaveProperty("secretHash");
    expect(JSON.stringify(key)).not.toContain(parseApiKey(plaintext)!.secret);
    const row = db.select().from(apiKey).where(eq(apiKey.id, key.id)).get()!;
    expect(row.name).toBe("Bot");
    expect(row.createdById).toBe("admin1");
    expect(row.pepperVersion).toBe(1);
    expect(verifySecret(parseApiKey(plaintext)!.secret, row.secretHash, row.pepperVersion)).toBe(true);
    expect(row.secretHash).not.toContain(parseApiKey(plaintext)!.secret);
    expect(row.scopes).toEqual(["customers:read", "jobs:read"]); // catalogue order
    expect(row.quotas).toEqual(DEFAULT_QUOTAS);
    expect(row.allowedCidrs).toBeNull();
  });

  it("expiry: default 90 days, up to 365, nothing else", () => {
    const { db, acct } = setup();
    const mk = (days?: number) => createApiKey(db, { name: "k", userId: acct.id, scopes: ["jobs:read"], expiresInDays: days }, "admin1", now).key;
    expect(mk().expiresAt.getTime()).toBe(now.getTime() + 90 * DAY);
    expect(mk(365).expiresAt.getTime()).toBe(now.getTime() + 365 * DAY);
    expect(mk(1).expiresAt.getTime()).toBe(now.getTime() + DAY);
    for (const bad of [0, 366, -1, 1.5, Number.NaN]) expect(() => mk(bad), String(bad)).toThrow(UserError);
  });

  it("validates scopes", () => {
    const { db, acct } = setup();
    const mk = (scopes: string[]) => () => createApiKey(db, { name: "k", userId: acct.id, scopes }, "admin1", now);
    expect(mk([])).toThrow(/almeno uno scope/);
    expect(mk(["jobs:read", "jobs:destroy"])).toThrow(/jobs:destroy/);
    expect(mk(["jobs:read", "jobs:read"])().key.scopes).toEqual(["jobs:read"]);
  });

  it("mail:read with a third-party scope needs the confirmation", () => {
    const { db, acct } = setup();
    const scopes = ["mail:read", "jobs:notify"];
    expect(() => createApiKey(db, { name: "k", userId: acct.id, scopes }, "admin1", now)).toThrow(/prompt injection/);
    expect(createApiKey(db, { name: "k", userId: acct.id, scopes, confirmSeparation: true }, "admin1", now).key.scopes).toContain("mail:read");
  });

  it("CIDRs are validated and normalised, quotas can only be at most the default", () => {
    const { db, acct } = setup();
    const ok = createApiKey(db, { name: "k", userId: acct.id, scopes: ["jobs:read"], allowedCidrs: ["10.1.2.3/8", "2001:DB8::/32"], quotas: { drafts: 10 } }, "admin1", now).key;
    expect(ok.allowedCidrs).toEqual(["10.0.0.0/8", "2001:db8:0:0:0:0:0:0/32"]);
    expect(ok.quotas).toEqual({ ...DEFAULT_QUOTAS, drafts: 10 });
    expect(createApiKey(db, { name: "k", userId: acct.id, scopes: ["jobs:read"], allowedCidrs: [] }, "admin1", now).key.allowedCidrs).toBeNull();
    const bad = (over: object) => () => createApiKey(db, { name: "k", userId: acct.id, scopes: ["jobs:read"], ...over }, "admin1", now);
    expect(bad({ allowedCidrs: ["nope"] })).toThrow(/CIDR non valido/);
    expect(bad({ quotas: { drafts: 101 } })).toThrow(/non può superare/);
    expect(bad({ quotas: { drafts: -1 } })).toThrow(/non valido/);
    expect(bad({ quotas: { drafts: 1.5 } })).toThrow(/non valido/);
    expect(bad({ quotas: { bogus: 1 } })).toThrow(/sconosciuto/);
  });

  it("validates name, note, admin and service account", () => {
    const { db, acct } = setup();
    const mk = (over: object, by = "admin1") => () => createApiKey(db, { name: "k", userId: acct.id, scopes: ["jobs:read"], ...over }, by, now);
    expect(mk({ name: "   " })).toThrow(/nome/);
    expect(mk({ name: "x".repeat(81) })).toThrow(/nome/);
    expect(mk({ note: "x".repeat(501) })).toThrow(/nota/);
    expect(mk({}, "u1")).toThrow(/amministratore/);
    expect(mk({}, "nobody")).toThrow(/amministratore/);
    expect(mk({ userId: "u1" })).toThrow(/Account di servizio/); // a person is not a service account
    expect(mk({ userId: "missing" })).toThrow(/Account di servizio/);
    db.update(user).set({ banned: true }).where(eq(user.id, acct.id)).run();
    expect(mk({})).toThrow(/disattivato/);
  });
});

describe("revokeApiKey", () => {
  it("sets who and when, cancels only the pending actions of that key, and is idempotent", () => {
    const { db, acct } = setup();
    const { key } = createApiKey(db, { name: "k", userId: acct.id, scopes: ["jobs:notify"] }, "admin1", now);
    const other = createApiKey(db, { name: "o", userId: acct.id, scopes: ["jobs:notify"] }, "admin1", now).key;
    const act = (id: string, apiKeyId: string, status: "pending" | "done") =>
      db.insert(apiAction).values({ id, apiKeyId, userId: acct.id, kind: "quote.send", status, targetType: "job", targetId: "j", payload: {}, recipients: [], createdAt: now }).run();
    act("a1", key.id, "pending");
    act("a2", key.id, "done");
    act("a3", other.id, "pending");
    const later = new Date(now.getTime() + 1000);
    const r = revokeApiKey(db, key.id, "admin1", later);
    expect(r.revokedAt).toEqual(later);
    expect(r.revokedById).toBe("admin1");
    const status = (id: string) => db.select().from(apiAction).where(eq(apiAction.id, id)).get()!;
    expect(status("a1").status).toBe("cancelled");
    expect(status("a1").decidedAt).toEqual(later);
    expect(status("a2").status).toBe("done");
    expect(status("a3").status).toBe("pending");
    expect(revokeApiKey(db, key.id, "admin1", new Date(later.getTime() + 5000)).revokedAt).toEqual(later);
  });

  it("only an admin, only an existing key", () => {
    const { db, acct } = setup();
    const { key } = createApiKey(db, { name: "k", userId: acct.id, scopes: ["jobs:read"] }, "admin1", now);
    expect(() => revokeApiKey(db, key.id, "u1", now)).toThrow(/amministratore/);
    expect(() => revokeApiKey(db, "missing", "admin1", now)).toThrow(/non trovata/);
    expect(db.select().from(apiKey).where(eq(apiKey.id, key.id)).get()?.revokedAt).toBeNull();
  });
});

describe("updateApiKey", () => {
  function key(over: object = {}) {
    const s = setup();
    const { key } = createApiKey(s.db, { name: "k", userId: s.acct.id, scopes: ["jobs:read", "jobs:write", "tasks:read"], ...over }, "admin1", now);
    return { ...s, key };
  }

  it("renames and edits the note and CIDRs", () => {
    const { db, key: k } = key();
    const r = updateApiKey(db, k.id, { name: "New", note: "n", allowedCidrs: ["1.2.3.4"] }, "admin1");
    expect([r.name, r.note, r.allowedCidrs]).toEqual(["New", "n", ["1.2.3.4/32"]]);
    expect(updateApiKey(db, k.id, { allowedCidrs: null }, "admin1").allowedCidrs).toBeNull();
  });

  it("scopes can shrink, never grow", () => {
    const { db, key: k } = key();
    expect(updateApiKey(db, k.id, { scopes: ["jobs:read"] }, "admin1").scopes).toEqual(["jobs:read"]);
    expect(() => updateApiKey(db, k.id, { scopes: ["jobs:read", "tasks:read"] }, "admin1")).toThrow(/ridurre/);
    expect(() => updateApiKey(db, k.id, { scopes: ["jobs:read", "mail:read"] }, "admin1")).toThrow(/ridurre/);
    expect(() => updateApiKey(db, k.id, { scopes: [] }, "admin1")).toThrow(/almeno uno/);
    expect(db.select().from(apiKey).where(eq(apiKey.id, k.id)).get()?.scopes).toEqual(["jobs:read"]);
  });

  it("quotas can shrink, never grow; the new ceiling is the reduced value", () => {
    const { db, key: k } = key();
    expect(updateApiKey(db, k.id, { quotas: { drafts: 50 } }, "admin1").quotas.drafts).toBe(50);
    expect(() => updateApiKey(db, k.id, { quotas: { drafts: 51 } }, "admin1")).toThrow(/ridurre/);
    expect(() => updateApiKey(db, k.id, { quotas: { drafts: 100 } }, "admin1")).toThrow(/ridurre/);
    expect(updateApiKey(db, k.id, { quotas: { drafts: 50, costly: 0 } }, "admin1").quotas).toEqual({ ...DEFAULT_QUOTAS, drafts: 50, costly: 0 });
  });

  it("a bucket missing from the stored quotas falls back to the default ceiling", () => {
    const { db, key: k } = key();
    const { costly: _missing, ...stored } = DEFAULT_QUOTAS;
    db.update(apiKey).set({ quotas: stored as typeof DEFAULT_QUOTAS }).where(eq(apiKey.id, k.id)).run();
    expect(() => updateApiKey(db, k.id, { quotas: { costly: DEFAULT_QUOTAS.costly + 1 } }, "admin1")).toThrow(/ridurre/);
    expect(updateApiKey(db, k.id, { quotas: { costly: 10 } }, "admin1").quotas).toEqual({ ...DEFAULT_QUOTAS, costly: 10 });
  });

  it("a revoked key cannot be edited; only admins; unknown key", () => {
    const { db, key: k } = key();
    expect(() => updateApiKey(db, k.id, { name: "x" }, "u1")).toThrow(/amministratore/);
    expect(() => updateApiKey(db, "missing", { name: "x" }, "admin1")).toThrow(/non trovata/);
    revokeApiKey(db, k.id, "admin1", now);
    expect(() => updateApiKey(db, k.id, { name: "x" }, "admin1")).toThrow(/revocata/);
  });

  it("an empty patch changes nothing", () => {
    const { db, key: k } = key();
    expect(updateApiKey(db, k.id, {}, "admin1")).toEqual(k);
  });
});
