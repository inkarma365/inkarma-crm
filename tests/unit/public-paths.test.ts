import { describe, expect, it } from "vitest";
import { answersUnauthorizedJson, isPublicPath, PUBLIC_SIGN_POST_MAX, publicPostTooLarge, TICKET_POST_MAX } from "@/lib/public-paths";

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
  ])("%s is public", (p) => expect(isPublicPath(p)).toBe(true));

  it.each(["/", "/loginx", "/login-x", "/api/authx", "/api/healthzz", "/healthx", "/api/health", "/impostazioni/stato-server", "/clienti", "/pratiche/1", "/s", "/t", "/api/t", "/api/tx/abc", "/trasferimenti", "/impostazioni", "/file", "/file/condivisioni", "/api/drive/list", "/brand", "/brandx/logo/a", "/api/settings/logo", "/preventivo", "/preventivox", "/api/preventivo", "/api/jobs/1/quote/pdf"])(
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
