import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, createJobViaIntake, login, uid } from "./helpers";

/**
 * Croatian end to end (docs/i18n/PIANO.md §4.6): the `hr` user seeded by global-setup sees the CRM in
 * Croatian, colleagues keep Italian, and whatever a customer sees stays Italian.
 */

const HRVAT = { email: "hrvat@test.local", password: "Test-Password-1" };
const HRVAT_NAME = "Hrvoje Test";
// a fixture mailbox posta.spec.ts does not use; removed after this file so that spec starts clean
const MAILBOX = "amministrazione@example.com";

const dataDir = () => path.resolve(process.cwd(), E2E_DATA_DIR);

async function hydrated(page: Page) {
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

/** `login` of the helpers expects the Italian screens: a `hr` account lands on «Danas». */
async function loginHr(page: Page, user: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  // before the first sign-in this browser has no language yet: the login page is Italian
  const submit = page.getByRole("button", { name: /^(Accedi|Prijavi se)$/ });
  await expect(submit).toBeEnabled({ timeout: 30_000 });
  await submit.click();
  await expect(page.getByRole("heading", { level: 1, name: "Danas" })).toBeVisible({ timeout: 20_000 });
}

async function inNewContext(browser: Browser, run: (page: Page) => Promise<void>) {
  const context = await browser.newContext();
  try {
    await run(await context.newPage());
  } finally {
    await context.close();
  }
}

type Mail = { to: string; subject: string; text: string };

function outbox(): Mail[] {
  const dir = path.join(dataDir(), "outbox");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Mail);
}

test.beforeEach(() => {
  test.slow(); // two accounts per test, server actions and RSC refreshes
});

