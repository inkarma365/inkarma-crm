import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, OPERATOR, login } from "./helpers";

/**
 * «Posta» end to end, against the in-memory IMAP server (`MAIL_IMAP_TRANSPORT=fake`, mailboxes from
 * tests/fixtures/mail), the canned assistant (`OPENROUTER_TRANSPORT=fake`) and the outbox
 * (`MAIL_TRANSPORT=outbox`): nothing leaves the machine. The tests share the mailboxes the first one
 * creates, so they run in order.
 */
test.describe.configure({ mode: "serial" });

// The desktop layout (three panes, composer dock) is what these steps drive; the phone layout uses
// /posta/scrivi and a single pane.
test.skip(({ isMobile }) => isMobile, "flusso desktop");

const OUTBOX = path.resolve(process.cwd(), ".e2e-data", "outbox");

async function hydrated(page: Page) {
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

/** The 3-step wizard of «Aggiungi casella», with the fake servers (any host works). */
async function addMailbox(page: Page, o: { email: string; name: string; operator?: boolean }) {
  await page.goto("/posta/impostazioni/caselle/nuova");
  await hydrated(page);
  await page.getByLabel("Indirizzo email").fill(o.email);
  await page.getByLabel("Password").fill("password-di-prova");
  await page.getByRole("button", { name: "Avanti" }).click();
  await page.getByLabel("Server IMAP").fill("imap.example.com");
  await page.getByLabel("Server SMTP").fill("smtp.example.com");
  await page.getByRole("button", { name: "Prova connessione" }).click();
  await expect(page.getByText("Accesso riuscito")).toHaveCount(2);
  await page.getByRole("button", { name: "Avanti" }).click();
  await page.getByLabel("Nome della casella").fill(o.name);
  await page.getByLabel("Scopo della casella").fill(`Casella di prova ${o.name}.`);
  if (o.operator) await page.getByRole("checkbox", { name: "Operatore Test" }).check();
  await page.getByRole("button", { name: "Crea casella" }).click();
  // not "nuova": the wizard's own address matched the old pattern, so nothing was awaited
  await expect(page).toHaveURL(/\/posta\/impostazioni\/caselle\/(?!nuova$)[^/]+$/, { timeout: 20_000 });
  // and the client navigation must finish rendering: a goto while it is still in flight aborts with
  // net::ERR_ABORTED
  await expect(page.getByRole("heading", { name: o.name, level: 2 })).toBeVisible({ timeout: 20_000 });
  await hydrated(page);
}

const composer = (page: Page) => page.getByRole("region", { name: /^Scrittura:/ });

async function writeNew(page: Page, o: { to: string; subject: string; body: string }) {
  await page.goto("/posta");
  await hydrated(page);
  await page.getByRole("button", { name: "Scrivi", exact: true }).click();
  const dock = composer(page);
  await expect(dock).toBeVisible();
  const to = dock.getByRole("combobox", { name: "A", exact: true });
  await to.fill(o.to);
  await to.press("Enter");
  await dock.getByLabel("Oggetto").fill(o.subject);
  await dock.getByLabel("Testo dell'email").fill(o.body);
  return dock;
}

const outboxSubjects = () => {
  try {
    return readdirSync(OUTBOX).map((f) => (JSON.parse(readFileSync(path.join(OUTBOX, f), "utf8")) as { subject: string }).subject);
  } catch {
    return [];
  }
};

test("l'amministratore collega le caselle e la posta arriva già smistata", async ({ page }) => {
  await login(page, ADMIN);
  await addMailbox(page, { email: "info@example.com", name: "Info" });
  await addMailbox(page, { email: "supporto@example.com", name: "Supporto", operator: true });

  await page.goto("/posta");
  await hydrated(page);
  const rail = page.getByRole("navigation", { name: "Caselle e viste" });
  await expect(rail.getByRole("link", { name: /Info/ })).toBeVisible();
  await expect(rail.getByRole("link", { name: /Supporto/ })).toBeVisible();
  const list = page.getByRole("grid", { name: "Tutte le caselle" });
  await expect(list.getByRole("link", { name: /Richiesta preventivo per il nuovo sito/ }).first()).toBeVisible({ timeout: 30_000 });
  await expect(list.getByRole("link", { name: /URGENTE: il sito non si apre più/ })).toBeVisible();
});

test("si legge una conversazione con l'analisi dell'assistente", async ({ page }) => {
  await login(page, ADMIN);
  await page.goto("/posta");
  await hydrated(page);
  await page.getByRole("link", { name: /Re: Richiesta preventivo per il nuovo sito/ }).first().click();
  await expect(page).toHaveURL(/\/posta\?m=/);
  await expect(page.getByRole("heading", { name: "Richiesta preventivo per il nuovo sito" })).toBeVisible();
  await expect(page.getByText("elenco-pagine.xlsx")).toBeVisible();
  // the canned assistant triages within its first rounds (30 s warm-up, then every 20 s)
  await expect(page.getByRole("region", { name: "Analisi dell'assistente" })).toBeVisible({ timeout: 90_000 });
});

test("una nuova email parte solo dopo «Approva e invia», e si può annullare", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, ADMIN);

  const kept = await writeNew(page, { to: "annullata@example.com", subject: "Da non inviare", body: "Ci ripenso." });
  await kept.getByRole("button", { name: /^Approva e invia/ }).click();
  await kept.getByRole("button", { name: "Annulla" }).click();
  await expect(kept.getByRole("button", { name: /^Approva e invia/ })).toBeVisible();
  await kept.getByRole("button", { name: "Chiudi" }).click();

  const dock = await writeNew(page, { to: "cliente@example.com", subject: "Conferma appuntamento", body: "Buongiorno,\nconfermo giovedì alle 15." });
  expect(outboxSubjects()).not.toContain("Conferma appuntamento");
  await dock.getByRole("button", { name: /^Approva e invia/ }).click();
  await expect(page.getByRole("status").filter({ hasText: /Inviata alle \d{1,2}:\d{2}/ })).toHaveCount(1, { timeout: 45_000 });
  expect(outboxSubjects()).toContain("Conferma appuntamento");
  expect(outboxSubjects()).not.toContain("Da non inviare");
});

