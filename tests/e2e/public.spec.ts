import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, createJobViaIntake, login, uid, type Created } from "./helpers";

const EURO = (n: string) => new RegExp(`${n.replace(".", "\\.")}\\s€`);

/** An operator in a separate browser context (the test's own `page` is the logged-out customer). */
async function operator(browser: Browser): Promise<Page> {
  const op = await browser.newPage();
  await login(op, ADMIN);
  return op;
}

async function openJob(op: Page, job: Created) {
  await op.goto(job.url);
  await expect(op.getByRole("heading", { level: 1, name: job.title })).toBeVisible();
  await expect(op.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

/** "Invia proposta" / "Aggiorna proposta" from the project page quote card. */
async function sendQuote(op: Page, job: Created, amount: string, description: string) {
  await openJob(op, job);
  const card = op.getByRole("region", { name: "Proposta" });
  await card.getByRole("button", { name: /^(Invia|Aggiorna) proposta$/ }).click();
  const dialog = op.getByRole("dialog");
  await dialog.getByLabel("Importo").fill(amount);
  await dialog.getByLabel("Descrizione").fill(description);
  await dialog.getByRole("button", { name: "Invia proposta" }).click();
  await expect(dialog).toBeHidden();
  await expect(card).toContainText(EURO(amount));
  await expect(op.getByTestId("job-status")).toHaveText("Proposta inviata");
}

/** The quote links (`/preventivo-<token>`, oldest first is not guaranteed), read from the quote emails in the outbox. */
async function quoteLinks(job: Created): Promise<string[]> {
  const outbox = path.resolve(process.cwd(), E2E_DATA_DIR, "outbox");
  const links = new Set<string>();
  for (const f of readdirSync(outbox).filter((x) => x.endsWith(".json"))) {
    const m = JSON.parse(readFileSync(path.join(outbox, f), "utf8")) as { to: string; subject: string; text: string };
    if (m.to !== job.email || !m.subject.includes(job.code)) continue;
    const hit = m.text.match(/https?:\/\/\S+\/preventivo-[a-z0-9]+(?![\w/-])/);
    if (hit) links.add(new URL(hit[0]).pathname);
  }
  return [...links];
}

/** The link the customer clicks in the quote email; `except` waits for a newer version's link. */
async function publicLink(job: Created, except: string[] = []): Promise<string> {
  let link = "";
  await expect
    .poll(async () => {
      link = (await quoteLinks(job)).find((l) => !except.includes(l)) ?? "";
      return link;
    })
    .not.toBe("");
  return link;
}

/** The project page `/s/<token>` (the email's `{{link_progetto}}`), looked up the way a11y.spec does. */
function projectLink(job: Created): string {
  const db = new DatabaseSync(path.resolve(process.cwd(), E2E_DATA_DIR, "crm.sqlite"), { readOnly: true });
  try {
    const row = db.prepare("select publicToken from job where code = ?").get(job.code) as { publicToken: string };
    return `/s/${row.publicToken}`;
  } finally {
    db.close();
  }
}

async function openPublic(page: Page, link: string, waitHydration = true) {
  const res = await page.goto(link);
  if (waitHydration) await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  return res!;
}

async function respond(page: Page, name: string, decision: "Approvo la proposta" | "Rifiuto") {
  await page.getByLabel("Nome e cognome").fill(name);
  await page.getByRole("button", { name: decision, exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(name);
  await confirm.getByRole("button", { name: decision === "Rifiuto" ? "Sì, rifiuto" : "Sì, approvo" }).click();
}

test("public page shows the project without contacts or the internal brief", async ({ page, browser }) => {
  test.slow();
  const op = await operator(browser);
  const job = await createJobViaIntake(op);
  await sendQuote(op, job, "250,00", "Realizzazione del sito con catalogo prodotti e modulo di richiesta");
  await publicLink(job); // the quote email went out
  const res = await openPublic(page, projectLink(job));
  expect(res.status()).toBe(200);
  expect(res.headers()["referrer-policy"]).toBe("no-referrer");
  expect(res.headers()["x-robots-tag"]).toContain("noindex");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(job.title);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(job.code);
  await expect(page.getByText("Sito vetrina").first()).toBeVisible();
  await expect(page.getByText(EURO("250,00")).first()).toBeVisible();
  await expect(page.getByText("Realizzazione del sito con catalogo prodotti e modulo di richiesta")).toBeVisible();
  // neither the HTML nor the RSC payload carries private data
  const html = await page.content();
  for (const secret of [job.email, "1234567", job.brief, "Admin Test"]) {
    expect(html).not.toContain(secret);
  }

  const nf = await page.goto(`/s/sconosciuto${uid()}`);
  expect(nf!.status()).toBe(404);
  await expect(page.getByText("Progetto non trovato")).toBeVisible();
  await op.close();
});

test("customer approves the quote from the link", async ({ page, browser }) => {
  test.slow();
  const op = await operator(browser);
  const job = await createJobViaIntake(op);
  await sendQuote(op, job, "250,00", "Realizzazione completa del sito");
  const link = await publicLink(job);

  await openPublic(page, link);
  // a name is required before confirming
  await page.getByRole("button", { name: "Approvo la proposta" }).click();
  await expect(page.getByText("Inserisci nome e cognome")).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  await respond(page, "Mario Rossi", "Approvo la proposta");
  await expect(page.getByText("Grazie, abbiamo registrato la sua approvazione")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approvo la proposta" })).toHaveCount(0);
  await openPublic(page, projectLink(job), false); // status only: no answer form once answered or closed
  await expect(page.getByTestId("public-status")).toHaveText("Approvato");

  // the operator sees the outcome and who answered
  await openJob(op, job);
  await expect(op.getByTestId("job-status")).toHaveText("Approvato");
  const card = op.getByRole("region", { name: "Proposta" });
  await expect(card).toContainText("Approvato");
  await expect(card).toContainText("Mario Rossi");
  await expect(card).toContainText("link");

  // revising an answered quote warns, then archives the answer in the timeline
  await card.getByRole("button", { name: "Aggiorna proposta" }).click();
  const dialog = op.getByRole("dialog");
  await expect(dialog.getByTestId("quote-revision-warning")).toContainText("tornerà da «Approvato» a «Proposta inviata»");
  await expect(dialog.getByTestId("quote-revision-warning")).toContainText("verrà archiviata");
  await dialog.getByLabel("Importo").fill("320,00");
  await dialog.getByRole("button", { name: "Invia proposta" }).click();
  await expect(dialog).toBeHidden();
  await expect(op.getByTestId("job-status")).toHaveText("Proposta inviata");
  await expect(op.getByRole("list", { name: "Cronologia" })).toContainText(
    /Risposta al preventivo v1 \(250,00\s€\) archiviata per l'invio della versione 2: approvato da Mario Rossi, via link/,
  );
  await op.close();
});

test("an answer after the project was cancelled shows that the proposal is closed", async ({ page, browser }) => {
  test.slow();
  const op = await operator(browser);
  const job = await createJobViaIntake(op);
  await sendQuote(op, job, "180,00", "Restyling della home page");
  const link = await publicLink(job);
  await openPublic(page, link);

  // meanwhile the operator cancels the project
  await openJob(op, job);
  await op.getByRole("region", { name: "Intestazione progetto" }).getByRole("button", { name: "Cambia stato" }).click();
  await op.getByRole("menuitem", { name: "Annullato", exact: true }).click();
  await op.getByRole("alertdialog").getByRole("button", { name: "Conferma" }).click();
  await expect(op.getByTestId("job-status")).toHaveText("Annullato");

  await respond(page, "Mario Rossi", "Approvo la proposta");
  const outcome = page.getByTestId("quote-outcome");
  await expect(outcome).toContainText("La proposta non è più in attesa di risposta");
  await expect(outcome).toBeFocused();
  await expect(page.getByRole("button", { name: "Approvo la proposta" })).toHaveCount(0);
  await openPublic(page, projectLink(job), false); // status only: no answer form once answered or closed
  await expect(page.getByTestId("public-status")).toHaveText("Annullato");
  await op.close();
});

test("an outdated proposal shows the new amount instead of recording the answer", async ({ page, browser }) => {
  test.slow();
  const op = await operator(browser);
  const job = await createJobViaIntake(op);
  await sendQuote(op, job, "250,00", "Prima stima");
  const link = await publicLink(job);

  await openPublic(page, link); // the customer still has v1 open…
  await sendQuote(op, job, "300,00", "Stima rivista dopo l'apertura"); // …while the operator revises it

  await respond(page, "Mario Rossi", "Approvo la proposta");
  await expect(page.getByText("La proposta è stata aggiornata")).toBeVisible();
  await expect(page.getByTestId("quote-outcome")).toContainText(EURO("366,00")); // the customer sees the gross amount
  await openPublic(page, projectLink(job), false); // status only: no answer form once answered or closed
  await expect(page.getByTestId("public-status")).toHaveText("Proposta inviata");

  // the revision is in the operator timeline and the answer is still pending
  await openJob(op, job);
  await expect(op.getByRole("list", { name: "Cronologia" })).toContainText("Proposta aggiornata");
  await expect(op.getByRole("region", { name: "Proposta" })).toContainText("In attesa di risposta");

  // the customer can now answer the current version, from its own link (the new email)
  await openPublic(page, await publicLink(job, [link]));
  await respond(page, "Mario Rossi", "Rifiuto");
  await expect(page.getByText("Abbiamo registrato il rifiuto della proposta")).toBeVisible();
  await openPublic(page, projectLink(job), false); // status only: no answer form once answered or closed
  await expect(page.getByTestId("public-status")).toHaveText("Rifiutato");
  await op.close();
});

test("status menu routes 'Proposta inviata' to the quote dialog; operator records a phone answer", async ({ page }) => {
  test.slow();
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);
  await openJob(page, job);
  const header = page.getByRole("region", { name: "Intestazione progetto" });
  await header.getByRole("button", { name: "Cambia stato" }).click();
  await page.getByRole("menuitem", { name: "Proposta inviata", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Importo")).toBeVisible();
  // amount validation
  await dialog.getByLabel("Importo").fill("0");
  await dialog.getByLabel("Descrizione").fill("Restyling della home page");
  await dialog.getByRole("button", { name: "Invia proposta" }).click();
  await expect(dialog).toContainText("L'importo deve essere maggiore di zero");
  await dialog.getByLabel("Importo").fill("1.250,50");
  await dialog.getByRole("button", { name: "Invia proposta" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("job-status")).toHaveText("Proposta inviata");
  const card = page.getByRole("region", { name: "Proposta" });
  await expect(card).toContainText(EURO("1.250,50")); // thousands always grouped

  // while the quote is pending, "Rifiutato" from the status menu opens "Registra risposta"
  await header.getByRole("button", { name: "Cambia stato" }).click();
  await page.getByRole("menuitem", { name: "Rifiutato", exact: true }).click();
  const viaMenu = page.getByRole("dialog");
  await expect(viaMenu.getByRole("heading", { name: "Registra risposta" })).toBeVisible();
  await expect(viaMenu.getByRole("radio", { name: "Rifiutato" })).toBeChecked();
  await viaMenu.getByRole("button", { name: "Annulla" }).click();
  await expect(viaMenu).toBeHidden();

  await card.getByRole("button", { name: "Registra risposta" }).click();
  const rec = page.getByRole("dialog");
  await rec.getByRole("radio", { name: "Rifiutato" }).click();
  await rec.getByRole("radio", { name: "Telefono" }).click();
  await rec.getByRole("button", { name: "Registra" }).click();
  await expect(rec).toBeHidden();
  await expect(page.getByTestId("job-status")).toHaveText("Rifiutato");
  await expect(card).toContainText("Rifiutato");
  await expect(card).toContainText("telefono");
});
