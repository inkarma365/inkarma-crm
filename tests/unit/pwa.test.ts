import { describe, expect, it } from "vitest";
import {
  INSTALL_DISMISS_MS,
  installMode,
  isDismissed,
  isIosDevice,
  isRuntimeCacheName,
  justReloadedForUpdate,
} from "@/lib/pwa";
import { isStaleDeploymentError, shouldCheckForUpdate } from "@/lib/stale-deploy";
import { cacheRuleFor, notificationTarget } from "@/lib/sw-policy";

const ORIGIN = "https://crm.example.com";
const rule = (path: string, origin = ORIGIN) => cacheRuleFor(new URL(path, origin), ORIGIN);

describe("cacheRuleFor (service worker runtime caching)", () => {
  it.each([
    "/_next/static/chunks/app/page-abc123.js",
    "/_next/static/css/app-abc.css",
    "/_next/static/media/inter.0a1b2c.woff2",
  ])("%s → immutable static cache", (p) => expect(rule(p)).toBe("static-immutable"));

  it.each(["/icons/192.png", "/icons/badge-72.png", "/manifest.webmanifest", "/favicon.ico"])(
    "%s → revalidated static cache",
    (p) => expect(rule(p)).toBe("static-revalidate"),
  );

  it.each([
    "/", // authenticated HTML
    "/pratiche/abc",
    "/pratiche/abc?_rsc=1x2y", // RSC payload
    "/w/rd",
    "/clienti",
    "/profilo",
    "/api/files/abc", // customer photos and scans
    "/api/files/abc.png",
    "/api/jobs/abc/receipt",
    "/api/push/subscribe",
    "/api/auth/get-session",
    "/api/calendar/tok.ics",
    "/s/token123", // customer pages
    "/s/token123/logo.png",
    "/firma/token123",
    "/_next/image?url=%2Fapi%2Ffiles%2Fabc&w=640&q=75",
    "/_next/data/build/page.json",
    "/login",
    "/~offline", // served from the precache, never runtime-cached
    "/icons", // not a file under /icons/
    "/iconsx/a.png",
  ])("%s → network only", (p) => expect(rule(p)).toBe("network-only"));

  it("cross-origin requests are never cached", () => {
    expect(cacheRuleFor(new URL("https://cdn.example/_next/static/x.js"), ORIGIN)).toBe("network-only");
    expect(cacheRuleFor(new URL("https://fonts.gstatic.com/s/inter.woff2"), ORIGIN)).toBe("network-only");
  });
});

describe("notificationTarget (notificationclick)", () => {
  it("keeps app paths", () => {
    expect(notificationTarget("/pratiche/abc", ORIGIN)).toBe(`${ORIGIN}/pratiche/abc`);
    expect(notificationTarget("/w/rd?stato=pronto", ORIGIN)).toBe(`${ORIGIN}/w/rd?stato=pronto`);
  });
  it.each([undefined, null, 42, "", "https://evil.example/x", "//evil.example/x", "/\\evil.example", "javascript:alert(1)"])(
    "%s → home",
    (v) => expect(notificationTarget(v, ORIGIN)).toBe(`${ORIGIN}/`),
  );
});

