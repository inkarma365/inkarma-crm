import { expect, test } from "@playwright/test";
import { ADMIN, login, uid } from "./helpers";

// The server runs with PLACES_TRANSPORT=fake: canned addresses, no call to Google.
test("address autocomplete: keyboard pick, verified summary, missing civico, Esc", async ({ page }) => {
  await login(page, ADMIN);
  await page.goto("/progetti/nuovo");
  await expect(page.getByRole("button", { name: "Crea progetto", exact: true })).toBeEnabled({ timeout: 30_000 });
  const name = `Indirizzo Test ${uid()}`;
  await page.getByLabel("Cerca cliente").fill(name);
  await page.getByRole("option", { name: `Crea nuovo «${name}»` }).click();

  await page.getByRole("button", { name: "Aggiungi indirizzo" }).click();

  const street = page.getByRole("combobox", { name: "Via" });
  const list = page.getByRole("listbox", { name: "Indirizzi suggeriti" });
  await street.pressSequentially("giovecca");
  await expect(list.getByRole("option")).toHaveCount(2); // the address and "Inserisci a mano"
  await expect(page.getByText("Google Maps", { exact: true })).toBeVisible();

  // Esc closes the list only; the text and the new-customer form stay
  await street.press("Escape");
  await expect(list).toBeHidden();
  await expect(street).toHaveValue("giovecca");

  // Enter picks and never creates the customer
  await street.press("End");
  await street.pressSequentially(" ");
  await street.press("Backspace");
  await expect(list.getByRole("option")).toHaveCount(2);
  await street.press("ArrowDown");
  await street.press("Enter");
  await expect(page.getByText("Verificato")).toBeVisible();
  await expect(page.getByText("Corso della Giovecca 47")).toBeVisible();
  await expect(page.getByRole("button", { name: "Crea cliente" })).toBeVisible();

  // a pick without civico keeps the fields open on it
  await page.getByRole("button", { name: "Modifica indirizzo" }).click();
  await street.fill("via bologna");
  await list.getByRole("option", { name: /Via Bologna/ }).click();
  await expect(page.getByText("Google non ha il civico: aggiungilo. Senza civico scrivi SNC.")).toBeVisible();
  await expect(page.getByLabel("Civico", { exact: true })).toBeFocused();
  await expect(page.getByLabel("CAP", { exact: true })).toHaveValue("44124");
  await page.getByLabel("Civico", { exact: true }).fill("SNC");
  await expect(page.getByText("Verificato")).toBeVisible();
});
