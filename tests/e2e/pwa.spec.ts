import { expect, test, type Page } from "@playwright/test";
import { SPLASH_DEVICES } from "../../src/lib/splash-screens";
import { ADMIN, OPERATOR, login } from "./helpers";

// PWA checks run on desktop Chromium only (service worker + production build).
test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "desktop chromium only");
// the rest of the suite blocks service workers (playwright.config.ts)
test.use({ serviceWorkers: "allow" });

/** Waits until the service worker is active and controls the page (precache done). */
async function swReady(page: Page): Promise<string> {
  const url = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true }));
    }
    return reg.active!.scriptURL;
  });
  return new URL(url).pathname;
}

/** The install banner is hidden under automation; tests that check it pretend to be a normal browser. */
async function asRealBrowser(page: Page) {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));
}

test("manifest: standalone, 512 icon (also maskable), Italian shortcuts", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.ok()).toBe(true);
  const m = await res.json();
  expect(m.name).toBe("inKarma CRM");
  expect(m.short_name).toBe("inKarma");
  expect(m.lang).toBe("it");
  expect(m.start_url).toBe("/");
  expect(m.display).toBe("standalone");
  const icons = m.icons as { src: string; sizes: string; purpose?: string }[];
  expect(icons.some((i) => i.sizes === "512x512" && (i.purpose ?? "any") === "any")).toBe(true);
  expect(icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable")).toBe(true);
  for (const icon of icons) expect((await request.get(icon.src)).ok(), icon.src).toBe(true);
  expect(m.shortcuts.map((s: { name: string; url: string }) => [s.name, s.url])).toEqual([
    ["Nuovo progetto web", "/w/web/nuova"],
    ["Nuovo progetto marketing", "/w/mkt/nuova"],
    ["Calendario", "/calendario"],
  ]);
});

test("service worker script and offline page load without a session", async ({ request }) => {
  const sw = await request.get("/serwist/sw.js", { maxRedirects: 0 });
  expect(sw.status()).toBe(200);
  expect(sw.headers()["content-type"]).toContain("javascript");
  expect(sw.headers()["service-worker-allowed"]).toBe("/");
  const offline = await request.get("/~offline", { maxRedirects: 0 });
  expect(offline.status()).toBe(200);
  expect(await offline.text()).toContain("Sei offline");
});

test("after login the service worker /serwist/sw.js is ready", async ({ page }) => {
  await login(page, ADMIN);
  expect(await swReady(page)).toBe("/serwist/sw.js");
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)).toBe(new URL("/", page.url()).href);
});

test("offline on a never visited route shows the offline page", async ({ page, context }) => {
  await login(page, ADMIN);
  await swReady(page);
  await context.setOffline(true);
  try {
    await page.goto("/calendario");
    await expect(page.getByText("Sei offline")).toBeVisible();
    await expect(page.getByRole("button", { name: "Riprova" })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});

test("authenticated pages and API responses are never stored in the caches", async ({ page }) => {
  await login(page, ADMIN);
  await swReady(page);
  await page.goto("/clienti");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Oggi" })).toBeVisible();
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) urls.push(new URL(req.url).pathname);
    }
    return urls;
  });
  expect(cached.length).toBeGreaterThan(0); // static assets are precached
  const leaked = cached.filter((p) => !p.startsWith("/_next/static/") && !p.startsWith("/icons/") && !["/~offline", "/manifest.webmanifest", "/favicon.ico"].includes(p));
  expect(leaked).toEqual([]);
});

test("install banner: Installa app on beforeinstallprompt, Non ora is remembered", async ({ page }) => {
  await asRealBrowser(page);
  await login(page, ADMIN);
  const fire = () =>
    page.evaluate(() => {
      const e = new Event("beforeinstallprompt", { cancelable: true });
      Object.assign(e, { prompt: async () => {}, userChoice: Promise.resolve({ outcome: "dismissed" }) });
      window.dispatchEvent(e);
    });
  await fire();
  const banner = page.getByRole("region", { name: "Installa inKarma" });
  await expect(banner.getByRole("button", { name: "Installa app" })).toBeVisible();
  await banner.getByRole("button", { name: "Non ora" }).click();
  await expect(banner).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Oggi" })).toBeVisible();
  await fire();
  await page.waitForTimeout(300);
  await expect(page.getByRole("button", { name: "Installa app" })).toHaveCount(0);
});

test.describe("iOS Safari", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
  });

  test("install banner opens the Aggiungi a Home instructions", async ({ page }) => {
    await asRealBrowser(page);
    await login(page, OPERATOR);
    const banner = page.getByRole("region", { name: "Installa inKarma" });
    await banner.getByRole("button", { name: "Come installare" }).click();
    const sheet = page.getByRole("dialog", { name: "Installa inKarma su iPhone" });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText("Condividi");
    await expect(sheet).toContainText("Aggiungi a Home");
    await expect(sheet).toContainText("notifiche");
  });
});