test("a hr account signs in to a Croatian menu and home", async ({ page, isMobile }) => {
  await loginHr(page, HRVAT);
  await expect(page.locator("html")).toHaveAttribute("lang", "hr");
  // sidebar on desktop, bottom bar on the phone: whichever is visible carries the same names
  const link = (name: string) => page.getByRole("link", { name, exact: true }).filter({ visible: true }).first();
  await expect(link("Danas")).toBeVisible();
  await expect(link("Projekti")).toBeVisible();
  if (!isMobile) await expect(link("Kalendar")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Oggi" })).toHaveCount(0);
});

test("a new account gets the chosen language and can change it from the profile", async ({ page, browser }) => {
  const id = uid().toLowerCase();
  const user = { email: `jezik-${id}@test.local`, password: "Tempor-Pass-77" };
  await login(page, ADMIN);
  await page.goto("/impostazioni/utenti");
  await hydrated(page);
  await page.getByRole("button", { name: "Aggiungi utente" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo utente" });
  await dialog.getByLabel("Nome").fill(`Jezik ${id}`);
  await dialog.getByLabel("Email").fill(user.email);
  await dialog.getByLabel("Password temporanea").fill(user.password);
  await dialog.getByLabel("Lingua").selectOption("hr");
  await dialog.getByRole("button", { name: "Crea utente" }).click();
  await expect(page.getByRole("dialog", { name: "Utente creato" })).toBeVisible({ timeout: 20_000 });

  await inNewContext(browser, async (own) => {
    // the Novità window is not what this test is about
    const db = new DatabaseSync(path.join(dataDir(), "crm.sqlite"));
    db.exec("PRAGMA busy_timeout=5000");
    db.prepare('INSERT OR REPLACE INTO news_seen ("userId", "lastSeen", "seenAt") SELECT id, 9999, 0 FROM "user" WHERE email = ?').run(user.email);
    db.close();

    await loginHr(own, user);
    await own.goto("/profilo");
    await hydrated(own);
    await own.getByRole("combobox", { name: "Jezik" }).selectOption("it");
    await own.getByRole("button", { name: "Spremi jezik" }).click();
    await expect(own.getByRole("heading", { level: 1, name: "Profilo" })).toBeVisible({ timeout: 20_000 });
    await expect(own.getByRole("button", { name: "Salva lingua" })).toBeVisible({ timeout: 20_000 });
    await expect(own.locator("html")).toHaveAttribute("lang", "it");
    await own.goto("/");
    await expect(own.getByRole("heading", { level: 1, name: "Oggi" })).toBeVisible();
  });
});

test("a notification to a hr user is written in Croatian", async ({ page }) => {
  const title = `Provjeri nacrt ${uid()}`;
  await login(page, ADMIN);
  await hydrated(page);
  await page.getByRole("button", { name: "Nuova attività" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuova attività" });
  await dialog.getByLabel("Cosa c'è da fare").fill(title);
  await dialog.getByRole("combobox", { name: "Per chi" }).click();
  await page.getByRole("option", { name: HRVAT_NAME }).click();
  await dialog.getByRole("button", { name: "Aggiungi" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });

  const mail = () => outbox().find((m) => m.to === HRVAT.email && m.text.includes(title));
  await expect.poll(() => mail()?.subject ?? "", { timeout: 20_000 }).toContain("Novi zadatak · Podsjetnik");
  expect(mail()!.subject).not.toContain("Nuova attività");
});

test("a customer page opened by a hr user stays Italian", async ({ page, browser }) => {
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);
  const db = new DatabaseSync(path.join(dataDir(), "crm.sqlite"), { readOnly: true });
  const row = db.prepare('SELECT "publicToken" AS token FROM job WHERE code = ?').get(job.code) as { token: string };
  db.close();

  await inNewContext(browser, async (hr) => {
    await loginHr(hr, HRVAT);
    await hr.goto(`/s/${row.token}`);
    await expect(hr.locator("html")).toHaveAttribute("lang", "it");
    await expect(hr.getByText("Il suo progetto")).toBeVisible();
    await expect(hr.getByTestId("public-status")).toHaveText("Brief ricevuto");
    // visiting it does not turn the account's own pages Italian
    await hr.goto("/");
    await expect(hr.getByRole("heading", { level: 1, name: "Danas" })).toBeVisible();
  });
});

test.describe("Posta", () => {
  test.skip(({ isMobile }) => isMobile, "desktop layout, like posta.spec.ts");

  test.afterAll(() => {
    const db = new DatabaseSync(path.join(dataDir(), "crm.sqlite"));
    db.exec("PRAGMA busy_timeout=5000");
    db.exec("PRAGMA foreign_keys=ON");
    db.prepare("DELETE FROM mail_account WHERE email = ?").run(MAILBOX);
    db.close();
  });

  test("a hr user reads the assistant's summary in Croatian", async ({ page, browser }) => {
    test.setTimeout(240_000);
    await login(page, ADMIN);
    await page.goto("/posta/impostazioni/caselle/nuova");
    await hydrated(page);
    await page.getByLabel("Indirizzo email").fill(MAILBOX);
    await page.getByLabel("Password").fill("password-di-prova");
    await page.getByRole("button", { name: "Avanti" }).click();
    await page.getByLabel("Server IMAP").fill("imap.example.com");
    await page.getByLabel("Server SMTP").fill("smtp.example.com");
    await page.getByRole("button", { name: "Prova connessione" }).click();
    await expect(page.getByText("Accesso riuscito")).toHaveCount(2);
    await page.getByRole("button", { name: "Avanti" }).click();
    await page.getByLabel("Nome della casella").fill("Računi");
    await page.getByLabel("Scopo della casella").fill("Casella di prova per il croato.");
    await page.getByRole("checkbox", { name: HRVAT_NAME }).check();
    await page.getByRole("button", { name: "Crea casella" }).click();
    await expect(page).toHaveURL(/\/posta\/impostazioni\/caselle\/(?!nuova)[^/]+$/, { timeout: 20_000 });

    await inNewContext(browser, async (hr) => {
      await loginHr(hr, HRVAT);
      // the canned assistant triages within its first rounds (30 s warm-up, then every 20 s)
      await expect(async () => {
        await hr.goto("/posta");
        await expect(hr.getByText("Probni sažetak").first()).toBeVisible({ timeout: 3_000 });
      }).toPass({ timeout: 150_000, intervals: [5_000] });
    });
  });
});
