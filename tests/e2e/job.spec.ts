import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, createJobViaIntake, login, uid, type Created } from "./helpers";

let job: Created;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage();
  await login(page, ADMIN);
  job = await createJobViaIntake(page);
  await page.close();
});

test.beforeEach(async ({ page }, info) => {
  if (info.titlePath.includes("logged out")) return;
  await login(page, ADMIN);
});

/** Opens the job page and waits for hydration (the note button reacts only once hydrated). */
async function openJob(page: Page) {
  await page.goto(job.url);
  await expect(page.getByRole("heading", { level: 1, name: job.title })).toBeVisible();
  await expect(page.getByTestId("job-code")).toHaveText(job.code);
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

test("note appears in the timeline", async ({ page }) => {
  await openJob(page);
  const text = `Il cliente invierà i testi entro venerdì ${uid()}`;
  await page.getByLabel("Nuova nota").fill(text);
  await page.getByRole("button", { name: "Aggiungi nota" }).click();
  const timeline = page.getByRole("list", { name: "Cronologia" });
  await expect(timeline.getByText(text)).toBeVisible();
  await expect(page.getByLabel("Nuova nota")).toHaveValue("");
});

test("photo upload shows a thumbnail", async ({ page }) => {
  test.slow(); // resize + upload + thumbnail decode; WebKit emulation here can need >60s end to end
  await openJob(page);
  const photos = page.getByRole("region", { name: "Allegati" });
  const before = await photos.getByRole("img").count();
  await photos.locator('input[type="file"][capture]').setInputFiles(path.join(__dirname, "fixtures", "disco.jpg"));
  await expect(photos.getByRole("img")).toHaveCount(before + 1, { timeout: 30_000 });
  const img = photos.getByRole("img").last();
  // the grid loads the small copy made in the browser at upload, not the photo
  await expect(img).toHaveAttribute("src", /^\/api\/files\/[^/?]+\?v=thumb$/);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
  expect(await img.evaluate((el: HTMLImageElement) => Math.max(el.naturalWidth, el.naturalHeight))).toBeLessThanOrEqual(360);
  // the photo itself (lightbox): resized in the browser, long side at most 1600 px
  await photos.getByRole("button", { name: /^Apri allegato/ }).last().click();
  const full = page.getByRole("dialog").getByRole("img");
  await expect(full).toHaveAttribute("src", /^\/api\/files\/[^/?]+$/);
  await expect.poll(() => full.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(360);
  expect(await full.evaluate((el: HTMLImageElement) => Math.max(el.naturalWidth, el.naturalHeight))).toBeLessThanOrEqual(1600);
});

test("status change updates the badge and emails the customer", async ({ page }) => {
  await openJob(page);
  const header = page.getByRole("region", { name: "Intestazione progetto" });
  const status = header.getByTestId("job-status");
  const current = (await status.textContent())!.trim();
  // a retry reuses the project (beforeAll runs once per worker): pick a step that changes the state.
  // "Proposta inviata" is not a plain status change (it opens the quote dialog), and "In sviluppo"
  // is a status whose email is on by default.
  const target = current === "In sviluppo" ? "In revisione" : "In sviluppo";
  await header.getByRole("button", { name: "Cambia stato" }).click();
  await page.getByRole("menuitem", { name: target, exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(target);
  await expect(dialog.getByRole("switch", { name: "Invia email al cliente" })).toBeChecked();
  const started = Date.now();
  await dialog.getByRole("button", { name: "Conferma" }).click();
  await expect(status).toHaveText(target);
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: `Stato: ${target}` });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole("button", { name: "Avvisa su WhatsApp" })).toBeEnabled();

  const outbox = path.resolve(process.cwd(), E2E_DATA_DIR, "outbox");
  await expect
    .poll(() => {
      const msgs = readdirSync(outbox)
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(readFileSync(path.join(outbox, f), "utf8")) as { to: string; subject: string; text: string; date: string });
      return msgs.filter((m) => m.to === job.email && m.subject.includes(job.code) && Date.parse(m.date) >= started - 1000).length;
    })
    .toBe(1);
});

