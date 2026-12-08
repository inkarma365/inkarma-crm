import { expect, test, type Locator, type Page } from "@playwright/test";
import { ADMIN, createJobViaIntake, login, uid } from "./helpers";

// Add-on services, renewals with payment and the register of sent emails.

/** The pages have no hydration marker: retry the click until the dialog opens. */
async function openDialog(trigger: Locator, dialog: Locator) {
  await expect(async () => {
    await trigger.click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

const dayFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

async function addMainService(page: Page, description: string, renewal: string) {
  const dialog = page.getByRole("dialog", { name: "Nuovo servizio" });
  await openDialog(page.getByRole("button", { name: "Aggiungi servizio", exact: true }), dialog);
  await dialog.getByLabel("Descrizione").fill(description);
  await dialog.getByLabel("Prezzo al cliente (€)").fill("120,00");
  await dialog.getByLabel("Prossimo rinnovo").fill(renewal);
  await dialog.getByRole("button", { name: "Salva" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

test("add-on aligned to its main service, renewal to collect, then paid; emails are registered", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop layout");
  test.slow();
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);
  const id = uid();
  const main = `Hosting ${id}`;
  const addon = `Spazio ${id}`;
  const renewal = dayFromNow(90);

  await page.goto(`/clienti?q=${encodeURIComponent(job.name)}`);
  await page.getByRole("link", { name: job.name }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: job.name })).toBeVisible({ timeout: 30_000 });
  await addMainService(page, main, renewal);

  await openDialog(page.getByRole("button", { name: `Azioni per ${main}` }), page.getByRole("menu"));
  await page.getByRole("menuitem", { name: "Aggiungi servizio aggiuntivo" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo servizio aggiuntivo" });
  await dialog.getByLabel("Descrizione").fill(addon);
  await dialog.getByLabel("Prezzo al cliente (€)").fill("30,00");
  await dialog.getByRole("button", { name: "Allinea alla scadenza del principale" }).click();
  await expect(dialog.getByLabel("Prossimo rinnovo")).toHaveValue(renewal);
  await expect(dialog.getByRole("status")).toContainText("Il primo periodo è più corto");
  await dialog.getByRole("button", { name: "Salva" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  const addonRow = page.getByRole("row").filter({ hasText: addon });
  await expect(addonRow).toContainText("aggiuntivo");
  await expect(addonRow).toContainText("Attivo");

  await page.goto("/rinnovi?giorni=365");
  const due = page.getByRole("listitem").filter({ hasText: addon });
  await expect(due).toContainText(`(aggiuntivo di: ${main})`);
  const renew = page.getByRole("dialog", { name: "Registra rinnovo" });
  await openDialog(due.getByRole("button", { name: "Registra rinnovo" }), renew);
  await renew.getByRole("radio", { name: "No, da incassare" }).click();
  await renew.getByRole("button", { name: "Registra rinnovo" }).click();
  await expect(renew).toBeHidden({ timeout: 20_000 });

  const unpaid = page.getByRole("region", { name: /Da incassare/ });
  const row = unpaid.getByRole("listitem").filter({ hasText: addon });
  await expect(row).toBeVisible({ timeout: 20_000 });
  const paid = page.getByRole("dialog", { name: "Segna pagato" });
  await openDialog(row.getByRole("button", { name: "Segna pagato" }), paid);
  await paid.getByRole("button", { name: "Segna pagato" }).click();
  await expect(paid).toBeHidden({ timeout: 20_000 });
  await expect(page.getByText("Pagamento registrato")).toBeVisible();
  await expect(row).toHaveCount(0);

  // a test send of the sollecito adds an email to the register next to the ones of the project
  await page.goto("/impostazioni/rinnovi");
  await expect(page.getByRole("switch", { name: /Invia un sollecito/ })).not.toBeChecked();
  await expect(page.getByText("I solleciti riguardano i servizi che scadono da oggi in poi")).toBeVisible();
  // payment instructions with a text that does not show them: warned, one click adds the placeholder
  const insert = page.getByRole("button", { name: "Inserisci {{pagamento}}", exact: true });
  const sollecito = page.getByLabel("Testo del sollecito");
  await expect(async () => {
    await page.getByLabel("Bonifico").fill("IBAN IT00 X");
    await sollecito.fill("Testo senza istruzioni");
    await expect(insert.last()).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await insert.last().click();
  await expect(sollecito).toHaveValue("Testo senza istruzioni\n\n{{pagamento}}");
  await page.reload(); // nothing saved
  await expect(async () => {
    await page.getByRole("button", { name: "Invia una prova del sollecito" }).click();
    await expect(page.getByText(`Email di prova inviata a ${ADMIN.email}`)).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 40_000 });

  await page.goto("/email?tipo=notifica_team");
  await expect(page.getByRole("heading", { level: 1, name: "Email inviate" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: ADMIN.email }).first()).toContainText("outbox");
  await page.goto("/email?tipo=prova");
  await expect(page.getByRole("row").filter({ hasText: ADMIN.email }).first()).toContainText("servizi scaduti");
});
