import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { readPdf } from "../helpers/pdf-text";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, createJobViaIntake, login, uid, type Created } from "./helpers";

/** Draws a signature-like zig-zag over the canvas with the mouse. */
async function draw(page: Page, canvas: Locator) {
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  const y0 = box.y + box.height * 0.55;
  await page.mouse.move(box.x + box.width * 0.1, y0);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(box.x + box.width * (0.1 + i * 0.065), y0 + (i % 2 ? -1 : 1) * box.height * 0.22, { steps: 4 });
  }
  await page.mouse.up();
}

async function openJob(page: Page, job: Created, query = "") {
  await page.goto(job.url + query);
  // not getByRole: with ?firma=1 the dialog may open (hydration) first, and a Radix modal hides the
  // rest of the page from the accessibility tree (aria-hidden), so the h1 has no role match then
  await expect(page.locator("h1", { hasText: job.title })).toBeVisible();
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

const card = (page: Page) => page.getByRole("region", { name: "Firma scheda progetto" });

/** An operator in a separate browser context (the test's own `page` is the logged-out customer). */
async function operator(browser: Browser): Promise<Page> {
  const op = await browser.newPage();
  await login(op, ADMIN);
  return op;
}

test("on-screen signature from ?firma=1: project sheet PDF and card show the signer", async ({ page }) => {
  test.slow();
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);
  const name = `Mario Firma ${uid().slice(-4)}`;

  await openJob(page, job, "?firma=1");
  const dialog = page.getByRole("dialog", { name: "Firma del cliente" });
  await expect(dialog).toBeVisible();
  await expect(page).not.toHaveURL(/firma=1/); // stripped (replaceState)

  const confirm = dialog.getByRole("button", { name: "Conferma" });
  const clear = dialog.getByRole("button", { name: "Cancella" });
  await expect(confirm).toBeDisabled();
  await expect(clear).toBeDisabled();
  await dialog.getByLabel("Nome e cognome del firmatario").fill(name);

  const canvas = dialog.getByRole("img", { name: /Riquadro della firma/ });
  await draw(page, canvas);
  await expect(clear).toBeEnabled();
  await clear.click();
  await expect(confirm).toBeDisabled();
  await draw(page, canvas);
  await expect(confirm).toBeEnabled();
  // a rotation-like resize and back keeps the drawing (rescaled, not collapsed)
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: vp.height, height: vp.width });
  await page.setViewportSize(vp);
  await expect(confirm).toBeEnabled();
  await confirm.click();

  await expect(dialog.getByText("Scheda progetto firmata", { exact: true })).toBeVisible();
  const print = dialog.getByRole("link", { name: "Stampa scheda firmata" });
  await expect(print).toHaveAttribute("target", "_blank");
  const sheet = await page.request.get((await print.getAttribute("href"))!);
  expect(sheet.status()).toBe(200);
  expect(sheet.headers()["content-type"]).toBe("application/pdf");
  const pdf = readPdf(Buffer.from(await sheet.body()));
  expect(pdf.flat).toContain(name);
  await expect(dialog.getByRole("button", { name: "Invia scheda firmata via email" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Chiudi" }).first().click();
  await expect(dialog).toBeHidden();

  await expect(card(page)).toContainText(`Firmata su schermo da ${name}`);
  // the stored image is the trimmed, scaled export: a few KB, far below the 300 KB limit
  const img = card(page).getByRole("img", { name: `Firma di ${name}` });
  const file = await page.request.get((await img.getAttribute("src"))!);
  expect(file.headers()["content-type"]).toBe("image/png");
  const png = await file.body();
  expect(png.length).toBeLessThan(100 * 1024);
  expect(png.readUInt32BE(16)).toBeGreaterThan(120); // IHDR width: the whole stroke, not a dot

  // reload: no dialog (the parameter is gone)
  await page.reload();
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("remote link: the customer signs logged out; a second visit says it is already signed", async ({ page, browser }) => {
  test.slow();
  const op = await operator(browser);
  const job = await createJobViaIntake(op);
  await openJob(op, job);
  await card(op).getByRole("button", { name: "Invia link per firmare" }).click();
  const dialog = op.getByRole("dialog", { name: "Invia link per firmare" });
  await dialog.getByRole("button", { name: "Crea e invia link" }).click();
  await expect(dialog).toContainText(`Email inviata a ${job.email}`);
  const link = await dialog.getByLabel("Link per la firma").inputValue();
  expect(link).toMatch(/\/firma\/[\w-]{43}$/);
  await expect(dialog.getByRole("link", { name: "Invia su WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/39/);
  await dialog.getByRole("button", { name: "Chiudi" }).first().click();
  await expect(op.getByText(/Link per la firma inviato a/).first()).toBeVisible();

  // the email carries the same link and the project sheet
  const outbox = path.resolve(process.cwd(), E2E_DATA_DIR, "outbox");
  const mail = readdirSync(outbox)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(path.join(outbox, f), "utf8")) as { to: string; subject: string; text: string; attachments: { filename: string }[] })
    .find((m) => m.to === job.email && m.subject.startsWith("Firma la scheda progetto"))!;
  expect(mail.text).toContain(link);
  expect(mail.attachments).toEqual([expect.objectContaining({ filename: `${job.code}-scheda-progetto.pdf` })]);

  // customer, no session
  const linkPath = new URL(link).pathname;
  const res = await page.goto(linkPath);
  expect(res!.status()).toBe(200);
  expect(res!.headers()["referrer-policy"]).toBe("no-referrer");
  expect(res!.headers()["x-robots-tag"]).toContain("noindex");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(job.title);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(job.code);
  await expect(page.getByRole("region", { name: "Condizioni di servizio" })).toContainText("due giri di revisione");
  // public page rule: no contacts nor the internal brief in the HTML or in the RSC payload
  await expect(page.getByText(job.brief)).toHaveCount(0);
  const forbidden = [job.email, "1234567", job.brief];
  const html = await page.content();
  const raw = await (await page.request.get(linkPath)).text();
  const rsc = await (await page.request.get(linkPath, { headers: { RSC: "1" } })).text();
  expect(rsc).toContain(job.code); // it is the flight payload of this page
  for (const body of [html, raw, rsc]) for (const secret of forbidden) expect(body).not.toContain(secret);
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });

  const submit = page.getByRole("button", { name: "Firma la scheda progetto" });
  await expect(submit).toBeDisabled();
  await page.getByLabel("Nome e cognome").fill("Giulia Verdi");
  await draw(page, page.getByRole("img", { name: /Riquadro della firma/ }));
  await submit.click();
  await expect(page.getByRole("status")).toContainText("Grazie, la scheda progetto è firmata");

  await page.reload();
  await expect(page.getByRole("heading", { name: "Scheda progetto già firmata" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Firma la scheda progetto" })).toHaveCount(0);

  await openJob(op, job);
  await expect(card(op)).toContainText("Firmata online da Giulia Verdi");
  await op.close();

  const nf = await page.goto(`/firma/${"x".repeat(43)}`);
  expect(nf!.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Link non valido" })).toBeVisible();
});

test("paper signature with a scan; re-signing on screen asks to replace it and archives it", async ({ page }) => {
  test.slow();
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);
  await openJob(page, job);

  await card(page).getByRole("button", { name: "Firmata su carta" }).click();
  const paper = page.getByRole("dialog", { name: "Firmata su carta" });
  await paper.getByLabel("Allega la scansione").setInputFiles(path.resolve("tests/e2e/fixtures/disco.jpg"));
  await expect(paper).toContainText("disco.jpg");
  await paper.getByRole("button", { name: "Conferma firma su carta" }).click();
  await expect(paper).toBeHidden();
  await expect(card(page)).toContainText("Firmata su carta");
  const scan = card(page).getByRole("link", { name: "Vedi scansione" });
  const file = await page.request.get((await scan.getAttribute("href"))!);
  expect(file.status()).toBe(200);
  expect(file.headers()["content-type"]).toMatch(/^image\//);

  await card(page).getByRole("button", { name: "Firma su schermo" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("verrà sostituita");
  await ask.getByRole("button", { name: "Sostituisci la firma" }).click();
  const dialog = page.getByRole("dialog", { name: "Firma del cliente" });
  await dialog.getByLabel("Nome e cognome del firmatario").fill("Luca Bianchi");
  await draw(page, dialog.getByRole("img", { name: /Riquadro della firma/ }));
  await dialog.getByRole("button", { name: "Conferma" }).click();
  await expect(dialog.getByText("Scheda progetto firmata", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Chiudi" }).first().click();
  await expect(card(page)).toContainText("Firmata su schermo da Luca Bianchi");
  await expect(page.getByText(/Firma precedente sostituita: firmata su carta/)).toBeVisible();
});
