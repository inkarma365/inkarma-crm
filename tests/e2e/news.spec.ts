import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";
import { LATEST_NEWS } from "../../src/domain/news";
import { E2E_DATA_DIR } from "./global-setup";
import { fillIntake, OPERATOR } from "./helpers";

/** `0`: the operator has read nothing; `LATEST_NEWS`: everything (the state the other specs expect). */
function setLastSeen(lastSeen: number) {
  const db = new DatabaseSync(path.resolve(process.cwd(), E2E_DATA_DIR, "crm.sqlite"));
  db.exec("PRAGMA busy_timeout=5000");
  db.prepare(
    'INSERT OR REPLACE INTO news_seen ("userId", "lastSeen", "seenAt") SELECT id, ?, 0 FROM "user" WHERE email = ?',
  ).run(lastSeen, OPERATOR.email);
  db.close();
}

function lastSeen(): number {
  const db = new DatabaseSync(path.resolve(process.cwd(), E2E_DATA_DIR, "crm.sqlite"), { readOnly: true });
  const row = db.prepare('SELECT n."lastSeen" AS n FROM news_seen n JOIN "user" u ON u.id = n."userId" WHERE u.email = ?').get(OPERATOR.email);
  db.close();
  return Number(row?.n ?? 0);
}

/** Like `login`, without waiting for the home heading: the news window covers it. */
async function signIn(page: Page, next?: string) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  await page.getByLabel("Email").fill(OPERATOR.email);
  await page.getByLabel("Password").fill(OPERATOR.password);
  const submit = page.getByRole("button", { name: "Accedi" });
  await expect(submit).toBeEnabled({ timeout: 30_000 });
  await submit.click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Novità nel CRM" });

test.beforeEach(() => setLastSeen(0));
test.afterAll(() => setLastSeen(LATEST_NEWS));

test("unread news open in a window; Ho capito closes it for good", async ({ page }) => {
  await signIn(page);
  await expect(dialog(page)).toBeVisible({ timeout: 20_000 });
  await expect(dialog(page)).toContainText("Metti in ordine le cose da fare");
  await expect(dialog(page)).not.toContainText("Testi delle email"); // administrators only
  const ok = dialog(page).getByRole("button", { name: "Ho capito" });
  await expect(ok).toBeInViewport();
  await ok.click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(lastSeen).toBe(LATEST_NEWS);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Oggi" })).toBeVisible();
  await page.waitForTimeout(1500); // longer than the window's own delay
  await expect(dialog(page)).toHaveCount(0);
});

test("closing with Escape counts as read", async ({ page }) => {
  await signIn(page);
  await expect(dialog(page)).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect.poll(lastSeen).toBe(LATEST_NEWS);
});

test("it never interrupts a new project and shows up at the next page", async ({ page }) => {
  await signIn(page, "/progetti/nuovo");
  await expect(page.getByRole("button", { name: "Crea progetto", exact: true })).toBeEnabled({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await expect(dialog(page)).toHaveCount(0);
  await page.goto("/");
  await expect(dialog(page)).toBeVisible({ timeout: 20_000 });
});

test("it never covers the print banner after Crea e stampa", async ({ page }) => {
  setLastSeen(LATEST_NEWS);
  await signIn(page, "/progetti/nuovo");
  await expect(page.getByRole("button", { name: "Crea progetto", exact: true })).toBeEnabled({ timeout: 30_000 });
  setLastSeen(0); // a release published while the new project form is open
  await page.reload();
  await expect(page.getByRole("button", { name: "Crea progetto", exact: true })).toBeEnabled({ timeout: 30_000 }); // hydrated again
  await fillIntake(page);
  await page.getByRole("button", { name: "Crea e stampa" }).click();
  const banner = page.getByRole("region", { name: "Stampa documenti" });
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500); // longer than the window's own delay
  await expect(dialog(page)).toHaveCount(0);
  await banner.getByRole("link", { name: "Apri scheda progetto" }).click({ trial: true });
  await banner.getByRole("button", { name: "Chiudi" }).click();
  await page.goto("/");
  await expect(dialog(page)).toBeVisible({ timeout: 20_000 });
});

test("the news can be read again from the user menu", async ({ page }) => {
  setLastSeen(LATEST_NEWS);
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Oggi" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Menu utente/ }).click();
  await page.getByRole("menuitem", { name: "Novità" }).click();
  await expect(page).toHaveURL(/\/novita$/);
  await expect(page.getByRole("heading", { level: 1, name: "Novità" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Lista «Da fare» e indirizzi" })).toBeVisible();
});

test("opening the news page counts as read", async ({ page }) => {
  await signIn(page, "/novita");
  await expect(page.getByRole("heading", { level: 1, name: "Novità" })).toBeVisible({ timeout: 20_000 });
  await expect.poll(lastSeen).toBe(LATEST_NEWS);
  await expect(dialog(page)).toHaveCount(0);
});
