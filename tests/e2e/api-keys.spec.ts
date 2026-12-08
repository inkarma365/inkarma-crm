import { expect as baseExpect, test } from "@playwright/test";
import { ADMIN, login, OPERATOR, uid } from "./helpers";

// server actions revalidate the page; on a loaded machine the refresh can take a few seconds
const expect = baseExpect.configure({ timeout: 15_000 });

test.skip(({ isMobile }) => isMobile, "flusso desktop");

test("operator gets 403 on the API admin page and its CSV export", async ({ page }) => {
  await login(page, OPERATOR);
  for (const p of ["/impostazioni/api", "/impostazioni/api/registro"]) {
    const res = await page.goto(p);
    expect(res?.status(), p).toBe(403);
  }
  const csv = await page.request.get("/impostazioni/api/registro/export");
  expect(csv.status()).toBe(403);
});

test("admin creates a service account and a key, the key works on /api/v1/me, revoked it gets 401", async ({ page, request }) => {
  test.setTimeout(180_000);
  const name = `Agente e2e ${uid()}`;
  await login(page, ADMIN); // a fresh login: writes need a session younger than 15 minutes
  await page.goto("/impostazioni/api");

  // kill switch: the API answers 503 until it is switched on
  const sw = page.getByRole("switch", { name: "API esterna attiva" });
  await expect(sw).toBeEnabled({ timeout: 30_000 });
  if ((await sw.getAttribute("aria-checked")) !== "true") await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "API esterna attiva" })).toBeVisible();

  // service account
  await page.getByRole("button", { name: "Nuovo account" }).click();
  await page.getByLabel("Nome").fill(name);
  await page.getByRole("button", { name: "Crea account" }).click();
  await expect(page.getByTestId("service-account").filter({ hasText: name })).toBeVisible();

  // key: the secret is shown once, in the dialog
  await page.getByRole("button", { name: "Nuova chiave" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nome", { exact: true }).fill("Chiave e2e");
  await dialog.getByLabel("Account di servizio").selectOption({ label: name });
  await dialog.getByRole("button", { name: "Crea chiave" }).click();
  const secret = dialog.getByTestId("new-api-key");
  await expect(secret).toBeVisible();
  const plaintext = await secret.inputValue();
  const parts = /^inkcrm_([a-z2-7]{12})_([A-Za-z0-9_-]{43})$/.exec(plaintext);
  expect(parts, "key format").not.toBeNull();
  const [, keyId, secretPart] = parts!;
  await dialog.getByRole("button", { name: "Ho copiato la chiave" }).click();
  await expect(dialog).toBeHidden();

  const row = page.getByTestId("api-key").filter({ hasText: "Chiave e2e" });
  await expect(row).toContainText("Sola lettura");
  await expect(row).toContainText(keyId); // keyId only, never the secret
  await expect(row).not.toContainText(secretPart);

  // the key works (no cookie: a clean request context)
  const me = await request.get("/api/v1/me", { headers: { Authorization: `Bearer ${plaintext}` } });
  expect(me.status()).toBe(200);
  const body = await me.json();
  expect(body.key.name).toBe("Chiave e2e");
  expect(body.account.name).toBe(name);
  expect(body.scopes).toContain("customers:read");
  expect(body.scopes).not.toContain("mail:read");
  expect((await request.get("/api/v1/me")).status()).toBe(401);

  // revoke with confirmation
  await row.getByRole("button", { name: "Azioni per Chiave e2e" }).click();
  await page.getByRole("menuitem", { name: "Revoca" }).click();
  await page.getByRole("button", { name: "Revoca la chiave" }).click();
  await expect(row.getByTestId("api-key-status")).toHaveText("Revocata");

  const after = await request.get("/api/v1/me", { headers: { Authorization: `Bearer ${plaintext}` } });
  expect(after.status()).toBe(401);

  // the audit log lists the successful call, and the CSV export is admin only
  await page.goto("/impostazioni/api/registro");
  await expect(page.getByRole("cell", { name: /me/ }).first()).toBeVisible();
  const csv = await page.request.get("/impostazioni/api/registro/export");
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(await csv.text()).toContain("Chiave e2e");
});