test("push subscribe API: 401 without session, validates, upserts and deletes", async ({ page, playwright, baseURL }) => {
  const anon = await playwright.request.newContext({ baseURL });
  const valid = {
    endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${Date.now()}`,
    expirationTime: null,
    keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
  };
  const unauth = await anon.post("/api/push/subscribe", { data: valid, maxRedirects: 0 });
  expect(unauth.status()).toBe(401);
  expect(await unauth.json()).toEqual({ error: expect.any(String) });
  await anon.dispose();

  await login(page, OPERATOR);
  const bad = await page.request.post("/api/push/subscribe", { data: { ...valid, endpoint: "http://insecure.example/x" } });
  expect(bad.status()).toBe(400);
  // only real push services: the server would POST to any stored endpoint (SSRF)
  const internal = await page.request.post("/api/push/subscribe", { data: { ...valid, endpoint: "https://127.0.0.1:8443/x" } });
  expect(internal.status()).toBe(400);
  const ok = await page.request.post("/api/push/subscribe", { data: valid });
  expect(ok.status()).toBe(200);
  const again = await page.request.post("/api/push/subscribe", { data: valid });
  expect(again.status()).toBe(200);
  const del = await page.request.delete("/api/push/subscribe", { data: { endpoint: valid.endpoint } });
  expect(del.status()).toBe(200);
  expect(await del.json()).toEqual({ ok: true, deleted: 1 });
});

test("profile: notification switches are saved; the device section explains push", async ({ page }) => {
  await login(page, OPERATOR);
  await page.getByRole("button", { name: "Menu utente" }).click();
  await page.getByRole("menuitem", { name: "Profilo" }).click();
  await expect(page).toHaveURL(/\/profilo$/);
  await expect(page.getByRole("heading", { name: "Profilo" })).toBeVisible();
  const email = page.getByRole("switch", { name: "Notifiche email" });
  const push = page.getByRole("switch", { name: "Notifiche push" });
  await expect(email).toBeChecked();
  await expect(push).toBeChecked();
  await email.click();
  await expect(email).not.toBeChecked();
  await expect(page.getByText("Preferenze salvate")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("switch", { name: "Notifiche email" })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "Notifiche push" })).toBeChecked();
  await page.getByRole("switch", { name: "Notifiche email" }).click(); // restore for other tests
  await expect(page.getByText("Preferenze salvate")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Questo dispositivo" })).toBeVisible();
});

test("sign out clears the runtime caches", async ({ page }) => {
  await login(page, ADMIN);
  await swReady(page);
  await page.reload(); // first load under SW control fills the runtime caches
  await expect(page.getByRole("heading", { name: "Oggi" })).toBeVisible();
  const runtime = () =>
    page.evaluate(async () => (await caches.keys()).filter((k) => !k.startsWith("serwist-precache")));
  await expect.poll(runtime).not.toEqual([]);
  await page.getByRole("button", { name: "Menu utente" }).click();
  await page.getByRole("menuitem", { name: "Esci" }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(await runtime()).toEqual([]);
});

test("team pages link the manifest and iOS launch screens; customer pages do not", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "inKarma");
  const splash = page.locator('link[rel="apple-touch-startup-image"]');
  await expect(splash).toHaveCount(SPLASH_DEVICES.length * 2); // light + dark
  const first = await splash.first().getAttribute("href");
  expect((await page.request.get(first!)).headers()["content-type"]).toBe("image/png");

  await page.goto(`/s/sconosciuto-${Date.now()}`);
  await expect(page.getByText("Progetto non trovato")).toBeVisible();
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveCount(0);
  await expect(page.locator('link[rel="apple-touch-startup-image"]')).toHaveCount(0);
});

test("a server action from an older deploy offers Ricarica instead of a dead screen", async ({ page }) => {
  await login(page, OPERATOR);
  await page.goto("/profilo");
  const email = page.getByRole("switch", { name: "Notifiche email" });
  // enabled only once hydrated (a click before would post nothing), and the page idle: under load
  // the routed click used to land before React was ready (flaky on desktop, Task 16 #8)
  await expect(email).toBeEnabled();
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  // what the new server answers to an action id it does not know
  await page.route("**/profilo", async (route) => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) {
      await route.fulfill({ status: 404, headers: { "x-nextjs-action-not-found": "1" }, body: "" });
    } else {
      await route.fallback();
    }
  });
  await email.click();
  await expect(page.getByText(/nuova versione/).first()).toBeVisible();
  const reload = page.getByRole("button", { name: "Ricarica" }).first();
  expect((await reload.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.unroute("**/profilo");
  await reload.click();
  await expect(page.getByRole("heading", { name: "Profilo" })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Notifiche email" })).toBeChecked(); // nothing was saved
});

test("an unhandled stale-deploy error shows the App aggiornata toast with a 44 px Ricarica", async ({ page }) => {
  await login(page, OPERATOR);
  await page.evaluate(() => {
    const e = new Error('Server Action "0123abcd" was not found on the server.');
    e.name = "UnrecognizedActionError";
    void Promise.reject(e);
  });
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "App aggiornata" });
  await expect(toast).toContainText("nuova versione");
  const reload = toast.getByRole("button", { name: "Ricarica" });
  expect((await reload.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
