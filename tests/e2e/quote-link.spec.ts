import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, createJobViaIntake, login, type Created } from "./helpers";

type Mail = { to: string; subject: string; text: string; attachments?: { filename: string; size: number }[] };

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

async function sendQuote(op: Page, job: Created) {
  await openJob(op, job);
  const card = op.getByRole("region", { name: "Proposta" });
  await card.getByRole("button", { name: /^(Invia|Aggiorna) proposta$/ }).click();
  const dialog = op.getByRole("dialog");
  await dialog.getByLabel("Importo").fill("250,00");
  await dialog.getByLabel("Descrizione").fill("Realizzazione del sito con catalogo");
  await dialog.getByTestId("quote-how-pdf").click(); // link + attached PDF
  await dialog.getByRole("button", { name: "Invia proposta" }).click();
  await expect(dialog).toBeHidden();
  await expect(op.getByTestId("job-status")).toHaveText("Proposta inviata");
}

async function quoteMail(job: Created): Promise<Mail> {
  const outbox = path.resolve(process.cwd(), E2E_DATA_DIR, "outbox");
  let found: Mail | null = null;
  await expect
    .poll(() => {
      for (const f of readdirSync(outbox).filter((x) => x.endsWith(".json"))) {
        const m = JSON.parse(readFileSync(path.join(outbox, f), "utf8")) as Mail;
        if (m.to === job.email && m.subject.includes(job.code) && /\/preventivo-/.test(m.text)) found = m;
      }
      return found !== null;
    })
    .toBe(true);
  return found!;
}

test("quote link: email, open tracking, staff ignored, approval", async ({ page, browser }) => {
  test.slow();
  const op = await operator(browser);
  const job = await createJobViaIntake(op);
  await sendQuote(op, job);

  const mail = await quoteMail(job);
  expect(mail.attachments?.some((a) => /^Preventivo-.*\.pdf$/.test(a.filename) && a.size > 1000)).toBe(true);
  const link = new URL(mail.text.match(/https?:\/\/\S+\/preventivo-[a-z0-9]+/)![0]).pathname;

  // the operator card starts as "not opened"
  await openJob(op, job);
  await expect(op.getByTestId("quote-open-state")).toContainText("Non ancora aperto");

  // staff opening the link (own session) is not a customer open
  const staff = await op.goto(link);
  expect(staff!.status()).toBe(200);
  await expect(op.getByTestId("quote-paper")).toBeVisible();
  await op.waitForTimeout(2500); // past the 1.5 s beacon delay
  await openJob(op, job);
  await expect(op.getByTestId("quote-open-state")).toContainText("Non ancora aperto");

  // the customer (no session) opens it: the beacon fires after 1.5 s of visibility
  const res = await page.goto(link);
  expect(res!.status()).toBe(200);
  expect(res!.headers()["x-robots-tag"]).toContain("noindex");
  await expect(page.getByTestId("quote-paper")).toBeVisible();
  // private customer (default kind): the gross is highlighted, the VAT breakdown sits below
  await expect(page.getByTestId("quote-amount")).toContainText(/305,00\s€/);
  await expect(page.getByTestId("quote-amount")).toContainText("IVA inclusa");
  await expect(page.getByTestId("quote-rows")).toContainText(/Imponibile\s*250,00\s€/);
  await expect(page.getByTestId("quote-rows")).toContainText("IVA 22%");
  await expect(page.getByTestId("tracking-note")).toContainText("registriamo quando apre questa pagina");
  const pdf = await page.request.get(`${link}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  await expect
    .poll(
      async () => {
        await openJob(op, job);
        return (await op.getByTestId("quote-open-state").textContent()) ?? "";
      },
      { timeout: 20_000 },
    )
    .toMatch(/^Aperto il/);

  // approve from the link
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  await page.getByLabel("Nome e cognome").fill("Mario Rossi");
  await page.getByRole("button", { name: "Approvo la proposta", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Sì, approvo" }).click();
  await expect(page.getByText("Grazie, abbiamo registrato la sua approvazione")).toBeVisible();

  await openJob(op, job);
  await expect(op.getByTestId("job-status")).toHaveText("Approvato");
  await op.close();
});