test("⌘K search by title opens the project", async ({ page, isMobile }) => {
  await page.goto("/");
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  if (isMobile) {
    await page.getByRole("button", { name: "Cerca" }).click();
  } else {
    await page.keyboard.press("ControlOrMeta+k");
  }
  const input = page.getByPlaceholder("Codice, titolo, nome, telefono…");
  await expect(input).toBeVisible();
  await input.fill(job.title.toLowerCase());
  await page.getByRole("option", { name: new RegExp(job.code) }).click();
  await expect(page).toHaveURL(new RegExp(`${job.url}$`));
  await expect(page.getByRole("heading", { level: 1, name: job.title })).toBeVisible();
});

test("project list shows the project and filters by status", async ({ page }) => {
  await page.goto("/progetti?stato=tutte");
  const row = page.getByRole("link", { name: job.code });
  await expect(row.first()).toBeVisible();
  await page.goto("/progetti?stato=annullato");
  await expect(page.getByRole("link", { name: job.code })).toHaveCount(0);
});

test("customer page lists the customer's projects", async ({ page }) => {
  await page.goto(`/clienti?q=${encodeURIComponent(job.name)}`);
  await page.getByRole("link", { name: job.name }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: job.name })).toBeVisible();
  await expect(page.getByRole("link", { name: job.code }).first()).toBeVisible();
});

test.describe("logged out", () => {
  test("a QR/deep link to the job lands on it after login", async ({ page }) => {
    await page.goto(job.url + "?stampa=1");
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent(job.url + "?stampa=1")}`);
    await page.getByLabel("Email").fill(ADMIN.email);
    await page.getByLabel("Password").fill(ADMIN.password);
    const submit = page.getByRole("button", { name: "Accedi" });
    await expect(submit).toBeEnabled({ timeout: 30_000 });
    await submit.click();
    await expect(page.getByRole("heading", { level: 1, name: job.title })).toBeVisible({ timeout: 20_000 });
    // ?stampa=1 survived the login: the print banner shows, then the page drops the parameter
    await expect(page.getByRole("region", { name: "Stampa documenti" })).toBeVisible();
    await expect(page).toHaveURL(job.url);
  });
});

test("status change focus: back to «Cambia stato» on cancel; from the keyboard the toast's WhatsApp button gets it and the toast stays", async ({ page }) => {
  test.slow();
  await createJobViaIntake(page);
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  const header = page.getByRole("region", { name: "Intestazione progetto" });
  const menu = header.getByRole("button", { name: "Cambia stato" });
  const dialog = page.getByRole("alertdialog");

  // pointer: the menu item that opened the dialog is gone, the focus does not fall to <body>
  await menu.click();
  await page.getByRole("menuitem", { name: "In sviluppo", exact: true }).click();
  await dialog.getByRole("button", { name: "Annulla" }).click();
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();

  // keyboard only
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name: "In sviluppo", exact: true });
  await expect(item).toBeVisible();
  await item.focus();
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Conferma" }).focus();
  await page.keyboard.press("Enter");
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Stato: In sviluppo" });
  const whatsapp = toast.getByRole("button", { name: "Avvisa su WhatsApp" });
  await expect(whatsapp).toBeFocused();
  await page.waitForTimeout(13_000); // past the toast's 12 s: it stays while it has the focus
  await expect(whatsapp).toBeFocused();

  // the action removes the toast: the focus goes back to «Cambia stato», not to <body> (review m6)
  await page.context().route(/^https:\/\/(wa\.me|api\.whatsapp\.com)\//, (r) => r.fulfill({ body: "ok" }));
  const popup = page.waitForEvent("popup");
  await page.keyboard.press("Enter");
  await (await popup).close();
  await expect(toast).toHaveCount(0);
  await expect(menu).toBeFocused();
});
