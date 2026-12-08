import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect as baseExpect, test } from "@playwright/test";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, createJobViaIntake, login, uid } from "./helpers";

// server actions revalidate the page; on a loaded machine the refresh can take a few seconds
const expect = baseExpect.configure({ timeout: 15_000 });

test.skip(({ isMobile }) => isMobile, "flusso desktop");

type Mail = { to: string; subject: string; text: string };

function mailsFor(email: string): Mail[] {
  const outbox = path.resolve(process.cwd(), E2E_DATA_DIR, "outbox");
  let files: string[] = [];
  try {
    files = readdirSync(outbox).filter((x) => x.endsWith(".json"));
  } catch {
    return [];
  }
  return files.map((f) => JSON.parse(readFileSync(path.join(outbox, f), "utf8")) as Mail).filter((m) => m.to === email);
}

test("an agent's quote request sends nothing until a person approves it", async ({ page, request }) => {
  test.setTimeout(240_000);
  await login(page, ADMIN); // a fresh login: writes need a session younger than 15 minutes
  const job = await createJobViaIntake(page);
  const jobId = job.url.split("/").pop()!;

  // API on, service account, key with jobs:notify
  const name = `Agente approvazioni ${uid()}`;
  await page.goto("/impostazioni/api");
  const sw = page.getByRole("switch", { name: "API esterna attiva" });
  await expect(sw).toBeEnabled({ timeout: 30_000 });
  if ((await sw.getAttribute("aria-checked")) !== "true") await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Nuovo account" }).click();
  await page.getByLabel("Nome").fill(name);
  await page.getByRole("button", { name: "Crea account" }).click();
  await expect(page.getByTestId("service-account").filter({ hasText: name })).toBeVisible();
  await page.getByRole("button", { name: "Nuova chiave" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nome", { exact: true }).fill("Chiave approvazioni");
  await dialog.getByLabel("Account di servizio").selectOption({ label: name });
  await dialog.getByRole("checkbox", { name: /jobs:notify/ }).click();
  await dialog.getByRole("button", { name: "Crea chiave" }).click();
  const secret = dialog.getByTestId("new-api-key");
  await expect(secret).toBeVisible();
  const plaintext = await secret.inputValue();
  await dialog.getByRole("button", { name: "Ho copiato la chiave" }).click();

  // the agent asks to send the quote: 202, and nothing reaches the customer
  const body = JSON.stringify({ kind: "quote", amountCents: 25000, description: "Realizzazione del sito con catalogo" });
  const res = await request.post(`/api/v1/jobs/${jobId}/notify-requests`, {
    headers: {
      Authorization: `Bearer ${plaintext}`,
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(body)),
      "Idempotency-Key": `e2e-${uid()}`,
    },
    data: body,
  });
  expect(res.status()).toBe(202);
  expect((await res.json()).action.status).toBe("pending");
  expect(mailsFor(job.email)).toEqual([]);

  // the person sees it and approves
  await page.goto("/approvazioni");
  const card = page.getByTestId("approval").filter({ hasText: job.code });
  await expect(card).toBeVisible();
  await expect(card.getByTestId("approval-status")).toContainText("Da approvare");
  await card.getByRole("button", { name: "Approva e invia" }).click();
  await expect(card.getByTestId("approval-status")).not.toContainText("Da approvare");

  // only now the email goes out
  await expect.poll(() => mailsFor(job.email).some((m) => m.subject.includes(job.code) && /\/preventivo-/.test(m.text))).toBe(true);
});
