import { expect, type Page } from "@playwright/test";
import { test } from "@playwright/test";
import { ADMIN, createJobViaIntake, login, pickCategory, projectCode } from "./helpers";

const uid = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.toUpperCase();

const CREATE = { name: "Crea progetto", exact: true } as const;

/** Opens the intake form and waits until it is hydrated ("Crea progetto" enabled). */
async function openForm(page: Page) {
  await page.goto("/progetti/nuovo");
  await expect(page.getByRole("button", CREATE)).toBeEnabled({ timeout: 30_000 });
}

async function createCustomer(page: Page, name: string) {
  await page.getByLabel("Cerca cliente").fill(name);
  await page.getByRole("option", { name: `Crea nuovo «${name}»` }).click();
  await expect(page.getByLabel("Nome e cognome")).toHaveValue(name);
  await page.getByLabel("Telefono").fill("333 1112233");
  await page.getByRole("button", { name: "Crea cliente" }).click();
  await expect(page.getByTestId("selected-customer")).toContainText(name);
}

/** The draft of the logged-in user (key `intake-draft-<userId>`), or "". */
/** `which`: "main" = the stored draft, "new" = work typed while it is on offer (`…:new`). */
const webDraft = (page: Page, which: "main" | "new" = "main") =>
  page.evaluate(
    ([prefix, which]) => {
      const k = Object.keys(localStorage).find((x) => x.startsWith(prefix) && x.endsWith(":new") === (which === "new"));
      return k ? (localStorage.getItem(k) ?? "") : "";
    },
    ["intake-draft-", which] as const,
  );

async function save(page: Page) {
  await page.getByRole("button", CREATE).click();
  await expect(page).toHaveURL(/\/progetti\/[^/?]+$/, { timeout: 30_000 });
}

test.beforeEach(async ({ page }) => {
  await login(page, ADMIN);
});

test("creates a project with a new customer, title, category, service and brief", async ({ page }) => {
  const name = `Mario Test ${uid()}`;
  const title = `Sito Rossi ${uid()}`;
  await openForm(page);
  await createCustomer(page, name);
  await page.getByLabel("Titolo").fill(title);
  await pickCategory(page, "Siti web");
  await page.getByRole("button", { name: "E-commerce", exact: true }).click();
  await page.getByLabel("Brief").fill("Negozio online con catalogo di 200 prodotti");
  await save(page);
  await expect(page.getByTestId("job-code")).toHaveText(/^PRJ-\d{4}-\d{4}$/);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByText(name).first()).toBeVisible();
  await expect(page.getByText("E-commerce").first()).toBeVisible();
});

