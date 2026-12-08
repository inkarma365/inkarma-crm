import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, createJobViaIntake, login } from "./helpers";

/**
 * Task 16: no serious or critical axe violation (WCAG 2.x A/AA + best practices) on the main
 * screens, in light and dark theme, on phone (WebKit) and desktop (Chromium). Horizontal scroll and
 * the bottom bar are checked in layout.spec.ts.
 */

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/** React has hydrated the document (body is rendered by the root layout). */
async function hydrated(page: Page) {
  await page.waitForFunction(() => Object.keys(document.body).some((k) => k.startsWith("__reactFiber")), null, { timeout: 30_000 });
}

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.impact} ${v.id}: ${v.help}\n${v.nodes.map((n) => `    ${n.target.join(" ")}  ${n.failureSummary?.split("\n")[1]?.trim() ?? ""}\n      ${n.html.slice(0, 240)}`).join("\n")}`);
}

/** Scans the current page in light then dark theme. */
async function check(page: Page, name: string) {
  await hydrated(page);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  expect.soft(await axe(page), `${name} (light)`).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await expect(page.locator("html")).toHaveClass(/\bdark\b/); // next-themes follows the system
  expect.soft(await axe(page), `${name} (dark)`).toEqual([]);
  await page.emulateMedia({ colorScheme: "light" });
}

test("login page", async ({ page }) => {
  await page.goto("/login");
  await check(page, "login");
});

test("operator screens: Oggi, web list, new project, project page, calendar", async ({ page }) => {
  test.slow();
  await login(page, ADMIN);
  await check(page, "Oggi");
  const job = await createJobViaIntake(page);
  await page.goto("/");
  await check(page, "Oggi (with a project)");
  await page.goto("/progetti");
  await expect(page.getByRole("link", { name: new RegExp(job.code) }).first()).toBeVisible();
  await check(page, "web list");
  await page.goto("/progetti/nuovo");
  await check(page, "new project");
  await page.goto(job.url);
  await expect(page.getByRole("heading", { level: 1, name: job.title })).toBeVisible();
  await check(page, "project page");
  for (const vista of ["agenda", "settimana", "mese"]) {
    await page.goto(`/calendario?vista=${vista}`);
    await check(page, `calendar ${vista}`);
  }
});

test("customer pages: status /s/[token] and signature /firma/[token]", async ({ page, browser }) => {
  test.slow();
  const op = await browser.newPage();
  await login(op, ADMIN);
  const job = await createJobViaIntake(op);
  await expect(op.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  await op.getByRole("region", { name: "Firma scheda progetto" }).getByRole("button", { name: "Invia link per firmare" }).click();
  const dialog = op.getByRole("dialog", { name: "Invia link per firmare" });
  await dialog.getByRole("button", { name: "Crea e invia link" }).click();
  const sign = new URL(await dialog.getByLabel("Link per la firma").inputValue()).pathname;
  await op.close();

  const db = new DatabaseSync(path.resolve(process.cwd(), E2E_DATA_DIR, "crm.sqlite"), { readOnly: true });
  const row = db.prepare("select publicToken from job where code = ?").get(job.code) as { publicToken: string };
  db.close();

  await page.goto(`/s/${row.publicToken}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(job.code);
  await check(page, "/s/[token]");
  await page.goto(sign);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(job.code);
  await check(page, "/firma/[token]");
});
