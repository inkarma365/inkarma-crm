import { describe, expect, it } from "vitest";
import {
  answersUnauthorizedJson,
  API_JSON_MAX,
  API_UPLOAD_MAX,
  apiBodyProblem,
  isApiPath,
  isPublicPath,
  PUBLIC_SIGN_POST_MAX,
  publicPostTooLarge,
  TICKET_POST_MAX,
} from "@/lib/public-paths";

describe("isPublicPath", () => {
  it.each([
    "/login",
    "/api/auth/sign-in/email",
    "/api/auth",
    "/api/healthz",
    "/health",
    "/api/health/status",
    "/s/abc",
    "/preventivo-abcdefghijklmnopqrstuvwxyz",
    "/preventivo-abcdefghijklmnopqrstuvwxyz/pdf",
    "/preventivo/abcdefghijklmnopqrstuvwxyz",
    "/api/preventivo/abcdefghijklmnopqrstuvwxyz/open",
    "/firma/abc",
    "/t/abc",
    "/api/t/abc/file",
    "/api/t/abc/zip",
    "/api/calendar/tok.ics",
    "/serwist/sw.js",
    "/manifest.webmanifest",
    "/~offline",
    "/icons/a.png",
    "/brand/logo/0123456789abcdef",
    "/favicon.ico",
    "/tickets",
    "/tickets/recupera",
    "/tickets/AbCdEf0123456789AbCdEf0123456789AbCdEf01234",
    "/api/v1/me",
    "/api/v1/customers/abc",
    "/api/mcp",
  ])("%s is public", (p) => expect(isPublicPath(p)).toBe(true));

  it.each(["/", "/loginx", "/login-x", "/api/authx", "/api/healthzz", "/healthx", "/api/health", "/impostazioni/stato-server", "/clienti", "/pratiche/1", "/s", "/t", "/api/t", "/api/tx/abc", "/trasferimenti", "/impostazioni", "/file", "/file/condivisioni", "/api/drive/list", "/brand", "/brandx/logo/a", "/api/settings/logo", "/preventivo", "/preventivox", "/api/preventivo", "/api/jobs/1/quote/pdf", "/api/v1x/me", "/api/mcpx", "/api/v2/me"])(
    "%s is protected",
    (p) => expect(isPublicPath(p)).toBe(false),
  );
});

describe("publicPostTooLarge (proxy guard for the public sign action)", () => {
  it("refuses POSTs to /firma/* without a size or above the limit", () => {
    expect(publicPostTooLarge("POST", "/firma/abc", null)).toBe(true);
    expect(publicPostTooLarge("POST", "/firma/abc", "abc")).toBe(true);
    expect(publicPostTooLarge("POST", "/firma/abc", String(PUBLIC_SIGN_POST_MAX + 1))).toBe(true);
    expect(publicPostTooLarge("POST", "/firma/abc", String(420 * 1024))).toBe(false);
  });
  it("leaves every other request alone", () => {
    expect(publicPostTooLarge("GET", "/firma/abc", null)).toBe(false);
    expect(publicPostTooLarge("POST", "/pratiche/1", String(8 * 1024 * 1024))).toBe(false);
    // /s/ (quote answer) is capped too since Task 12b M8: see tests/unit/security.test.ts
    expect(publicPostTooLarge("POST", "/s/abc", null)).toBe(true);
  });
  it("caps the password form of a share link (POST to /t/<token>) like the other public forms", () => {
    expect(publicPostTooLarge("POST", "/t/abc", null)).toBe(true);
    expect(publicPostTooLarge("POST", "/t/abc", String(PUBLIC_SIGN_POST_MAX + 1))).toBe(true);
    expect(publicPostTooLarge("POST", "/t/abc", "300")).toBe(false);
    expect(publicPostTooLarge("GET", "/t/abc", null)).toBe(false);
  });
});

describe("quote link POSTs", () => {
  it.each(["/preventivo-abc", "/preventivo/abc", "/api/preventivo/abc/open"])("%s is capped", (p) => {
    expect(publicPostTooLarge("POST", p, null)).toBe(true);
    expect(publicPostTooLarge("POST", p, String(PUBLIC_SIGN_POST_MAX + 1))).toBe(true);
    expect(publicPostTooLarge("POST", p, "300")).toBe(false);
    expect(publicPostTooLarge("GET", p, null)).toBe(false);
  });
});

