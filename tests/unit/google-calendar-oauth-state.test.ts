import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createOAuthState, oauthStateSecret, readOAuthState } from "@/server/google-calendar/oauth-state";

const SECRET = "s".repeat(40);
const NOW = new Date("2026-12-08T10:00:00Z");

describe("google calendar OAuth state", () => {
  it("round-trips and the challenge is S256 of the verifier", () => {
    const a = createOAuthState("u1", SECRET, NOW);
    const r = readOAuthState(a.cookieValue, "u1", a.state, SECRET, NOW);
    expect(r).not.toBeNull();
    expect(createHash("sha256").update(r!.codeVerifier).digest("base64url")).toBe(a.codeChallenge);
    expect(a.state).toMatch(/^[A-Za-z0-9_-]{40,}$/);
  });

  it("is different every time", () => {
    const a = createOAuthState("u1", SECRET, NOW);
    const b = createOAuthState("u1", SECRET, NOW);
    expect(a.state).not.toBe(b.state);
    expect(a.cookieValue).not.toBe(b.cookieValue);
  });

  it("refuses another user, another state, another secret", () => {
    const a = createOAuthState("u1", SECRET, NOW);
    expect(readOAuthState(a.cookieValue, "u2", a.state, SECRET, NOW)).toBeNull();
    expect(readOAuthState(a.cookieValue, "u1", a.state + "x", SECRET, NOW)).toBeNull();
    expect(readOAuthState(a.cookieValue, "u1", a.state, "t".repeat(40), NOW)).toBeNull();
    expect(readOAuthState(a.cookieValue, "u1", null, SECRET, NOW)).toBeNull();
  });

  it("expires after 10 minutes", () => {
    const a = createOAuthState("u1", SECRET, NOW);
    expect(readOAuthState(a.cookieValue, "u1", a.state, SECRET, new Date(NOW.getTime() + 9 * 60_000))).not.toBeNull();
    expect(readOAuthState(a.cookieValue, "u1", a.state, SECRET, new Date(NOW.getTime() + 10 * 60_000))).toBeNull();
  });

  it("refuses a tampered or malformed cookie", () => {
    const a = createOAuthState("u1", SECRET, NOW);
    const [p, m] = a.cookieValue.split(".");
    const forged = Buffer.from(JSON.stringify({ u: "u2", s: a.state, v: "v", exp: NOW.getTime() + 1e6 })).toString("base64url");
    expect(readOAuthState(`${forged}.${m}`, "u2", a.state, SECRET, NOW)).toBeNull();
    expect(readOAuthState(`${p}.`, "u1", a.state, SECRET, NOW)).toBeNull();
    expect(readOAuthState("garbage", "u1", a.state, SECRET, NOW)).toBeNull();
    expect(readOAuthState("", "u1", a.state, SECRET, NOW)).toBeNull();
    expect(readOAuthState(undefined, "u1", a.state, SECRET, NOW)).toBeNull();
    const notJson = Buffer.from("not json").toString("base64url");
    expect(readOAuthState(`${notJson}.x`, "u1", a.state, SECRET, NOW)).toBeNull();
  });

  it("secret: production requires BETTER_AUTH_SECRET, dev has a fallback", () => {
    expect(oauthStateSecret({ BETTER_AUTH_SECRET: " abc " })).toBe("abc");
    expect(oauthStateSecret({})).toBeTruthy();
    expect(() => oauthStateSecret({ NODE_ENV: "production" })).toThrow(/BETTER_AUTH_SECRET/);
  });
});
