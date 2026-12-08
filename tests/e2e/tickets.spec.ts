import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, login, uid } from "./helpers";

/**
 * «Assistenza» end to end: the public form (with its proof-of-work), the confirmation mail read from
 * the outbox, the desk, the staff reply (sent by the Posta worker after the undo window), the portal
 * and the vote. Transports are all fake (`MAIL_TRANSPORT=outbox`, `MAIL_IMAP_TRANSPORT=fake`,
 * `TICKET_DNS=fake`). The tests share one ticket, so they run in order.
 */
test.describe.configure({ mode: "serial" });
test.skip(({ isMobile }) => isMobile, "flusso desktop");

const OUTBOX = path.resolve(process.cwd(), ".e2e-data", "outbox");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const SUPPORT = "supporto@example.com";

type Mail = { to: string[] | string; subject: string; text: string; headers?: Record<string, string> };

function outbox(): Mail[] {
  try {
    return readdirSync(OUTBOX)
      .sort()
      .map((f) => JSON.parse(readFileSync(path.join(OUTBOX, f), "utf8")) as Mail);
  } catch {
    return [];
  }
}

const mailsTo = (address: string) => outbox().filter((m) => [m.to].flat().some((t) => t.toLowerCase().includes(address)));

async function hydrated(page: Page) {
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

/** `goto` that survives the abort caused by a client-side navigation still running on the previous page. */
async function open(page: Page, url: string) {
  await expect(async () => {
    await page.goto(url);
  }).toPass({ timeout: 20_000 });
}

async function reactReady(page: Page) {
  await page.waitForFunction(() => Object.keys(document.body).some((k) => k.startsWith("__reactFiber")), null, { timeout: 30_000 });
}

async function axeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.impact} ${v.id}: ${v.help}\n${v.nodes.map((n) => `    ${n.target.join(" ")}\n      ${n.html.slice(0, 200)}`).join("\n")}`);
}

/** Scans the current page in light then dark theme. */
async function checkAxe(page: Page, name: string) {
  await reactReady(page);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  expect.soft(await axeViolations(page), `${name} (light)`).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  expect.soft(await axeViolations(page), `${name} (dark)`).toEqual([]);
  await page.emulateMedia({ colorScheme: "light" });
}

async function noHorizontalScroll(page: Page, name: string) {
  await reactReady(page);
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(extra, `${name} at 360 px`).toBeLessThanOrEqual(0);
}

const customerEmail = `cliente-${uid().toLowerCase()}@example.com`;
const subject = `Il sito non si apre ${uid()}`;
let portalPath = "";
let code = "";

test("l'amministratore collega la casella e attiva l'assistenza", async ({ page }) => {
  await login(page, ADMIN);
  // The mailbox may exist already (posta.spec creates the same one).
  await open(page, "/posta/impostazioni/caselle");
  await reactReady(page);
  if ((await page.getByText(SUPPORT).count()) === 0) {
    await page.goto("/posta/impostazioni/caselle/nuova");
    await hydrated(page);
    await page.getByLabel("Indirizzo email").fill(SUPPORT);
    await page.getByLabel("Password").fill("password-di-prova");
    await page.getByRole("button", { name: "Avanti" }).click();
    await page.getByLabel("Server IMAP").fill("imap.example.com");
    await page.getByLabel("Server SMTP").fill("smtp.example.com");
    await page.getByRole("button", { name: "Prova connessione" }).click();
    await expect(page.getByText("Accesso riuscito")).toHaveCount(2);
    await page.getByRole("button", { name: "Avanti" }).click();
    await page.getByLabel("Nome della casella").fill("Supporto");
    await page.getByLabel("Scopo della casella").fill("Assistenza ai clienti.");
    await page.getByRole("button", { name: "Crea casella" }).click();
    await expect(page).toHaveURL(/\/posta\/impostazioni\/caselle\/[^/]+$/, { timeout: 20_000 });
  }

  await open(page, "/impostazioni/assistenza");
  await reactReady(page);
  const enabled = page.getByRole("switch", { name: "Assistenza attiva" });
  await expect(enabled).toBeEnabled({ timeout: 30_000 });
  await page.getByRole("combobox", { name: "Casella di supporto" }).click();
  await page.getByRole("option", { name: /Supporto/ }).first().click();
  await enabled.click();
  await page.getByRole("button", { name: "Salva" }).click();
  await expect(page.getByText("Impostazioni salvate").first()).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(page.getByRole("switch", { name: "Assistenza attiva" })).toBeChecked();
});

test("intestazioni e robots.txt: il dominio non si indicizza", async ({ request }) => {
  for (const url of ["/login", "/tickets"]) {
    const r = await request.get(url);
    expect(r.headers()["x-robots-tag"], url).toMatch(/noindex/);
  }
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toMatch(/User-Agent: \*/i);
  expect(robots).toMatch(/Disallow: \//);
  const page = await request.get("/tickets");
  expect(page.headers()["cache-control"]).toMatch(/no-store/);
});

test("il cliente apre una richiesta dal modulo pubblico e la conferma dal link ricevuto", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.goto("/tickets");
  await reactReady(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.getByLabel("Nome e cognome").fill("Maria Bianchi");
  await page.getByRole("textbox", { name: "Email" }).fill(customerEmail);
  await page.getByRole("radio").first().check();
  await page.getByLabel("Oggetto").fill(subject);
  await page.getByLabel("Descrizione").fill("Da stamattina la pagina principale mostra un errore e non riesco a lavorare.");
  await page.getByRole("checkbox", { name: /informativa/ }).check();
  const submit = page.getByRole("button", { name: "Invia la richiesta" });
  await expect(submit).toBeEnabled({ timeout: 60_000 }); // the proof-of-work is solved in the background
  await submit.click();
  await expect(page.getByTestId("ticket-sent")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("ticket-sent")).not.toContainText(customerEmail); // the address is masked

  await expect.poll(() => mailsTo(customerEmail).length, { timeout: 30_000 }).toBeGreaterThan(0);
  const confirm = mailsTo(customerEmail).find((m) => /Confermi la sua richiesta/.test(m.subject))!;
  expect(confirm).toBeTruthy();
  const link = confirm.text.match(/https?:\/\/[^\s]+\/tickets\/[A-Za-z0-9_-]+/)?.[0];
  expect(link, "confirmation link in the email").toBeTruthy();
  portalPath = new URL(link!).pathname;

  await page.goto(portalPath);
  await page.getByTestId("portal-confirm").click();
  await expect(page.getByTestId("portal-status")).not.toHaveText(/conferma/i, { timeout: 20_000 });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(subject);
  await expect(page.getByTestId("portal-confirm")).toHaveCount(0);
  code = (await page.locator("p.font-mono").first().textContent())!.trim();
  expect(code).toMatch(/^T-\d+/);

  // the portal is accessible and fits a phone
  await checkAxe(page, "portale");
  await page.setViewportSize({ width: 360, height: 740 });
  await noHorizontalScroll(page, "portale");
  await context.close();
});

test("il modulo pubblico è accessibile e sta in 360 px", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.goto("/tickets");
  await checkAxe(page, "/tickets");
  await page.setViewportSize({ width: 360, height: 740 });
  await noHorizontalScroll(page, "/tickets");
  await context.close();
});

test("lo staff trova la richiesta in /assistenza e risponde", async ({ page }) => {
  await login(page, ADMIN);
  await page.goto("/assistenza");
  await reactReady(page);
  await expect(page.getByRole("link", { name: new RegExp(subject) })).toBeVisible({ timeout: 30_000 });
  await checkAxe(page, "scrivania: elenco");

  await page.getByRole("link", { name: new RegExp(subject) }).first().click();
  await expect(page).toHaveURL(/\/assistenza\/T-\d+/);
  await expect(page.getByRole("textbox", { name: "Oggetto" })).toHaveValue(subject);
  await expect(page.getByText("Da stamattina la pagina principale").first()).toBeVisible();

  const text = page.getByRole("textbox", { name: "Testo della risposta" });
  await expect(text).toBeEditable({ timeout: 30_000 });
  await text.fill("Buongiorno Maria, stiamo controllando il sito e La aggiorniamo a breve.");
  const send = page.getByRole("button", { name: "Invia", exact: true });
  await expect(send).toBeEnabled();
  // «Invia» fades in from disabled:opacity-50 (transition-all): scanning mid-fade fails color-contrast
  await expect.poll(() => send.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  await checkAxe(page, "scrivania: richiesta");
  await send.click();
  await expect(page.getByText("Risposta in invio").first()).toBeVisible({ timeout: 20_000 });

  // after the undo window the Posta worker sends it, with the ticket tag in the subject
  await expect
    .poll(() => mailsTo(customerEmail).some((m) => m.subject.includes(`[${code}]`) && m.text.includes("stiamo controllando il sito")), { timeout: 60_000 })
    .toBe(true);
  const reply = mailsTo(customerEmail).find((m) => m.text.includes("stiamo controllando il sito"))!;
  expect(reply.text).toContain(portalPath); // the portal link is the footer of every reply

  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/assistenza");
  await noHorizontalScroll(page, "scrivania");
  await page.goto(`/assistenza/${code}`);
  await noHorizontalScroll(page, "richiesta");
});

test("il cliente risponde dal portale, risolve e vota", async ({ browser, baseURL, page }) => {
  const context = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const customer = await context.newPage();
  await customer.goto(portalPath);
  await expect(customer.getByText("stiamo controllando il sito").first()).toBeVisible();
  await customer.getByLabel("Scriva un messaggio").fill("Grazie, ora il sito si apre ma è lentissimo.");
  await customer.getByTestId("portal-reply-send").click();
  await expect(customer.getByText("ora il sito si apre ma è lentissimo").first()).toBeVisible({ timeout: 20_000 });

  // the desk shows the customer's message
  await login(page, ADMIN);
  await page.goto(`/assistenza/${code}`);
  await expect(page.getByText("ora il sito si apre ma è lentissimo").first()).toBeVisible({ timeout: 20_000 });

  await customer.reload();
  await customer.getByTestId("portal-resolve").click();
  await expect(customer.getByTestId("portal-csat")).toBeVisible({ timeout: 20_000 });
  await customer.getByTestId("portal-csat").locator("label").nth(4).click();
  await customer.getByLabel("Un commento").fill("Risposta rapida e gentile.");
  await customer.getByTestId("portal-csat-send").click();
  await expect(customer.getByTestId("portal-csat-done")).toContainText("5 su 5", { timeout: 20_000 });
  await context.close();

  await page.reload();
  await expect(page.getByText("Risposta rapida e gentile").first()).toBeVisible({ timeout: 20_000 });
});