describe("publicPostTooLarge for /tickets (9 MB of attachments)", () => {
  it("allows up to TICKET_POST_MAX, refuses more and unsized bodies", () => {
    expect(TICKET_POST_MAX).toBe(9 * 1024 * 1024);
    for (const p of ["/tickets", "/tickets/recupera", "/tickets/abc"]) {
      expect(publicPostTooLarge("POST", p, String(TICKET_POST_MAX))).toBe(false);
      expect(publicPostTooLarge("POST", p, "8000000")).toBe(false);
      expect(publicPostTooLarge("POST", p, String(TICKET_POST_MAX + 1))).toBe(true);
      expect(publicPostTooLarge("POST", p, null)).toBe(true);
      expect(publicPostTooLarge("POST", p, "-5")).toBe(true);
      expect(publicPostTooLarge("GET", p, null)).toBe(false);
    }
  });
  it("keeps the 512 KB cap on the other public pages", () => {
    expect(publicPostTooLarge("POST", "/s/abc", String(PUBLIC_SIGN_POST_MAX + 1))).toBe(true);
    expect(publicPostTooLarge("POST", "/ticketsx", String(8 * 1024 * 1024))).toBe(false);
  });
});

describe("answersUnauthorizedJson (API calls without a session cookie)", () => {
  it("API mutations get 401 JSON instead of a login redirect", () => {
    expect(answersUnauthorizedJson("POST", "/api/push/subscribe")).toBe(true);
    expect(answersUnauthorizedJson("DELETE", "/api/push/subscribe")).toBe(true);
  });
  it("GETs and pages keep the redirect to /login", () => {
    expect(answersUnauthorizedJson("GET", "/api/files/abc")).toBe(false);
    expect(answersUnauthorizedJson("HEAD", "/api/files/abc")).toBe(false);
    expect(answersUnauthorizedJson("POST", "/pratiche/1")).toBe(false);
    expect(answersUnauthorizedJson("POST", "/apix")).toBe(false);
  });
});

describe("external API transport checks (apiBodyProblem)", () => {
  const h = (o: Record<string, string>) => ({ get: (n: string) => o[n.toLowerCase()] ?? null });

  it("recognises the API paths only", () => {
    for (const p of ["/api/v1", "/api/v1/me", "/api/mcp", "/api/mcp/x"]) expect(isApiPath(p)).toBe(true);
    for (const p of ["/api/v1x", "/api/mcpx", "/api/v2/me", "/clienti"]) expect(isApiPath(p)).toBe(false);
  });

  it("POST, PUT and PATCH need Content-Length: 411 without it, 411 when malformed or chunked", () => {
    for (const m of ["POST", "PUT", "PATCH"]) {
      expect(apiBodyProblem(m, "/api/v1/customers", h({}))?.status).toBe(411);
      expect(apiBodyProblem(m, "/api/v1/customers", h({ "content-length": "abc" }))?.status).toBe(411);
      expect(apiBodyProblem(m, "/api/v1/customers", h({ "content-length": "5", "transfer-encoding": "chunked" }))?.status).toBe(411);
      expect(apiBodyProblem(m, "/api/v1/customers", h({ "content-length": "0" }))).toBeNull();
    }
    expect(apiBodyProblem("POST", "/api/mcp", h({}))?.code).toBe("length_required");
  });

  it("DELETE without a body is fine, a chunked DELETE is not", () => {
    expect(apiBodyProblem("DELETE", "/api/v1/mail/drafts/1", h({}))).toBeNull();
    expect(apiBodyProblem("DELETE", "/api/v1/mail/drafts/1", h({ "transfer-encoding": "chunked" }))?.status).toBe(411);
  });

  it("413 above 1 MB, except the two upload routes (9 MB)", () => {
    expect(apiBodyProblem("POST", "/api/v1/customers", h({ "content-length": String(API_JSON_MAX) }))).toBeNull();
    expect(apiBodyProblem("POST", "/api/v1/customers", h({ "content-length": String(API_JSON_MAX + 1) }))).toMatchObject({ status: 413, code: "payload_too_large" });
    for (const p of ["/api/v1/files/upload", "/api/v1/jobs/abc/attachments"]) {
      expect(apiBodyProblem("POST", p, h({ "content-length": String(API_UPLOAD_MAX) }))).toBeNull();
      expect(apiBodyProblem("POST", p, h({ "content-length": String(API_UPLOAD_MAX + 1) }))?.status).toBe(413);
    }
    expect(apiBodyProblem("POST", "/api/v1/jobs/abc/notes", h({ "content-length": String(2 * 1024 * 1024) }))?.status).toBe(413);
    expect(apiBodyProblem("POST", "/api/v1/mail/drafts/attachments", h({ "content-length": String(2 * 1024 * 1024) }))?.status).toBe(413);
  });

  it("GET and every other path are untouched", () => {
    expect(apiBodyProblem("GET", "/api/v1/me", h({}))).toBeNull();
    expect(apiBodyProblem("POST", "/api/auth/sign-in", h({}))).toBeNull();
  });
});