test("a category offers only its own services; deselecting it drops them", async ({ page }) => {
  await openForm(page);
  await createCustomer(page, `Mkt Test ${uid()}`);
  await expect(page.getByRole("button", { name: "SEO", exact: true })).toHaveCount(0);
  await pickCategory(page, "Marketing");
  await expect(page.getByRole("group", { name: "Servizi · Marketing" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sito vetrina", exact: true })).toHaveCount(0);
  const seo = page.getByRole("button", { name: "SEO", exact: true });
  await seo.click();
  await expect(seo).toHaveAttribute("aria-pressed", "true");
  await pickCategory(page, "Marketing"); // off: its services go away
  await expect(page.getByRole("group", { name: "Servizi · Marketing" })).toHaveCount(0);
  await pickCategory(page, "Marketing");
  await expect(page.getByRole("button", { name: "SEO", exact: true })).toHaveAttribute("aria-pressed", "false");
  await page.getByLabel("Titolo").fill(`Campagna ${uid()}`);
  await page.getByLabel("Brief").fill("Posizionamento per le parole chiave principali");
  await save(page);
  await expect(page.getByTestId("job-code")).toHaveText(/^PRJ-\d{4}-\d{4}$/);
});

test("urgency and expected delivery are saved with the project", async ({ page }) => {
  await openForm(page);
  await createCustomer(page, `Scadenza Test ${uid()}`);
  await page.getByLabel("Titolo").fill(`Landing ${uid()}`);
  await pickCategory(page, "Siti web");
  await page.getByRole("button", { name: "Landing page", exact: true }).click();
  await page.getByLabel("Brief").fill("Pagina di atterraggio per la campagna autunnale");
  await page.getByRole("radio", { name: "Urgente" }).click();
  await page.getByLabel("Consegna prevista").fill("2099-03-15");
  await save(page);
  await expect(page.getByTestId("job-deadline")).toContainText("15");
  await expect(page.getByText("Urgente").first()).toBeVisible();
});

test("required fields block submit", async ({ page }) => {
  await openForm(page);
  await page.getByRole("button", CREATE).click();
  await expect(page.getByText("Seleziona o crea un cliente")).toBeVisible();
  await expect(page.getByText("Scrivi il nome del progetto")).toBeVisible();
  await expect(page.getByText("Scegli almeno una categoria")).toBeVisible();
  await expect(page.getByText("Descrivi il brief")).toBeVisible();
  await expect(page).toHaveURL(/\/progetti\/nuovo$/);
});

test("draft survives reload", async ({ page }) => {
  const title = `Bozza ${uid()}`;
  await openForm(page);
  await page.getByLabel("Titolo").fill(title);
  await pickCategory(page, "Siti web");
  await page.getByRole("button", { name: "Restyling sito", exact: true }).click();
  await page.getByLabel("Brief").fill("Bozza da riprendere");
  await expect.poll(() => webDraft(page)).toContain("Bozza da riprendere");

  await page.reload();
  await page.getByRole("button", { name: "Riprendi bozza" }).click();
  await expect(page.getByLabel("Titolo")).toHaveValue(title);
  await expect(page.getByLabel("Brief")).toHaveValue("Bozza da riprendere");
  await expect(page.getByRole("button", { name: "Siti web", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Restyling sito", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("unconfirmed new customer is flagged; Enter on Annulla does not create it", async ({ page }) => {
  await openForm(page);
  await page.getByLabel("Cerca cliente").fill("Cliente Sospeso");
  await page.getByRole("option", { name: "Crea nuovo «Cliente Sospeso»" }).click();
  await page.getByRole("button", CREATE).click();
  await expect(page.getByText("Completa i dati e conferma con «Crea cliente»")).toBeVisible();
  await expect(page.getByLabel("Telefono")).toBeFocused(); // first empty field of the new customer
  await page.getByLabel("Telefono").fill("333 4445566");
  await page.getByRole("button", { name: "Annulla" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Nuovo cliente" })).toHaveCount(0);
  await expect(page.getByTestId("selected-customer")).toHaveCount(0);
});

test("errors are announced: aria-describedby on customer, title and brief, focusable form alert", async ({ page }) => {
  test.slow(); // several form loads / saves; WebKit emulation on a loaded machine needs >60s
  await openForm(page);
  await page.getByRole("button", CREATE).click();
  const search = page.getByLabel("Cerca cliente");
  const customerErr = await search.getAttribute("aria-describedby");
  expect(customerErr).toBeTruthy();
  await expect(page.locator(`[id="${customerErr}"]`)).toHaveText("Seleziona o crea un cliente");
  const title = page.getByLabel("Titolo");
  await expect(title).toHaveAttribute("aria-describedby", "title-error");
  await expect(page.locator("#title-error")).toContainText("Scrivi il nome del progetto");
  const brief = page.getByLabel("Brief");
  await expect(brief).toHaveAttribute("aria-describedby", "description-error");
  await expect(page.locator("#description-error")).toContainText("Descrivi il brief");
  await brief.fill("Testo valido");
  await expect(brief).toHaveAttribute("aria-describedby", "description-hint");

  // network failure: the form-level alert takes the focus
  await createCustomer(page, `Rete Giù ${uid()}`);
  await title.fill(`Rete ${uid()}`);
  await pickCategory(page, "Siti web");
  await page.route("**/progetti/nuovo", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await page.getByRole("button", CREATE).click();
  const formAlert = page.getByRole("alert").filter({ hasText: "Progetto non creato" });
  await expect(formAlert).toBeFocused();
  await expect(formAlert).toHaveAttribute("tabindex", "-1");
});

test("a save whose response is lost is retried without a second project", async ({ page }) => {
  test.slow(); // several form loads / saves; WebKit emulation on a loaded machine needs >60s
  const title = `Idempotenza ${uid()}`;
  await openForm(page);
  await createCustomer(page, `Idempotenza ${uid()}`);
  await page.getByLabel("Titolo").fill(title);
  await pickCategory(page, "Siti web");
  await page.getByLabel("Brief").fill("Risposta persa al primo salvataggio");
  // the server creates the project, the browser never sees the answer
  let dropped = false;
  await page.route("**/progetti/nuovo", async (r) => {
    if (r.request().method() !== "POST" || dropped) return r.continue();
    dropped = true;
    await r.fetch();
    await r.abort();
  });
  await page.getByRole("button", CREATE).click();
  await expect(page.getByRole("alert").filter({ hasText: "Progetto non creato" })).toBeVisible();
  expect(dropped).toBe(true);
  // the retry gets the same project back, not a second one
  await save(page);
  const code = await projectCode(page);
  await page.goto("/progetti?q=" + encodeURIComponent(title));
  await expect(page.getByRole("link", { name: code })).toHaveCount(1);
});

test("the offered draft is not overwritten by a first edit before the user chooses", async ({ page }) => {
  test.slow(); // several form loads / saves; WebKit emulation on a loaded machine needs >60s
  await openForm(page);
  await page.getByLabel("Brief").fill("Bozza originale da tenere");
  await expect.poll(() => webDraft(page)).toContain("Bozza originale da tenere");

  await page.reload();
  await expect(page.getByRole("button", { name: "Riprendi bozza" })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Brief").fill("Testo nuovo");
  // the new work is autosaved on its own key; the offered draft is untouched
  await expect.poll(() => webDraft(page, "new")).toContain("Testo nuovo");
  expect(await webDraft(page)).toContain("Bozza originale da tenere");

  // a reload (or an evicted PWA) loses neither: the new work is back and the old draft still offered
  await page.reload();
  await expect(page.getByRole("button", { name: "Riprendi bozza" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Brief")).toHaveValue("Testo nuovo");

  await page.getByRole("button", { name: "Riprendi bozza" }).click();
  await expect(page.getByLabel("Brief")).toHaveValue("Bozza originale da tenere");
  await expect.poll(() => webDraft(page, "new")).toBe("");

  // choosing "Scarta" keeps what was typed meanwhile, and only then saves it
  await page.reload();
  await expect(page.getByRole("button", { name: "Scarta" })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Brief").fill("Ricomincio da capo");
  await page.getByRole("button", { name: "Scarta" }).click();
  await expect.poll(() => webDraft(page)).toContain("Ricomincio da capo");
  expect(await webDraft(page, "new")).toBe("");
});

test("a ?da= prefill does not silently replace an existing draft", async ({ page }) => {
  test.slow(); // one full intake plus two form loads
  await openForm(page);
  await page.getByLabel("Brief").fill("Bozza campagna in corso");
  await expect.poll(() => webDraft(page)).toContain("Bozza campagna in corso");

  const web = await createJobViaIntake(page);
  await page.goto(`/progetti/nuovo?da=${web.url.split("/").pop()}`);
  await expect(page.getByRole("button", CREATE)).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByTestId("selected-customer")).toContainText(web.name);
  await expect(page.getByRole("combobox", { name: /Progetto collegato/ })).toContainText(web.code);
  await expect(page.getByRole("button", { name: "Riprendi bozza" })).toBeVisible();
  await page.getByLabel("Brief").fill("Campagna per il sito appena fatto");
  await expect.poll(() => webDraft(page, "new")).toContain("Campagna per il sito appena fatto");
  expect(await webDraft(page)).toContain("Bozza campagna in corso");
  await page.getByRole("button", { name: "Scarta" }).click();
  await expect.poll(() => webDraft(page)).toContain("Campagna per il sito appena fatto");
});

test("a linked project is created from the prefilled form and shown on both pages", async ({ page }) => {
  test.slow(); // two full intakes
  const first = await createJobViaIntake(page);
  await page.goto(`/progetti/nuovo?da=${first.url.split("/").pop()}`);
  await expect(page.getByRole("button", CREATE)).toBeEnabled({ timeout: 30_000 });
  // the categories of the first project are copied (services are not)
  await expect(page.getByRole("button", { name: "Siti web", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Manutenzione e assistenza", exact: true }).click();
  await page.getByLabel("Titolo").fill(`Manutenzione ${uid()}`);
  await page.getByLabel("Brief").fill("Aggiornamenti mensili e backup");
  await save(page);
  await expect(page.getByRole("link", { name: first.code })).toBeVisible();
  await page.goto(first.url);
  await expect(page.getByRole("heading", { level: 2, name: "Progetti collegati" })).toBeVisible();
  await expect(page.getByText("Manutenzione", { exact: false }).first()).toBeVisible();
});

test("a project with two categories and a service is found by filtering the list by category", async ({ page }) => {
  test.slow(); // one full intake plus list loads
  const title = `Doppia categoria ${uid()}`;
  await openForm(page);
  await createCustomer(page, `Filtro Test ${uid()}`);
  await page.getByLabel("Titolo").fill(title);
  await pickCategory(page, "Siti web");
  await pickCategory(page, "Marketing");
  await page.getByRole("button", { name: "SEO", exact: true }).click();
  await page.getByLabel("Brief").fill("Sito con campagna SEO");
  await save(page);
  const header = page.getByRole("region", { name: "Intestazione progetto" });
  await expect(header).toContainText("Siti web");
  await expect(header).toContainText("Marketing");
  await expect(header).toContainText("SEO");
  const code = await projectCode(page);

  // either category finds it (OR), a category it does not have does not
  const chips = page.getByRole("navigation", { name: "Filtra per categoria" });
  await page.goto(`/progetti?q=${encodeURIComponent(title)}`);
  await expect(page.getByRole("link", { name: code })).toHaveCount(1);
  await chips.getByRole("link", { name: /^Siti web/ }).click();
  await expect(page).toHaveURL(/categoria=siti_web/);
  await expect(page.getByRole("link", { name: code })).toHaveCount(1);
  await page.goto(`/progetti?q=${encodeURIComponent(title)}&categoria=marketing`);
  await expect(page.getByRole("link", { name: code })).toHaveCount(1);
  await page.goto(`/progetti?q=${encodeURIComponent(title)}&categoria=ai`);
  await expect(page.getByRole("link", { name: code })).toHaveCount(0);
  // toggling another chip on keeps the search and the first category (multi-select)
  await chips.getByRole("link", { name: /^Marketing/ }).click();
  await expect(page).toHaveURL(/categoria=ai&categoria=marketing/);
  await expect(page).toHaveURL(/q=/);
  await expect(page.getByRole("link", { name: code })).toHaveCount(1);
  await page.getByRole("link", { name: "Azzera filtri" }).click();
  await expect(page).toHaveURL(/\/progetti$/);
});

test("the old work-line URLs redirect to the unified pages", async ({ page }) => {
  await page.goto("/w/web?stato=tutte");
  await expect(page).toHaveURL(/\/progetti\?categoria=siti_web&stato=tutte$/);
  await page.goto("/w/mkt");
  await expect(page).toHaveURL(/\/progetti\?categoria=marketing$/);
  await page.goto("/w/web/nuova");
  await expect(page).toHaveURL(/\/progetti\/nuovo$/);
});
