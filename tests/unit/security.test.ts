import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { createTestDb } from "../helpers/db";
import { isWorkspace } from "@/domain/catalog";
import { decryptSecret, encryptSecret } from "@/domain/crypto";
import { createAuth } from "@/lib/auth-core";
import { clientIp, TRUSTED_IP_HEADER } from "@/lib/client-ip";
import { PUBLIC_POST_MAX, publicPostTooLarge } from "@/lib/public-paths";
import { config as proxyConfig, proxy } from "@/proxy";
import { smtpTransportOptions } from "@/server/mailer";

const KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY = KEY;

// ---------------------------------------------------------------------------------------------
// I2: client IP
// ---------------------------------------------------------------------------------------------

describe("clientIp (trusts only what our proxies set)", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  const spoofed = { "x-real-ip": "6.6.6.6", "x-forwarded-for": "6.6.6.6, 203.0.113.7, 10.0.0.5" };

  it("TRUSTED_PROXY_HOPS unset: x-real-ip only (nginx overwrites it); x-forwarded-for is never read", () => {
    expect(clientIp(h({ "x-real-ip": "198.51.100.2", "x-forwarded-for": "6.6.6.6, 198.51.100.2" }), {})).toBe("198.51.100.2");
    expect(clientIp(h({ "x-real-ip": " 198.51.100.2 " }), {})).toBe("198.51.100.2");
    expect(clientIp(h({ "x-forwarded-for": "6.6.6.6, 203.0.113.7" }), {})).toBeNull();
    expect(clientIp(h({ "x-real-ip": "198.51.100.2" }), { TRUSTED_PROXY_HOPS: "" })).toBe("198.51.100.2");
  });

  it("TRUSTED_PROXY_HOPS=N: the x-forwarded-for hop appended by the Nth proxy from the right; x-real-ip is ignored", () => {
    expect(clientIp(h(spoofed), { TRUSTED_PROXY_HOPS: "1" })).toBe("10.0.0.5");
    expect(clientIp(h(spoofed), { TRUSTED_PROXY_HOPS: "2" })).toBe("203.0.113.7");
    expect(clientIp(h({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 6.6.6.6,203.0.113.7" }), { TRUSTED_PROXY_HOPS: "1" })).toBe("203.0.113.7");
    // a client-sent X-Real-IP cannot win in this mode
    expect(clientIp(h({ "x-real-ip": "6.6.6.6" }), { TRUSTED_PROXY_HOPS: "1" })).toBeNull();
    // shorter chain than the configured hops: nothing trustworthy
    expect(clientIp(h({ "x-forwarded-for": "203.0.113.7" }), { TRUSTED_PROXY_HOPS: "2" })).toBeNull();
  });

  it("TRUSTED_PROXY_HOPS=0 means no proxy: no header is trusted", () => {
    expect(clientIp(h(spoofed), { TRUSTED_PROXY_HOPS: "0" })).toBeNull();
  });

  it("an invalid TRUSTED_PROXY_HOPS trusts nothing (and fails the production check)", () => {
    for (const v of ["-3", "abc", "1.5", "1e2"]) expect(clientIp(h(spoofed), { TRUSTED_PROXY_HOPS: v }), v).toBeNull();
  });

  it("empty entries are dropped; nothing usable → null; long values truncated", () => {
    expect(clientIp(h({ "x-forwarded-for": "6.6.6.6, 203.0.113.7, " }), { TRUSTED_PROXY_HOPS: "1" })).toBe("203.0.113.7");
    expect(clientIp(h({ "x-forwarded-for": " , " }), { TRUSTED_PROXY_HOPS: "1" })).toBeNull();
    expect(clientIp(h({ "x-real-ip": "  " }), {})).toBeNull();
    expect(clientIp(h({}), {})).toBeNull();
    expect(clientIp(h({ "x-real-ip": "a".repeat(200) }), {})!.length).toBe(64);
  });

  it("Better Auth reads the header the proxy computes with the same rule; a client-sent copy is dropped", () => {
    const auth = createAuth(createTestDb());
    expect(auth.options.advanced?.ipAddress?.ipAddressHeaders).toEqual([TRUSTED_IP_HEADER]);
    const forwarded = (res: Response) => ({
      names: (res.headers.get("x-middleware-override-headers") ?? "").split(","),
      ip: res.headers.get(`x-middleware-request-${TRUSTED_IP_HEADER}`),
    });
    const req = (headers: Record<string, string>) => new NextRequest("http://localhost/api/auth/sign-in/email", { method: "POST", headers });
    const prev = process.env.TRUSTED_PROXY_HOPS;
    try {
      delete process.env.TRUSTED_PROXY_HOPS;
      expect(forwarded(proxy(req({ "x-real-ip": "198.51.100.2", [TRUSTED_IP_HEADER]: "6.6.6.6" }))).ip).toBe("198.51.100.2");
      process.env.TRUSTED_PROXY_HOPS = "1";
      expect(forwarded(proxy(req({ "x-real-ip": "6.6.6.6", "x-forwarded-for": "6.6.6.6, 203.0.113.7" }))).ip).toBe("203.0.113.7");
      process.env.TRUSTED_PROXY_HOPS = "0";
      const none = forwarded(proxy(req({ "x-real-ip": "6.6.6.6", [TRUSTED_IP_HEADER]: "6.6.6.6" })));
      expect(none.ip).toBeNull();
      expect(none.names).not.toContain(TRUSTED_IP_HEADER);
    } finally {
      if (prev === undefined) delete process.env.TRUSTED_PROXY_HOPS;
      else process.env.TRUSTED_PROXY_HOPS = prev;
    }
  });
});

// ---------------------------------------------------------------------------------------------
// M6: workspace guard
// ---------------------------------------------------------------------------------------------

describe("isWorkspace", () => {
  it("accepts only own keys", () => {
    expect(isWorkspace("web")).toBe(true);
    expect(isWorkspace("mkt")).toBe(true);
    for (const k of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf", "WEB", "rd", "re", "", "x"]) {
      expect(isWorkspace(k), k).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// M8: public POST cap, whatever the path looks like
// ---------------------------------------------------------------------------------------------

describe("proxy: public POST body cap", () => {
  const req = (url: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    new NextRequest(new URL(url, "http://localhost:3000"), init);

  it("the matcher no longer skips paths with a file extension", () => {
    const matchers = proxyConfig.matcher.map((m) => new RegExp(`^${m}$`));
    const matched = (p: string) => matchers.some((r) => r.test(p));
    for (const p of ["/firma/x.png", "/s/abc.json", "/firma/abc", "/progetti/a.b", "/login", "/api/files/1234"]) {
      expect(matched(p), p).toBe(true);
    }
    for (const p of ["/_next/static/chunks/a.js", "/_next/image"]) expect(matched(p), p).toBe(false);
  });

  it("caps POSTs to /firma/, /s/ and /login regardless of extension", () => {
    for (const p of ["/firma/tok", "/firma/x.png", "/s/tok", "/s/x.css", "/login", "/login/x.ico"]) {
      expect(publicPostTooLarge("POST", p, String(PUBLIC_POST_MAX + 1)), p).toBe(true);
      expect(publicPostTooLarge("POST", p, null), `${p} without length`).toBe(true);
      expect(publicPostTooLarge("POST", p, "12abc"), `${p} bad length`).toBe(true);
      expect(publicPostTooLarge("POST", p, String(PUBLIC_POST_MAX)), p).toBe(false);
      expect(publicPostTooLarge("GET", p, null), p).toBe(false);
    }
    expect(publicPostTooLarge("POST", "/progetti/x", null)).toBe(false);
  });

  it("413 for an oversized action POST to /firma/x.png (the old bypass)", () => {
    const r = proxy(req("/firma/x.png", { method: "POST", headers: { "content-length": String(9 * 1024 * 1024), "next-action": "abc" } }));
    expect(r.status).toBe(413);
    const s = proxy(req("/s/x.png", { method: "POST", headers: { "content-length": String(2 * 1024 * 1024) } }));
    expect(s.status).toBe(413);
  });

  it("static files still pass without a session; a dotted protected path POST without session is redirected", () => {
    expect(proxy(req("/file.svg")).headers.get("location")).toBeNull();
    expect(proxy(req("/icons/icon-192.png")).headers.get("location")).toBeNull();
    const post = proxy(req("/progetti/x.png", { method: "POST", headers: { "content-length": "10", "next-action": "abc" } }));
    expect(post.headers.get("location")).toMatch(/\/login/);
  });

  it("a GET to a static-looking path still drops a forged client-IP header (fix N-1)", () => {
    const names = (res: Response) => (res.headers.get("x-middleware-override-headers") ?? "").split(",");
    const prev = process.env.TRUSTED_PROXY_HOPS;
    try {
      process.env.TRUSTED_PROXY_HOPS = "0";
      for (const method of ["GET", "HEAD"]) {
        const res = proxy(req("/api/auth/x.png", { method, headers: { [TRUSTED_IP_HEADER]: "6.6.6.6" } }));
        expect(res.headers.get("location")).toBeNull();
        // headers explicitly overridden (a plain next() would pass the client's copy through)
        expect(res.headers.get("x-middleware-override-headers"), method).not.toBeNull();
        expect(names(res), method).not.toContain(TRUSTED_IP_HEADER);
        expect(res.headers.get(`x-middleware-request-${TRUSTED_IP_HEADER}`)).toBeNull();
      }
      delete process.env.TRUSTED_PROXY_HOPS;
      const res = proxy(req("/api/auth/x.png", { headers: { "x-real-ip": "198.51.100.2", [TRUSTED_IP_HEADER]: "6.6.6.6" } }));
      expect(res.headers.get(`x-middleware-request-${TRUSTED_IP_HEADER}`)).toBe("198.51.100.2");
    } finally {
      if (prev === undefined) delete process.env.TRUSTED_PROXY_HOPS;
      else process.env.TRUSTED_PROXY_HOPS = prev;
    }
  });
});

// ---------------------------------------------------------------------------------------------
// M9: SMTP on 587 requires STARTTLS
// ---------------------------------------------------------------------------------------------

describe("smtpTransportOptions", () => {
  const base = { host: "smtp.example.com", from: "x@example.com" };
  it("587 → STARTTLS required; 465 → implicit TLS", () => {
    expect(smtpTransportOptions({ ...base, port: 587 })).toMatchObject({ secure: false, requireTLS: true });
    expect(smtpTransportOptions({ ...base, port: 25 })).toMatchObject({ secure: false, requireTLS: true });
    expect(smtpTransportOptions({ ...base, port: 465 })).toMatchObject({ secure: true, requireTLS: false });
  });
});

// ---------------------------------------------------------------------------------------------
// M10: secrets bound to their record (AES-GCM AAD)
// ---------------------------------------------------------------------------------------------

describe("secret ciphertext bound to the job", () => {
  it("v2 with AAD: decrypts only with the same job id", () => {
    const t = encryptSecret("hunter2", KEY, "job-1");
    expect(t.startsWith("v2.")).toBe(true);
    expect(decryptSecret(t, KEY, "job-1")).toBe("hunter2");
    expect(() => decryptSecret(t, KEY, "job-2")).toThrow();
    expect(() => decryptSecret(t, KEY)).toThrow();
  });

  it("v1 values (no AAD) still decrypt, with or without a job id", () => {
    const v1 = encryptSecret("legacy", KEY);
    expect(v1.startsWith("v1.")).toBe(true);
    expect(decryptSecret(v1, KEY)).toBe("legacy");
    expect(decryptSecret(v1, KEY, "any-job")).toBe("legacy");
  });
});
