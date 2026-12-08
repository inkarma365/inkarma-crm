import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createJobViaIntake, login } from "./helpers";

/**
 * Review m8: a full page load renders each page once. A pending Suspense boundary (loading.tsx)
 * that React client-renders during hydration leaves the streamed server copy of the page in a
 * hidden <div hidden id="S:…">: every form twice in the DOM (seen in Task 16, then removed).
 * Also fails on any React hydration error.
 */
const HYDRATION_ERROR = /Hydration failed|did not match|hydration mismatch|Minified React error #(418|419|421|422|423|425)\b/i;

function watchHydration(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (HYDRATION_ERROR.test(m.text())) errors.push(`console.${m.type()}: ${m.text().slice(0, 300)}`);
  });
  page.on("pageerror", (e) => {
    if (HYDRATION_ERROR.test(e.message)) errors.push(`pageerror: ${e.message.slice(0, 300)}`);
  });
  return errors;
}

async function loadFully(page: Page, url: string) {
  await page.goto(url);
  await page.waitForFunction(() => Object.keys(document.body).some((k) => k.startsWith("__reactFiber")), null, { timeout: 30_000 });
  await page.waitForLoadState("load");
  await page.waitForTimeout(1_000); // late streamed chunks and post-hydration updates
}

async function expectRenderedOnce(page: Page, what: string, key: string) {
  expect(await page.locator("main").count(), `${what}: <main> elements`).toBe(1);
  expect(await page.locator('div[hidden][id^="S:"]').count(), `${what}: leftover streamed segments`).toBe(0);
  // CSS locators count hidden elements too (role locators would skip a hidden copy)
  expect(await page.locator(key).count(), `${what}: ${key}`).toBe(1);
}

test("full page loads render Home, new project and the project page once, with no hydration error", async ({ page }) => {
  test.slow();
  const errors = watchHydration(page);
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);

  await loadFully(page, "/");
  await expectRenderedOnce(page, "Home", "h1");

  await loadFully(page, "/progetti/nuovo");
  await expect(page.getByRole("button", { name: "Crea progetto", exact: true })).toBeEnabled({ timeout: 30_000 });
  await expectRenderedOnce(page, "new project", "[cmdk-input]");

  await loadFully(page, job.url);
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  await expectRenderedOnce(page, "project page", 'textarea[aria-label="Nuova nota"]');

  expect(errors).toEqual([]);
});
