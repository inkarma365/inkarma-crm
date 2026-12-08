import { expect, type Locator, type Page } from "@playwright/test";

export const ADMIN = { email: "admin@test.local", password: "Test-Password-1" };
export const OPERATOR = { email: "operatore@test.local", password: "Test-Password-1" };

export async function login(page: Page, user: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  const submit = page.getByRole("button", { name: "Accedi" });
  await expect(submit).toBeEnabled({ timeout: 30_000 }); // enabled only once the form is hydrated
  await submit.click();
  await expect(page.getByRole("heading", { name: "Oggi" })).toBeVisible({ timeout: 20_000 });
}

export const uid = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.toUpperCase();

/** The project code (PRJ-2026-0001) shown above the title on the project page. */
export async function projectCode(page: Page): Promise<string> {
  const el = page.getByTestId("job-code");
  await expect(el).toHaveText(/^(PRJ|WEB|MKT)-\d{4}-\d{4}$/);
  return (await el.textContent())!.trim();
}

export type Created = { url: string; code: string; title: string; brief: string; email: string; name: string };

/** The brief typed by the helpers: public pages must never show it. */
export const BRIEF = "Sito vetrina con catalogo e modulo contatti";

/** Toggles a category chip of the intake / edit picker (a toggle button named after the category). */
export async function pickCategory(scope: Page | Locator, label: string) {
  await scope.getByRole("group", { name: "Categorie" }).getByRole("button", { name: label, exact: true }).click();
}

/** Fills the intake form (already open) with a new customer, up to the save buttons. */
export async function fillIntake(page: Page) {
  const id = uid();
  const name = `Cliente Test ${id}`;
  const email = `cliente-${id.toLowerCase()}@example.com`;
  const title = `Progetto ${id}`;
  await page.getByLabel("Cerca cliente").fill(name);
  await page.getByRole("option", { name: `Crea nuovo «${name}»` }).click();
  await page.getByLabel("Telefono").fill("347 1234567");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Crea cliente" }).click();
  await expect(page.getByTestId("selected-customer")).toContainText(name);
  await page.getByLabel("Titolo").fill(title);
  await pickCategory(page, "Siti web");
  await page.getByRole("button", { name: "Sito vetrina", exact: true }).click();
  await page.getByLabel("Brief").fill(BRIEF);
  return { name, email, title, brief: BRIEF };
}

/** Creates a project through the intake form (customer with email + phone, category "Siti web", service "Sito vetrina"). */
export async function createJobViaIntake(page: Page): Promise<Created> {
  await page.goto("/progetti/nuovo");
  await expect(page.getByRole("button", { name: "Crea progetto", exact: true })).toBeEnabled({ timeout: 30_000 });
  const { name, email, title, brief } = await fillIntake(page);
  await page.getByRole("button", { name: "Crea progetto", exact: true }).click();
  await expect(page).toHaveURL(/\/progetti\/[^/?]+$/, { timeout: 30_000 });
  const code = await projectCode(page);
  return { url: new URL(page.url()).pathname, code, title, brief, email, name };
}
