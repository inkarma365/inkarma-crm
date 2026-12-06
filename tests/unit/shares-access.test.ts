import { beforeEach, describe, expect, it } from "vitest";
import {
  clearPasswordFailures,
  hashSharePassword,
  hashShareToken,
  isCleanPath,
  isInsideTransferRoot,
  isPathShared,
  newShareToken,
  passwordAttemptsLeft,
  readCookie,
  recordPasswordFailure,
  resetPasswordAttempts,
  signUnlockCookie,
  UNLOCK_TTL_MS,
  unlockCookieName,
  verifySharePassword,
  verifyUnlockCookie,
  formatShareBytes,
} from "@/server/files/shares-access";

describe("isPathShared (the core of public download safety)", () => {
  const shared = ["Clienti/Rossi", "Documenti/preventivo.pdf"];

  it("accepts a shared path and anything inside a shared folder", () => {
    expect(isPathShared(shared, "Clienti/Rossi")).toBe(true);
    expect(isPathShared(shared, "Clienti/Rossi/logo.png")).toBe(true);
    expect(isPathShared(shared, "Clienti/Rossi/a/b/c.txt")).toBe(true);
    expect(isPathShared(shared, "Documenti/preventivo.pdf")).toBe(true);
  });

  it("refuses siblings, parents and look-alike prefixes", () => {
    expect(isPathShared(shared, "Clienti")).toBe(false);
    expect(isPathShared(shared, "Clienti/Rossi2")).toBe(false);
    expect(isPathShared(shared, "Clienti/RossiX/file.txt")).toBe(false);
    expect(isPathShared(shared, "Clienti/Bianchi/file.txt")).toBe(false);
    expect(isPathShared(shared, "Documenti/preventivo.pdf.bak")).toBe(false);
    expect(isPathShared(shared, "Documenti")).toBe(false);
    expect(isPathShared(shared, "")).toBe(false);
  });

  it.each([
    "Clienti/Rossi/../Bianchi/x.txt",
    "Clienti/Rossi/../../etc/passwd",
    "../Clienti/Rossi/x",
    "Clienti/Rossi/./x",
    "Clienti/Rossi//x",
    "/Clienti/Rossi/x",
    "Clienti/Rossi/x/",
    "Clienti\\Rossi\\x",
    "Clienti/Rossi/x\u0000.txt",
    "Clienti/Rossi/..",
  ])("never accepts %j, even under a shared prefix", (p) => {
    expect(isPathShared(shared, p)).toBe(false);
  });

  it("ignores shared entries that are not clean paths or are the root", () => {
    expect(isPathShared(["", "a/../b"], "b")).toBe(false);
    expect(isPathShared(["a/../b"], "a/../b")).toBe(false);
    expect(isPathShared([""], "x")).toBe(false);
  });
});

describe("path helpers", () => {
  it("isCleanPath", () => {
    expect(isCleanPath("")).toBe(true);
    expect(isCleanPath("a/b c/d.txt")).toBe(true);
    expect(isCleanPath("a/../b")).toBe(false);
    expect(isCleanPath("a//b")).toBe(false);
  });
  it("isInsideTransferRoot is strict", () => {
    expect(isInsideTransferRoot("Trasferimenti/2026-12-02-x-abc123")).toBe(true);
    expect(isInsideTransferRoot("Trasferimenti/x/file.zip")).toBe(true);
    expect(isInsideTransferRoot("Trasferimenti")).toBe(false);
    expect(isInsideTransferRoot("Trasferimenti2/x")).toBe(false);
    expect(isInsideTransferRoot("Clienti/Trasferimenti/x")).toBe(false);
    expect(isInsideTransferRoot("Trasferimenti/../Clienti")).toBe(false);
  });
});

describe("tokens", () => {
  it("are 43 characters of base64url and hash deterministically", () => {
    const t = newShareToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newShareToken()).not.toBe(t);
    expect(hashShareToken(t)).toBe(hashShareToken(t));
    expect(hashShareToken(t)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashShareToken(t)).not.toBe(t);
  });
});

describe("password (scrypt)", () => {
  it("hashes with explicit parameters and a random salt", async () => {
    const a = await hashSharePassword("segreta-123");
    const b = await hashSharePassword("segreta-123");
    expect(a).not.toBe(b);
    const [alg, N, r, p, salt, key] = a.split("$");
    expect([alg, N, r, p]).toEqual(["scrypt", "16384", "8", "1"]);
    expect(Buffer.from(salt, "base64url")).toHaveLength(16);
    expect(Buffer.from(key, "base64url")).toHaveLength(32);
    expect(a).not.toContain("segreta");
  });

  it("verifies the right password only", async () => {
    const h = await hashSharePassword("segreta-123");
    expect(await verifySharePassword("segreta-123", h)).toBe(true);
    expect(await verifySharePassword("segreta-124", h)).toBe(false);
    expect(await verifySharePassword("", h)).toBe(false);
    expect(await verifySharePassword("Segreta-123", h)).toBe(false);
  });

  it("refuses malformed or oversized stored hashes without throwing", async () => {
    expect(await verifySharePassword("x", "")).toBe(false);
    expect(await verifySharePassword("x", "scrypt$1$2$3")).toBe(false);
    expect(await verifySharePassword("x", "bcrypt$16384$8$1$AAAA$AAAA")).toBe(false);
    expect(await verifySharePassword("x", "scrypt$1073741824$8$1$AAAA$AAAA")).toBe(false);
    expect(await verifySharePassword("x", "scrypt$16385$8$1$AAAA$AAAA")).toBe(false);
    expect(await verifySharePassword("x", "scrypt$16384$8$1$$")).toBe(false);
  });
});

