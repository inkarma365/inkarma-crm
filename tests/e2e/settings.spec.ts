import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect as baseExpect, test, type Page } from "@playwright/test";
import { makePng } from "../helpers/images";
import { readPdf } from "../helpers/pdf-text";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, createJobViaIntake, login, OPERATOR, uid } from "./helpers";

// server actions revalidate the page; on a loaded machine the refresh can take a few seconds
const expect = baseExpect.configure({ timeout: 15_000 });

async function hydrated(page: Page) {
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

async function save(page: Page, toast: string) {
  const btn = page.getByRole("button", { name: "Salva", exact: true });
  await expect(btn).toBeEnabled();
  await btn.click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: toast })).toBeVisible();
  await expect(btn).toBeDisabled(); // nothing left to save
}

/** Radix select by its accessible label. */
async function pick(page: Page, scope: ReturnType<Page["locator"]> | Page, label: string, option: string) {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("operator gets 403 on every settings page and the PDF preview", async ({ page }) => {
  test.setTimeout(180_000);
  await login(page, OPERATOR);
  for (const p of ["/impostazioni", "/impostazioni/utenti", "/impostazioni/categorie", "/impostazioni/regole", "/impostazioni/condizioni", "/impostazioni/messaggi"]) {
    const res = await page.goto(p);
    expect(res?.status(), p).toBe(403);
    await expect(page.getByText("Non hai i permessi")).toBeVisible();
  }
  const pdf = await page.request.post("/impostazioni/condizioni/anteprima", {
    form: { text: "x" },
  });
  expect(pdf.status()).toBe(403);
  expect(pdf.headers()["content-type"] ?? "").not.toContain("pdf");
});

test("admin creates an operator who can log in; deactivation locks them out", async ({ page, browser }) => {
  test.setTimeout(300_000); // intake + settings round trips; the CI box is shared
  const id = uid().toLowerCase();
  const name = `Giulia ${id}`;
  const email = `giulia-${id}@test.local`;
  const password = "Tempor-Pass-77";
  await login(page, ADMIN);
  await page.goto("/impostazioni/utenti");
  await hydrated(page);
  await page.getByRole("button", { name: "Aggiungi utente" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo utente" });
  await expect(dialog.getByLabel("Password temporanea")).not.toHaveValue(""); // a generated one is offered
  await dialog.getByLabel("Nome").fill(name);
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Password temporanea").fill(password);
  await expect(dialog.getByRole("radio", { name: "Operatore" })).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: "Crea utente" }).click();

  // the dialog stays on a credentials step until "Fatto": the temporary password is not lost
  const created = page.getByRole("dialog", { name: "Utente creato" });
  await expect(created).toBeVisible();
  await expect(created.getByLabel("Password temporanea")).toHaveValue(password);
  await expect(created.getByLabel("Password temporanea")).toHaveAttribute("readonly", "");
  await expect(created.getByLabel("Email")).toHaveValue(email);
  await expect(created).toContainText("non verrà più mostrata");
  await expect(created.getByRole("button", { name: "Copia password" })).toBeVisible();
  await expect(created.getByRole("button", { name: "Genera un'altra password" })).toHaveCount(0);
  await page.mouse.click(5, 5); // a click outside does not dismiss it
  await page.keyboard.press("Escape"); // nor does Escape
  await expect(created).toBeVisible();
  await created.getByRole("button", { name: "Fatto" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const team = page.getByRole("region", { name: "Utenti" });
  const row = team.getByRole("listitem").filter({ hasText: email });
  await expect(row).toContainText("Operatore");
  await expect(row).toContainText("Attivo");

  // reset password: the generated one is shown again on a final step, then works for login
  await row.getByRole("button", { name: `Azioni per ${name}` }).click();
  await page.getByRole("menuitem", { name: "Reimposta password" }).click();
  const reset = page.getByRole("dialog", { name: "Reimposta password" });
  const newPassword = await reset.getByLabel("Nuova password temporanea").inputValue();
  expect(newPassword).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
  await reset.getByRole("button", { name: "Reimposta", exact: true }).click();
  const done = page.getByRole("dialog", { name: "Password reimpostata" });
  await expect(done.getByLabel("Password temporanea")).toHaveValue(newPassword);
  await expect(done).toContainText("non verrà più mostrata");
  await done.getByRole("button", { name: "Fatto" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // the new operator logs in with the reset password
  const ctx = await browser.newContext();
  const op = await ctx.newPage();
  await login(op, { email, password: newPassword });
  await expect(op.getByRole("heading", { name: "Oggi" })).toBeVisible();

  // the admin cannot deactivate themselves (no menu entry), but can deactivate the operator
  await row.getByRole("button", { name: `Azioni per ${name}` }).click();
  await page.getByRole("menuitem", { name: "Disattiva" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(name);
  await confirm.getByRole("button", { name: "Disattiva" }).click();
  await expect(row).toContainText("Disattivato");

  // their session is revoked and they cannot log in again
  await op.goto("/");
  await expect(op).toHaveURL(/\/login/);
  await op.getByLabel("Email").fill(email);
  await op.getByLabel("Password").fill(newPassword);
  await op.getByRole("button", { name: "Accedi" }).click();
  await expect(op.getByText("Account disattivato")).toBeVisible();
  await ctx.close();

  // the admin's own row offers no self-deactivation
  const me = team.getByRole("listitem").filter({ hasText: ADMIN.email });
  await me.getByRole("button", { name: /^Azioni per/ }).click();
  await expect(page.getByRole("menuitem", { name: "Disattiva" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Apri il profilo" })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("rule Siti web / E-commerce → operatore: preview, then a new e-commerce project is assigned to the operator only", async ({ page }) => {
  test.setTimeout(300_000); // intake + settings round trips; the CI box is shared
  await login(page, ADMIN);
  await page.goto("/impostazioni/regole");
  await hydrated(page);
  const rules = page.getByRole("region", { name: "Regole di assegnazione" });
  await rules.getByRole("button", { name: "Aggiungi regola" }).click();
  const rule = rules.getByRole("group", { name: /^Regola \d+$/ }).last();
  await pick(page, rule, "Categoria", "Siti web");
  await pick(page, rule, "Servizio", "E-commerce");
  await rule.getByRole("button", { name: "Operatore Test" }).click();
  await expect(rule.getByRole("button", { name: "Operatore Test" })).toHaveAttribute("aria-pressed", "true");
  await expect(rule).toContainText("Progetti di categoria Siti web / servizio E-commerce");

  // live preview with the real matchAssignees
  const preview = rules.getByRole("group", { name: "Prova le regole" });
  await pick(page, preview, "Categoria di prova", "Siti web");
  await pick(page, preview, "Servizio di prova", "E-commerce");
  await expect(preview).toContainText("andrebbe a: Operatore Test");
  await pick(page, preview, "Servizio di prova", "Nessuno");
  await expect(preview).toContainText("tutti gli utenti attivi");

  await save(page, "Regole salvate");
  await page.reload();
  await hydrated(page);
  const saved = rules.getByRole("group", { name: /^Regola \d+$/ }).last();
  await expect(saved.getByRole("combobox", { name: "Categoria" })).toHaveText("Siti web");
  await expect(saved.getByRole("combobox", { name: "Servizio" })).toHaveText("E-commerce");

  // a new e-commerce project
  const id = uid();
  await page.goto("/progetti/nuovo");
  await expect(page.getByRole("button", { name: "Crea progetto", exact: true })).toBeEnabled({ timeout: 30_000 });
  await page.getByLabel("Cerca cliente").fill(`Cliente Shop ${id}`);
  await page.getByRole("option", { name: `Crea nuovo «Cliente Shop ${id}»` }).click();
  await page.getByLabel("Telefono").fill("347 1234567");
  await page.getByRole("button", { name: "Crea cliente" }).click();
  await page.getByLabel("Titolo").fill(`Negozio ${id}`);
  await page.getByRole("button", { name: "Siti web", exact: true }).click();
  await page.getByRole("button", { name: "E-commerce", exact: true }).click();
  await page.getByLabel("Brief").fill("Negozio online con pagamento a carta");
  await page.getByRole("button", { name: "Crea progetto", exact: true }).click();
  await expect(page).toHaveURL(/\/progetti\/[^/?]+$/, { timeout: 30_000 });
  const assigned = page.getByRole("list", { name: "Assegnatari" });
  await expect(assigned).toContainText("Operatore Test");
  await expect(assigned).not.toContainText("Admin Test");

  // cleanup: remove the rule so other specs keep the default routing
  await page.goto("/impostazioni/regole");
  await hydrated(page);
  const last = rules.getByRole("group", { name: /^Regola \d+$/ }).last();
  await last.getByRole("button", { name: /^Elimina regola/ }).click();
  await save(page, "Regole salvate");
});

test("categories: create, add a service, rename, archive and restore", async ({ page }) => {
  test.setTimeout(240_000);
  const name = `Formazione ${uid()}`;
  const renamed = `${name} Pro`;
  await login(page, ADMIN);
  await page.goto("/impostazioni/categorie");
  await hydrated(page);
  await expect(page.getByRole("navigation", { name: "Sezioni impostazioni" }).getByRole("link", { name: "Categorie" })).toHaveAttribute("aria-current", "page");
  // seeded categories
  for (const c of ["Siti web", "Marketing", "AI", "Automazione"]) await expect(page.getByRole("listitem", { name: `Categoria ${c}` })).toBeVisible();

  // create
  await page.getByLabel("Nome della categoria").fill(name);
  await page.getByRole("button", { name: "Aggiungi categoria" }).click();
  const card = page.getByRole("listitem", { name: `Categoria ${name}` });
  await expect(card).toBeVisible();
  await expect(card).toContainText("0 progetti");

  // colour
  await card.getByRole("radio", { name: "Rosa" }).check({ force: true });
  await expect(card.getByRole("radio", { name: "Rosa" })).toBeChecked();

  // add a service
  await card.getByLabel(`Nuovo servizio di ${name}`).fill("Corsi base");
  await card.getByRole("button", { name: "Aggiungi" }).click();
  await expect(card.getByText("Corsi base", { exact: true }).first()).toBeVisible();

  // rename the category
  await card.getByRole("button", { name: `Rinomina la categoria ${name}` }).click();
  await card.getByLabel(`Nuovo nome per la categoria ${name}`).fill(renamed);
  await card.getByRole("button", { name: "Conferma nome" }).click();
  const card2 = page.getByRole("listitem", { name: `Categoria ${renamed}` });
  await expect(card2).toBeVisible();

  // archive the service, then the category; both can be restored
  await card2.getByRole("button", { name: "Archivia Corsi base" }).click();
  await expect(card2.getByText("Servizi archiviati (1)")).toBeVisible();
  await card2.getByRole("button", { name: `Archivia ${renamed}` }).click();
  await expect(page.getByRole("listitem", { name: `Categoria ${renamed}` })).toHaveCount(0);
  const archived = page.getByText(/^Archiviate \(\d+\)$/);
  await archived.click();
  await expect(page.getByText(renamed, { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: `Ripristina ${renamed}` }).click();
  await expect(page.getByRole("listitem", { name: `Categoria ${renamed}` })).toBeVisible();
});

test("the edited 'In sviluppo' template is what the customer receives", async ({ page, isMobile }) => {
  test.setTimeout(300_000); // intake + settings round trips; the CI box is shared
  const marker = `MK${uid()}`;
  await login(page, ADMIN);
  await page.goto("/impostazioni/messaggi");
  await hydrated(page);
  if (isMobile) await pick(page, page, "Messaggio", "In sviluppo");
  else await page.getByRole("button", { name: "In sviluppo", exact: true }).click();
  const editor = page.getByRole("region", { name: "Modifica messaggio" });
  await expect(editor).toContainText("In sviluppo");
  const subject = editor.getByLabel("Oggetto");
  const original = await subject.inputValue();

  // unknown placeholder → Italian warning, cannot save
  await subject.fill(`${original} {{nome}}`);
  await expect(editor.getByText("Variabile sconosciuta: {{nome}}")).toBeVisible();
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "variabili sconosciute" })).toBeVisible();

  await subject.fill(`${original} ${marker}`);
  await expect(editor.getByText(/Variabile sconosciuta/)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Anteprima" })).toContainText(marker);
  await save(page, "Messaggi salvati");

  const job = await createJobViaIntake(page);
  await page.getByRole("region", { name: "Intestazione progetto" }).getByRole("button", { name: "Cambia stato" }).click();
  await page.getByRole("menuitem", { name: "In sviluppo", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Conferma" }).click();

  const outbox = path.resolve(process.cwd(), E2E_DATA_DIR, "outbox");
  await expect
    .poll(() =>
      existsSync(outbox) &&
      readdirSync(outbox)
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(readFileSync(path.join(outbox, f), "utf8")) as { to: string; subject: string })
        .some((m) => m.to === job.email && m.subject.includes(marker) && m.subject.includes(job.code)),
      { timeout: 30_000 },
    )
    .toBe(true);

  // restore the default subject for the other specs
  await page.goto("/impostazioni/messaggi");
  await hydrated(page);
  if (isMobile) await pick(page, page, "Messaggio", "In sviluppo");
  else await page.getByRole("button", { name: "In sviluppo", exact: true }).click();
  await page.getByRole("region", { name: "Modifica messaggio" }).getByLabel("Oggetto").fill(original);
  await save(page, "Messaggi salvati");
});

test("conditions: live count, unsaved guard and admin-only PDF preview of the unsaved text", async ({ page }) => {
  test.setTimeout(300_000); // intake + settings round trips; the CI box is shared
  const marker = `Clausola di prova ${uid()}`;
  await login(page, ADMIN);
  await page.goto("/impostazioni/condizioni");
  await hydrated(page);
  const web = page.getByRole("region", { name: "Condizioni di servizio" });
  const text = web.getByLabel("Condizioni di servizio");
  await expect(page.getByRole("tab")).toHaveCount(0); // a single text for every project
  const before = (await text.inputValue()).length;
  const nf = new Intl.NumberFormat("it-IT", { useGrouping: "always" });
  await expect(web.getByTestId("char-count")).toContainText(`${nf.format(before)} /`);
  await text.fill(`${marker} per {{ragioneSociale}}.`);
  await expect(web.getByTestId("char-count")).toContainText(`${nf.format(`${marker} per {{ragioneSociale}}.`.length)} /`);
  await expect(page.getByRole("button", { name: "Salva", exact: true })).toBeEnabled();

  // leaving with unsaved edits asks first
  await page.getByRole("link", { name: "Azienda" }).click();
  const leave = page.getByRole("alertdialog", { name: "Modifiche non salvate" });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Resta" }).click();
  await expect(page).toHaveURL(/\/impostazioni\/condizioni$/);

  // the preview renders the current (unsaved) text, marked ANTEPRIMA, via POST
  const res = await page.request.post("/impostazioni/condizioni/anteprima", {
    form: { text: await text.inputValue() },
  });
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  const pdf = readPdf(Buffer.from(await res.body()));
  expect(pdf.flat).toContain("ANTEPRIMA");
  expect(pdf.flat.replace(/\s+/g, " ")).toContain(marker);

  // an oversized body is refused before it is read
  const big = await page.request.post("/impostazioni/condizioni/anteprima", {
    form: { text: "a".repeat(200_000) },
  });
  expect(big.status()).toBe(413);

  // "Ripristina bozza predefinita" asks for confirmation, then nothing is left to save
  await web.getByRole("button", { name: "Ripristina bozza predefinita" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Ripristina" }).click();
  await expect(text).toHaveValue(/^BOZZA/);
  await expect(page.getByRole("button", { name: "Salva", exact: true })).toBeDisabled();
});

test("company form validates VAT and saves", async ({ page }) => {
  test.setTimeout(180_000);
  await login(page, ADMIN);
  await page.goto("/impostazioni");
  await hydrated(page);
  await expect(page.getByRole("navigation", { name: "Sezioni impostazioni" })).toBeVisible();
  const phone = page.getByLabel("Telefono");
  const original = await phone.inputValue();
  await expect(page.getByRole("button", { name: "Salva", exact: true })).toBeDisabled();
  await page.getByLabel("Partita IVA").fill("123");
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(page.getByText("La partita IVA deve avere 11 cifre")).toBeVisible();
  await page.getByLabel("Partita IVA").fill("02211980384");
  await phone.fill("+39 0532 000000");
  await save(page, "Dati aziendali salvati");
  await page.reload();
  await expect(page.getByLabel("Telefono")).toHaveValue("+39 0532 000000");
  await hydrated(page);
  await page.getByLabel("Telefono").fill(original);
  await save(page, "Dati aziendali salvati");
});

test("admin adds a quick link: it shows in the sidebar, opens in a new tab, and can be removed", async ({ page, isMobile }) => {
  test.skip(isMobile, "the sidebar is desktop only");
  test.setTimeout(180_000);
  await login(page, ADMIN);
  await page.goto("/impostazioni/link");
  await hydrated(page);
  await page.getByRole("button", { name: "Aggiungi link" }).click();
  await page.getByLabel("Nome", { exact: true }).fill("T3");
  await page.getByLabel("Indirizzo (URL)").fill("javascript:alert(1)");
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(page.getByText("Indirizzo non valido: deve iniziare con http:// o https://")).toBeVisible();
  await page.getByLabel("Indirizzo (URL)").fill("https://t3.inkarma.it");
  await save(page, "Link salvati");

  const link = page.getByRole("link", { name: /^T3/ });
  await expect(link).toHaveAttribute("href", "https://t3.inkarma.it");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);

  // clean up so other specs see no extra link
  await page.getByRole("button", { name: "Elimina T3" }).click();
  await save(page, "Link salvati");
  await expect(page.getByRole("link", { name: /^T3/ })).toHaveCount(0);
});

test("admin uploads the logo, sees the preview, the public URL serves it, and removes it", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop only");
  test.setTimeout(180_000);
  await login(page, ADMIN);
  await page.goto("/impostazioni/logo");
  await hydrated(page);
  await expect(page.getByText("Nessun logo caricato")).toBeVisible();

  // an SVG is refused with the dedicated message
  const file = page.getByTestId("logo-file");
  await file.setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  await expect(page.getByRole("alert").filter({ hasText: "l'SVG non è supportato" })).toBeVisible();

  await file.setInputFiles({ name: "mio-logo.png", mimeType: "image/png", buffer: makePng(300, 100) });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Logo aggiornato" })).toBeVisible();
  await expect(page.getByText("mio-logo.png")).toBeVisible();
  await expect(page.getByText("300 × 100 px")).toBeVisible();
  const src = await page.getByRole("img", { name: /^Logo / }).getAttribute("src");
  expect(src).toMatch(/^\/brand\/logo\/[0-9a-f]{16}$/);
  const res = await page.request.get(src!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("image/png");

  await page.getByRole("button", { name: "Rimuovi logo" }).click();
  await expect(page.getByText("I documenti torneranno a mostrare il nome in testo")).toBeVisible();
  await page.getByRole("button", { name: "Rimuovi", exact: true }).click();
  await expect(page.getByText("Nessun logo caricato")).toBeVisible();
  expect((await page.request.get(src!)).status()).toBe(404);
});
