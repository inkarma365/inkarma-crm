import { expect, test } from "@playwright/test";
import { ADMIN, OPERATOR, login } from "./helpers";

test("desktop shows sidebar items", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop only");
  await login(page, ADMIN);
  const nav = page.locator('[data-sidebar="sidebar"]');
  for (const name of ["Oggi", "Progetti web", "Marketing", "Calendario", "Clienti", "Impostazioni"]) {
    await expect(nav.getByRole("link", { name })).toBeVisible();
  }
  await nav.getByRole("link", { name: "Calendario" }).click();
  await expect(page).toHaveURL(/\/calendario$/);
  await expect(nav.getByRole("link", { name: "Calendario" })).toHaveAttribute("data-active", "true");
  await nav.getByRole("button", { name: "Nuovo progetto" }).click();
  await page.getByRole("menuitem", { name: "Marketing e grafica" }).click();
  await expect(page).toHaveURL(/\/w\/mkt\/nuova$/);
});

test("mobile shows bottom nav and + opens work line choice", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile only");
  await login(page, ADMIN);
  const bar = page.getByRole("navigation", { name: "Navigazione principale" });
  for (const name of ["Oggi", "Web", "Marketing", "Calendario"]) {
    await expect(bar.getByRole("link", { name })).toBeVisible();
  }
  await bar.getByRole("button", { name: "Nuovo progetto" }).click();
  await page.getByRole("link", { name: "Siti ed e-commerce" }).click();
  await expect(page).toHaveURL(/\/w\/web\/nuova$/);
  await expect(page.getByRole("heading", { name: "Nuovo progetto — Siti ed e-commerce" })).toBeVisible();
});

test("mobile user menu has Clienti, Impostazioni (admin), theme and Esci", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile only");
  await login(page, ADMIN);
  await page.getByRole("button", { name: "Menu utente" }).click();
  await expect(page.getByRole("menuitem", { name: "Clienti" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Impostazioni" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Esci" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("operator does not see Impostazioni", async ({ page, isMobile }) => {
  await login(page, OPERATOR);
  if (isMobile) await page.getByRole("button", { name: "Menu utente" }).click();
  await expect(page.getByRole("link", { name: "Clienti" }).or(page.getByRole("menuitem", { name: "Clienti" })).first()).toBeVisible();
  await expect(page.getByText("Impostazioni")).toHaveCount(0);
});

test("unknown work line is 404", async ({ page }) => {
  await login(page, ADMIN);
  const res = await page.goto("/w/xx");
  expect(res?.status()).toBe(404);
});