describe("unlock cookie", () => {
  const now = new Date("2026-12-02T09:00:00Z");
  const env = { SECRETS_KEY: Buffer.alloc(32, 3).toString("base64") };
  const id = "11111111-1111-4111-8111-111111111111";

  it("is shareId.expiry.signature and valid for 12 hours", () => {
    const c = signUnlockCookie(id, now, env);
    const [sid, exp, sig] = c.split(".");
    expect(sid).toBe(id);
    expect(Number(exp)).toBe(Math.floor((now.getTime() + UNLOCK_TTL_MS) / 1000));
    expect(sig).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verifyUnlockCookie(c, id, now, env)).toBe(true);
    expect(verifyUnlockCookie(c, id, new Date(now.getTime() + UNLOCK_TTL_MS - 5000), env)).toBe(true);
  });

  it("expires after 12 hours", () => {
    const c = signUnlockCookie(id, now, env);
    expect(verifyUnlockCookie(c, id, new Date(now.getTime() + UNLOCK_TTL_MS + 1000), env)).toBe(false);
  });

  it("rejects a tampered signature, expiry or id", () => {
    const c = signUnlockCookie(id, now, env);
    const [sid, exp, sig] = c.split(".");
    const flipped = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
    expect(verifyUnlockCookie(`${sid}.${exp}.${flipped}`, id, now, env)).toBe(false);
    // a longer expiry with the old signature
    expect(verifyUnlockCookie(`${sid}.${Number(exp) + 3600}.${sig}`, id, now, env)).toBe(false);
    expect(verifyUnlockCookie(`${sid}.${exp}.`, id, now, env)).toBe(false);
    expect(verifyUnlockCookie(`${sid}.${exp}`, id, now, env)).toBe(false);
    expect(verifyUnlockCookie(`${sid}.${exp}.${sig}.x`, id, now, env)).toBe(false);
    expect(verifyUnlockCookie("", id, now, env)).toBe(false);
    expect(verifyUnlockCookie(null, id, now, env)).toBe(false);
    expect(verifyUnlockCookie(undefined, id, now, env)).toBe(false);
  });

  it("does not open another share, even with a correct signature for the first", () => {
    const other = "22222222-2222-4222-8222-222222222222";
    const c = signUnlockCookie(id, now, env);
    expect(verifyUnlockCookie(c, other, now, env)).toBe(false);
    // the signature of share A pasted under the id of share B
    const [, exp, sig] = c.split(".");
    expect(verifyUnlockCookie(`${other}.${exp}.${sig}`, other, now, env)).toBe(false);
  });

  it("depends on the server secret", () => {
    const c = signUnlockCookie(id, now, env);
    expect(verifyUnlockCookie(c, id, now, { SECRETS_KEY: Buffer.alloc(32, 4).toString("base64") })).toBe(false);
  });

  it("falls back to BETTER_AUTH_SECRET, and refuses to sign in production without any secret", () => {
    const viaAuth = { BETTER_AUTH_SECRET: "x".repeat(40) };
    expect(verifyUnlockCookie(signUnlockCookie(id, now, viaAuth), id, now, viaAuth)).toBe(true);
    expect(() => signUnlockCookie(id, now, { NODE_ENV: "production" })).toThrow();
  });

  it("has a cookie name per share", () => {
    expect(unlockCookieName(id)).toBe(`share-${id}`);
  });
});

describe("readCookie", () => {
  it("finds a cookie by exact name", () => {
    expect(readCookie("a=1; share-x=abc.def; b=2", "share-x")).toBe("abc.def");
    expect(readCookie("xshare-x=1", "share-x")).toBeNull();
    expect(readCookie(null, "a")).toBeNull();
    expect(readCookie("a", "a")).toBeNull();
  });
});

describe("wrong-password limit", () => {
  const now = new Date("2026-12-02T09:00:00Z");
  beforeEach(() => resetPasswordAttempts());

  it("blocks after 10 failures per share and IP within an hour", () => {
    for (let i = 0; i < 9; i++) recordPasswordFailure("s1", "1.1.1.1", now);
    expect(passwordAttemptsLeft("s1", "1.1.1.1", now)).toBe(true);
    recordPasswordFailure("s1", "1.1.1.1", now);
    expect(passwordAttemptsLeft("s1", "1.1.1.1", now)).toBe(false);
  });

  it("is per share and per IP", () => {
    for (let i = 0; i < 10; i++) recordPasswordFailure("s1", "1.1.1.1", now);
    expect(passwordAttemptsLeft("s1", "2.2.2.2", now)).toBe(true);
    expect(passwordAttemptsLeft("s2", "1.1.1.1", now)).toBe(true);
  });

  it("forgets failures after an hour and after a success", () => {
    for (let i = 0; i < 10; i++) recordPasswordFailure("s1", "1.1.1.1", now);
    expect(passwordAttemptsLeft("s1", "1.1.1.1", new Date(now.getTime() + 3600_000 + 1))).toBe(true);
    clearPasswordFailures("s1", "1.1.1.1");
    expect(passwordAttemptsLeft("s1", "1.1.1.1", now)).toBe(true);
  });

  it("treats an unknown IP as one shared bucket", () => {
    for (let i = 0; i < 10; i++) recordPasswordFailure("s1", null, now);
    expect(passwordAttemptsLeft("s1", null, now)).toBe(false);
  });
});

describe("formatShareBytes", () => {
  it("formats sizes in it-IT", () => {
    expect(formatShareBytes(0)).toBe("0 B");
    expect(formatShareBytes(1536)).toBe("1,5 KB");
    expect(formatShareBytes(5 * 1024 * 1024)).toBe("5 MB");
    expect(formatShareBytes(null)).toBe("—");
  });
});
