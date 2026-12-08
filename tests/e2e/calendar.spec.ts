import { expect, test, type Page } from "@playwright/test";
import { ADMIN, createJobViaIntake, login, uid } from "./helpers";

const OPERATOR_NAME = "Operatore Test";

/** Today in Europe/Rome as YYYY-MM-DD (what the app uses). */
const romeToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(new Date());

async function hydrated(page: Page) {
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

/** Tomorrow in Europe/Rome as YYYY-MM-DD. */
const romeTomorrow = () => {
  const [y, m, d] = romeToday().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};

/** Fills the open event dialog and saves it. */
async function fillEvent(
  page: Page,
  o: { title?: string; kind?: string; date?: string; start: string; end: string; people?: { on?: string[]; off?: string[] } },
) {
  const dialog = page.getByRole("dialog");
  if (o.kind) await dialog.getByRole("radio", { name: o.kind }).click();
  if (o.title) await dialog.getByLabel("Titolo").fill(o.title);
  if (o.date) await dialog.getByLabel("Data").fill(o.date);
  const people = dialog.getByRole("toolbar", { name: "Per chi" });
  for (const n of o.people?.on ?? []) await people.getByRole("button", { name: n }).click();
  for (const n of o.people?.off ?? []) await people.getByRole("button", { name: n }).click();
  await dialog.getByLabel("Dalle", { exact: true }).fill(o.start);
  await dialog.getByLabel("Alle", { exact: true }).fill(o.end);
  await dialog.getByRole("button", { name: "Aggiungi" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

test.beforeEach(async ({ page }) => {
  test.slow(); // server actions + RSC refresh; WebKit emulation on this machine is slow
  await login(page, ADMIN);
});

test("creates an event from the calendar and sees it in the Agenda", async ({ page }) => {
  const title = `Chiamata fornitore ${uid()}`;
  await page.goto("/calendario?vista=agenda");
  await expect(page.getByRole("heading", { level: 1, name: "Calendario" })).toBeVisible();
  await hydrated(page);
  await page.getByRole("button", { name: "Nuovo appuntamento", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo appuntamento" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Data")).toHaveValue(romeToday());
  // client validation: end before start
  await dialog.getByLabel("Titolo").fill(title);
  await dialog.getByLabel("Dalle", { exact: true }).fill("10:00");
  await dialog.getByLabel("Alle", { exact: true }).fill("09:00");
  await dialog.getByRole("button", { name: "Aggiungi" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("L'ora di fine deve essere dopo l'inizio");
  await fillEvent(page, { start: "10:00", end: "11:00" });

  const row = page.getByTestId("agenda").getByRole("button", { name: new RegExp(title) });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).toContainText("10:00");
  // the filter "Solo miei" keeps it (assigned to me by default) and lives in the URL
  await page.getByRole("navigation", { name: "Persone" }).getByRole("link", { name: "Solo miei" }).click();
  await expect(page).toHaveURL(/filtro=miei/);
  await expect(page.getByTestId("agenda").getByRole("button", { name: new RegExp(title) })).toBeVisible({ timeout: 20_000 });

  // edit → delete
  await page.getByTestId("agenda").getByRole("button", { name: new RegExp(title) }).click();
  const edit = page.getByRole("dialog", { name: "Modifica appuntamento" });
  await expect(edit.getByLabel("Titolo")).toHaveValue(title);
  await edit.getByRole("button", { name: "Elimina" }).click();
  await edit.getByRole("group", { name: "Conferma eliminazione" }).getByRole("button", { name: "Elimina" }).click();
  await expect(edit).toBeHidden({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: new RegExp(title) })).toHaveCount(0, { timeout: 20_000 });
});

test("person filter: a colleague's appointment shows under their chip, not under Solo miei", async ({ page }) => {
  const title = `Sopralluogo ${uid()}`;
  await page.goto("/calendario?vista=agenda");
  await hydrated(page);
  await page.getByRole("button", { name: "Nuovo appuntamento", exact: true }).click();
  await fillEvent(page, { title, start: "16:00", end: "17:00", people: { on: [OPERATOR_NAME], off: ["Admin Test"] } });
  const row = () => page.getByTestId("agenda").getByRole("button", { name: new RegExp(title) });
  await expect(row()).toBeVisible({ timeout: 20_000 });

  const people = page.getByRole("navigation", { name: "Persone" });
  await people.getByRole("link", { name: OPERATOR_NAME }).click();
  await expect(page).toHaveURL(/persona=/);
  await expect(people.getByRole("link", { name: OPERATOR_NAME })).toHaveAttribute("aria-current", "page");
  await expect(row()).toBeVisible({ timeout: 20_000 });
  // combinable with the category filter: events without a project are always shown
  const categories = page.getByRole("navigation", { name: "Categorie" });
  await categories.getByRole("link", { name: "Marketing — aggiungi filtro" }).click();
  await expect(page).toHaveURL(/persona=.*categoria=marketing/);
  await expect(categories.getByRole("link", { name: "Marketing, filtro attivo — rimuovi" })).toBeVisible();
  await expect(row()).toBeVisible({ timeout: 20_000 });
  // «Tutte» clears the category filter and keeps the person
  await categories.getByRole("link", { name: "Tutte" }).click();
  await expect(page).not.toHaveURL(/categoria=/);
  await expect(page).toHaveURL(/persona=/);

  await people.getByRole("link", { name: "Solo miei" }).click();
  await expect(page).toHaveURL(/filtro=miei/);
  await expect(page).not.toHaveURL(/persona=/);
  await expect(row()).toHaveCount(0, { timeout: 20_000 });
});

test("clicking a day of the month opens a new event on that date", async ({ page, isMobile }) => {
  await page.goto("/calendario?vista=mese");
  await hydrated(page);
  const today = page.getByRole("grid").locator('button[aria-current="date"]');
  if (isMobile) {
    // phones: a tap selects the day; its list below has "+" for that date
    await today.click();
    await page.getByRole("button", { name: /^Nuovo appuntamento / }).last().click();
  } else {
    await today.click({ position: { x: 14, y: 14 } }); // the day number: event chips cover the rest of a busy day
  }
  const dialog = page.getByRole("dialog", { name: "Nuovo appuntamento" });
  await expect(dialog.getByLabel("Data")).toHaveValue(romeToday());
  // arrow keys move between days (grid navigation)
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  if (!isMobile) {
    await today.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("grid").locator("button[data-day]:focus")).toHaveCount(1);
  }
});

test("Consegna created from the project shows in the calendar and links back to the project", async ({ page }) => {
  test.slow();
  const job = await createJobViaIntake(page);
  await hydrated(page);
  await page.getByRole("button", { name: "Aggiungi al calendario" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo appuntamento" });
  await expect(dialog).toContainText(job.code);
  await fillEvent(page, { kind: "Consegna", start: "18:00", end: "18:30" });
  await expect(page.getByRole("list", { name: "Appuntamenti del progetto" }).getByRole("button", { name: /Consegna/ })).toBeVisible({ timeout: 20_000 });

  await page.goto("/calendario?vista=agenda");
  await hydrated(page);
  const row = page.getByTestId("agenda").getByRole("button", { name: new RegExp(`Consegna.*${job.code}`) });
  await expect(row).toBeVisible();
  await expect(row).toContainText(job.code);
  await row.click(); // a tap: nothing covers the last rows (layout.spec.ts checks the bottom bar)
  const edit = page.getByRole("dialog", { name: "Modifica appuntamento" });
  await edit.getByRole("link", { name: job.code }).click();
  await expect(page).toHaveURL(new RegExp(`${job.url}$`));
  await expect(page.getByRole("heading", { level: 1, name: job.title })).toBeVisible();
});

test("after Online the toast offers to schedule the delivery", async ({ page }) => {
  test.slow();
  const job = await createJobViaIntake(page);
  await hydrated(page);
  const header = page.getByRole("region", { name: "Intestazione progetto" });
  await header.getByRole("button", { name: "Cambia stato" }).click();
  await page.getByRole("menuitem", { name: "Online / consegnato", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Conferma" }).click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Stato: Online / consegnato" });
  await toast.getByRole("button", { name: "Fissa la consegna" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo appuntamento" });
  await expect(dialog.getByRole("radio", { name: "Consegna" })).toBeChecked();
  await expect(dialog.getByLabel("Titolo")).toHaveValue("Consegna");
  await expect(dialog).toContainText(job.code);
});

test("a cancelled project loses its future appointments and its card turns read-only", async ({ page }) => {
  test.slow();
  await createJobViaIntake(page);
  await hydrated(page);
  await page.getByRole("button", { name: "Aggiungi al calendario" }).click();
  await fillEvent(page, { kind: "Consegna", date: romeTomorrow(), start: "10:00", end: "10:30" });
  const card = page.getByRole("list", { name: "Appuntamenti del progetto" });
  await expect(card.getByRole("button", { name: /Consegna/ })).toBeVisible({ timeout: 20_000 });

  const header = page.getByRole("region", { name: "Intestazione progetto" });
  await header.getByRole("button", { name: "Cambia stato" }).click();
  await page.getByRole("menuitem", { name: "Annullato", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Conferma" }).click();
  await expect(page.getByTestId("job-status")).toHaveText("Annullato", { timeout: 20_000 });
  await expect(page.getByText("1 appuntamento futuro rimosso")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Progetto chiuso: gli appuntamenti non si modificano.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Aggiungi al calendario" })).toHaveCount(0);
  await expect(card).toHaveCount(0);
});

test("profile: the calendar link serves the feed; Rigenera kills the old one", async ({ page }) => {
  await page.goto("/profilo");
  const section = page.getByRole("region", { name: "Calendario sul telefono" });
  await expect(section).toBeVisible();
  await expect(section.locator("[data-hydrated=true]")).toBeAttached({ timeout: 30_000 });
  const input = section.getByLabel("Link di abbonamento");
  const url = await input.inputValue();
  expect(url).toMatch(/\/api\/calendar\/[A-Za-z0-9_-]{64}\.ics$/);
  const path = new URL(url).pathname;
  const ok = await page.request.get(path);
  expect(ok.status()).toBe(200);
  expect(ok.headers()["content-type"]).toBe("text/calendar; charset=utf-8");
  expect(await ok.text()).toContain("BEGIN:VCALENDAR");

  await section.getByRole("button", { name: "Rigenera link" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Rigenera" }).click();
  await expect(input).not.toHaveValue(url, { timeout: 20_000 });
  expect((await page.request.get(path)).status()).toBe(404);
  expect((await page.request.get(new URL(await input.inputValue()).pathname)).status()).toBe(200);
});

test("the ICS feed answers 404 to unknown tokens without a session", async ({ request }) => {
  const r = await request.get(`/api/calendar/${"a".repeat(64)}.ics`, { maxRedirects: 0 });
  expect(r.status()).toBe(404);
  expect(r.headers()["cache-control"]).toContain("no-store");
});
