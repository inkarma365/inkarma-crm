import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, test, type Page } from "@playwright/test";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, login } from "./helpers";

const expect = baseExpect.configure({ timeout: 15_000 });
const PORT = process.env.E2E_PORT || "3100";

async function hydrated(page: Page) {
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

test("the login page links to the public /health page, which needs no session", async ({ page }) => {
  await page.goto("/login");
  const link = page.getByRole("link", { name: "health", exact: true });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/health$/);
  await expect(page.getByRole("heading", { level: 1, name: "Stato dei servizi inKarma" })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

  const api = await page.request.get("/api/health/status");
  expect(api.status()).toBe(200);
  expect(api.headers()["cache-control"]).toBe("no-store");
  expect(await api.json()).toMatchObject({ targets: expect.any(Array) });
  expect((await page.request.get("/api/healthz")).status()).toBe(200); // liveness route unchanged
});

test("an admin adds a server, tries it with «Prova ora» and sees it on /health", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await login(page, ADMIN);
  await page.goto("/impostazioni/stato-server");
  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Server controllati" })).toBeVisible();

  await page.getByRole("button", { name: "Aggiungi server" }).click();
  await page.getByLabel("Nome pubblico").fill("Server di prova");
  const section = page.getByRole("region", { name: "Server di prova" }); // the region is named after the label
  await section.getByLabel("Indirizzo del server").fill("127.0.0.1");
  // replace the default web check by a TCP check on the port the e2e server listens on
  await section.getByLabel("Tipo").selectOption("tcp");
  await section.getByLabel("Nome del controllo").fill("App");
  await section.getByLabel("Porta", { exact: true }).fill(PORT);
  await section.getByLabel(/Connessione cifrata/).uncheck();
  await section.getByRole("button", { name: "Prova ora" }).click();
  const result = page.getByTestId(/^health-result-/);
  await expect(result).toBeVisible();
  await expect(result).toContainText("App");
  await expect(result).toContainText("ok");
  await expect(result).not.toContainText("non riuscito");

  // a closed port is reported as failed
  await section.getByLabel("Porta", { exact: true }).fill("1");
  await section.getByRole("button", { name: "Prova ora" }).click();
  await expect(result).toContainText("non riuscito");
  await section.getByLabel("Porta", { exact: true }).fill(PORT);

  const save = page.getByRole("button", { name: "Salva", exact: true });
  await save.click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Impostazioni salvate" })).toBeVisible();

  // public page, no session: the card exists, nothing was checked yet (the worker is off)
  const anonContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const anon = await anonContext.newPage();
  await anon.goto("/health");
  await expect(anon.getByRole("heading", { level: 3, name: "Server di prova" })).toBeVisible();
  await expect(anon.getByText("Nessun dato").first()).toBeVisible();

  // two stored rounds (the worker is off): one ok, one failed, with a secret-looking detail
  const db = new DatabaseSync(path.resolve(process.cwd(), E2E_DATA_DIR, "crm.sqlite"));
  db.exec("PRAGMA busy_timeout = 5000");
  const stored = JSON.parse((db.prepare("select value from setting where key = 'health'").get() as { value: string }).value);
  const { id: targetId, checks } = stored.targets[0] as { id: string; checks: { id: string }[] };
  const insert = db.prepare("insert into health_check (id, targetId, checkKey, at, ok, latencyMs, detail, certDaysLeft) values (?, ?, ?, ?, ?, ?, ?, ?)");
  const now = Date.now();
  insert.run("e2e-1", targetId, checks[0].id, now - 20 * 60_000, 0, null, "SECRET-DETAIL 203.0.113.9", null);
  insert.run("e2e-2", targetId, checks[0].id, now - 60_000, 1, 12, "ok SECRET-DETAIL", 40);
  db.close();
  // the public data is memoised for 10 s: reload until the new rows show up
  await expect(async () => {
    await anon.reload();
    await expect(anon.getByText("Tutti i servizi funzionano")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect(anon.getByText("Operativo", { exact: true }).first()).toBeVisible();
  await expect(anon.getByRole("img", { name: /^Ultime 24 ore di Server di prova: / })).toBeAttached();
  await expect(anon.getByText("Incidenti degli ultimi 7 giorni")).toBeVisible();
  await expect(anon.getByText(/Ultimo controllo alle \d\d:\d\d/)).toBeVisible();
  // neither the admin-only detail nor the IP-literal host reaches the public page or JSON
  const publicHtml = await anon.content();
  const publicJson = JSON.stringify(await (await anon.request.get("/api/health/status")).json());
  for (const leak of ["SECRET-DETAIL", "127.0.0.1", "203.0.113.9"]) {
    expect(publicHtml).not.toContain(leak);
    expect(publicJson).not.toContain(leak);
  }
  for (const scheme of ["light", "dark"] as const) {
    await anon.emulateMedia({ colorScheme: scheme });
    const { violations } = await new AxeBuilder({ page: anon }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "best-practice"]).analyze();
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help}`), scheme).toEqual([]);
  }
  await anonContext.close();

  // the admin sees the technical details on /health, the public never does
  await page.goto("/health");
  await page.getByText("Dettagli tecnici (solo amministratori)").click();
  await expect(page.getByText("ok SECRET-DETAIL")).toBeVisible();
  await page.goto("/impostazioni/stato-server");
  await hydrated(page);

  // clean up: no server left for the other specs
  await page.getByRole("button", { name: "Elimina Server di prova" }).click();
  await save.click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Impostazioni salvate" }).first()).toBeVisible();
});

test("/health is styled: no undefined classes, and the page root has the dark and light backgrounds", async ({ page }) => {
  await page.goto("/health");
  await expect(page.getByRole("heading", { level: 1, name: "Stato dei servizi inKarma" })).toBeVisible();
  // a CSS Module that went through the global-CSS rule exports nothing: class="undefined"
  await expect(page.locator('[class*="undefined"]')).toHaveCount(0);
  const root = page.getByTestId("health-root");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveCSS("background-color", "rgb(9, 9, 11)");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveCSS("background-color", "rgb(240, 240, 246)");
});

test("«Prova ora» discards its answer when the server was edited while the probe ran", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, ADMIN);
  await page.goto("/impostazioni/stato-server");
  await hydrated(page);
  await page.getByRole("button", { name: "Aggiungi server" }).click();
  await page.getByLabel("Nome pubblico").fill("Server mutevole");
  const section = page.getByRole("region", { name: "Server mutevole" });
  await section.getByLabel("Indirizzo del server").fill("127.0.0.1");
  await section.getByLabel("Tipo").selectOption("tcp");
  await section.getByLabel("Nome del controllo").fill("App");
  await section.getByLabel("Porta", { exact: true }).fill(PORT);
  await section.getByLabel(/Connessione cifrata/).uncheck();

  // hold the server action's answer back so the edit happens while the probe is in flight
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/impostazioni/stato-server", async (route) => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) await gate;
    await route.continue();
  });
  await section.getByRole("button", { name: "Prova ora" }).click();
  await section.getByLabel("Porta", { exact: true }).fill("1");
  release();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Il server è cambiato durante la prova" })).toBeVisible();
  await expect(page.getByTestId(/^health-result-/)).toHaveCount(0);
});
