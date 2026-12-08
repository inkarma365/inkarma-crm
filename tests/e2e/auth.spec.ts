import { expect, test } from "@playwright/test";
import { ADMIN, OPERATOR, login } from "./helpers";

test("redirects to login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("logs in", async ({ page }) => {
  const urls: string[] = [];
  page.on("framenavigated", (f) => urls.push(f.url()));
  await page.goto("/login");
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill(ADMIN.password);
  const submit = page.getByRole("button", { name: "Accedi" });
  await expect(submit).toBeEnabled({ timeout: 30_000 }); // enabled only once the form is hydrated
  await submit.click();
  await expect(page).toHaveURL(/\/$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Oggi" })).toBeVisible();
  expect(urls.filter((u) => /password=|email=/.test(u))).toEqual([]);
});

test("wrong password shows error", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill("sbagliata-123");
  const submit = page.getByRole("button", { name: "Accedi" });
  await expect(submit).toBeEnabled({ timeout: 30_000 });
  await submit.click();
  await expect(page.getByText("Email o password non corretti")).toBeVisible();
});

test("healthz public", async ({ request }) => {
  const res = await request.get("/api/healthz");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});

test("protected non-root path redirects to login with a return path", async ({ page }) => {
  for (const p of ["/clienti", "/progetti/123", "/impostazioni", "/progetti?stato=online"]) {
    await page.goto(p);
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent(p)}`);
  }
});

test("login ignores an off-site next (incl. dot-segment tricks)", async ({ page }) => {
  // "/.//evil.example/x" normalizes to the protocol-relative "//evil.example/x"
  await page.goto(`/login?next=${encodeURIComponent("/.//evil.example/x")}`);
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill(ADMIN.password);
  const submit = page.getByRole("button", { name: "Accedi" });
  await expect(submit).toBeEnabled({ timeout: 30_000 });
  await submit.click();
  await expect(page).toHaveURL(/localhost:\d+\/$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Oggi" })).toBeVisible();
});

test("sign-up is disabled", async ({ request }) => {
  const email = `nuovo-${Date.now()}@test.local`;
  const res = await request.post("/api/auth/sign-up/email", {
    data: { email, password: "Test-Password-1", name: "Nuovo" },
  });
  expect(res.ok()).toBe(false);
  const login = await request.post("/api/auth/sign-in/email", {
    data: { email, password: "Test-Password-1" },
  });
  expect(login.ok()).toBe(false);
});

test("user management is not reachable over the auth HTTP endpoints", async ({ page }) => {
  await login(page, ADMIN);
  const session = await page.request.get("/api/auth/get-session");
  const { user } = (await session.json()) as { user: { id: string } };
  const origin = new URL(page.url()).origin;
  const demote = await page.request.post("/api/auth/admin/set-role", { data: { userId: user.id, role: "user" }, headers: { origin } });
  expect(demote.status()).toBe(404);
  const rename = await page.request.post("/api/auth/update-user", { data: { name: "X" }, headers: { origin } });
  expect(rename.status()).toBe(404);
  await page.goto("/impostazioni"); // still an administrator
  await expect(page.getByRole("heading", { name: "Impostazioni" })).toBeVisible();
});

test("operator is forbidden on admin page", async ({ page }) => {
  await login(page, OPERATOR);
  const res = await page.goto("/impostazioni");
  expect(res?.status()).toBe(403);
  await expect(page.getByText("Non hai i permessi")).toBeVisible();
});

test("admin sees admin page", async ({ page }) => {
  await login(page, ADMIN);
  await page.goto("/impostazioni");
  await expect(page.getByRole("heading", { name: "Impostazioni" })).toBeVisible();
});

test("login form is not submittable before hydration (no credentials in URL)", async ({ page }) => {
  await page.goto("/login");
  expect(await page.locator("form").getAttribute("method")).toBe("post");
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill(ADMIN.password);
  await expect(page).not.toHaveURL(/password=/);
});