describe("install prompt", () => {
  const now = Date.UTC(2026, 11, 2);

  it("remembers a dismissal for 30 days", () => {
    expect(isDismissed(null, now)).toBe(false);
    expect(isDismissed("garbage", now)).toBe(false);
    expect(isDismissed(String(now - 1000), now)).toBe(true);
    expect(isDismissed(String(now - INSTALL_DISMISS_MS + 1000), now)).toBe(true);
    expect(isDismissed(String(now - INSTALL_DISMISS_MS - 1000), now)).toBe(false);
    expect(INSTALL_DISMISS_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it("detects iPhone, iPad (including iPadOS desktop UA) but not Android or Mac", () => {
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
    const ipadOs = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
    const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
    expect(isIosDevice(iphone, 5)).toBe(true);
    expect(isIosDevice(ipadOs, 5)).toBe(true);
    expect(isIosDevice(ipadOs, 0)).toBe(false); // a real Mac
    expect(isIosDevice(android, 5)).toBe(false);
  });

  it.each([
    [{ standalone: true, ios: false, canPrompt: true, dismissed: false }, "none"],
    [{ standalone: true, ios: true, canPrompt: false, dismissed: false }, "none"],
    [{ standalone: false, ios: false, canPrompt: true, dismissed: true }, "none"],
    [{ standalone: false, ios: true, canPrompt: false, dismissed: true }, "none"],
    [{ standalone: false, ios: false, canPrompt: false, dismissed: false }, "none"],
    [{ standalone: false, ios: false, canPrompt: true, dismissed: false }, "prompt"],
    [{ standalone: false, ios: true, canPrompt: false, dismissed: false }, "ios"],
  ] as const)("%o → %s", (input, expected) => expect(installMode(input)).toBe(expected));
});

describe("update toast reload guard", () => {
  const now = 1_000_000;
  it("treats a controller change right after our own reload as already applied", () => {
    expect(justReloadedForUpdate(null, now)).toBe(false);
    expect(justReloadedForUpdate("nope", now)).toBe(false);
    expect(justReloadedForUpdate(String(now - 2_000), now)).toBe(true);
    expect(justReloadedForUpdate(String(now - 60_000), now)).toBe(false);
  });
});

describe("sign-out cache cleanup", () => {
  it("clears runtime caches and keeps the precache", () => {
    expect(isRuntimeCacheName("inkarma-static-immutable")).toBe(true);
    expect(isRuntimeCacheName("inkarma-static-assets")).toBe(true);
    expect(isRuntimeCacheName("pages")).toBe(true);
    expect(isRuntimeCacheName("serwist-precache-v2-https://crm.example.com/")).toBe(false);
  });
});

describe("isStaleDeploymentError (page from an older deploy)", () => {
  const named = (name: string, message: string) => Object.assign(new Error(message), { name });
  it.each([
    ["Next's UnrecognizedActionError", named("UnrecognizedActionError", 'Server Action "7f3a" was not found on the server.')],
    ["the same message without the class name", new Error('Server Action "abc123" was not found on the server. \nRead more: https://nextjs.org/docs/messages/failed-to-find-server-action')],
    ["the docs link only", new Error("see https://nextjs.org/docs/messages/failed-to-find-server-action")],
    ["a webpack/turbopack chunk that no longer exists", named("ChunkLoadError", "Loading chunk 123 failed.")],
    ["a failed chunk load message", new Error("Failed to load chunk /_next/static/chunks/abc.js")],
    ["a dynamic import of a deleted module", new TypeError("Failed to fetch dynamically imported module: https://x/_next/static/chunks/a.js")],
    ["Safari's module script error", new TypeError("Importing a module script failed.")],
  ])("%s → true", (_name, err) => expect(isStaleDeploymentError(err)).toBe(true));

  it.each([
    ["a generic error", new Error("Operazione non riuscita")],
    ["a network error", new TypeError("Failed to fetch")],
    ["Serwist without a registration (blocked SW)", new TypeError("Cannot read properties of undefined (reading 'waiting')")],
    ["null", null],
    ["a string", "Server Action"],
    ["an object without message", { name: "X" }],
  ])("%s → false", (_name, err) => expect(isStaleDeploymentError(err)).toBe(false));
});

describe("shouldCheckForUpdate (SW update checks on visibility)", () => {
  it("checks at most once a minute", () => {
    expect(shouldCheckForUpdate(0, 61_000)).toBe(true);
    expect(shouldCheckForUpdate(1_000_000, 1_030_000)).toBe(false);
    expect(shouldCheckForUpdate(1_000_000, 1_060_000)).toBe(true);
  });
});