test("una bozza lasciata a metà si ritrova in «Bozze e programmate»", async ({ page }) => {
  await login(page, ADMIN);
  const dock = await writeNew(page, { to: "mario.rossi@example.com", subject: "Bozza da finire", body: "Buongiorno,\nle scrivo per" });
  await dock.getByRole("button", { name: "Salva bozza" }).click();
  await expect(dock.getByRole("button", { name: "Salva bozza" })).toBeDisabled();
  await dock.getByRole("button", { name: "Chiudi" }).click();

  await page.goto("/posta/bozze");
  await hydrated(page);
  await expect(page.getByRole("button", { name: /Da non inviare/ })).toBeVisible();
  await page.getByRole("button", { name: /Bozza da finire/ }).click();
  await expect(composer(page).getByLabel("Oggetto")).toHaveValue("Bozza da finire");
});

test("la bozza dell'assistente si approva dalla scrivania", async ({ page }) => {
  test.setTimeout(150_000);
  await login(page, ADMIN);
  await page.goto("/posta/approvare");
  // automatic drafts follow the triage rounds
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("button", { name: /^Approva e invia/ })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 120_000, intervals: [5_000] });
  await expect(page.getByText("Bozza dell'assistente").first()).toBeVisible();
  await page.getByRole("button", { name: /^Approva e invia/ }).click();
  await expect(page.getByText(/Inviata alle|bozz[ae] da approvare|Nessuna bozza/).first()).toBeVisible({ timeout: 45_000 });
});

test("le iscrizioni elencano le newsletter ricevute", async ({ page }) => {
  await login(page, ADMIN);
  await page.goto("/posta/iscrizioni");
  await hydrated(page);
  await expect(page.getByRole("heading", { level: 1, name: "Iscrizioni" })).toBeVisible();
  await expect(page.getByText("Cloud Notizie")).toBeVisible();
  await expect(page.getByRole("button", { name: "Disiscrivi" }).first()).toBeVisible();
});

test("l'operatore vede solo le sue caselle e non le impostazioni", async ({ page }) => {
  await login(page, OPERATOR);
  await page.goto("/posta");
  await hydrated(page);
  const rail = page.getByRole("navigation", { name: "Caselle e viste" });
  await expect(rail.getByRole("link", { name: /Supporto/ })).toBeVisible();
  await expect(rail.getByRole("link", { name: /^Info/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Richiesta preventivo/ })).toHaveCount(0);

  await page.goto("/posta/impostazioni/caselle");
  await expect(page.getByRole("heading", { name: "Impostazioni della posta" })).toHaveCount(0);
});
