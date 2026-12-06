import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN, OPERATOR, createJobViaIntake, login, uid, type Created } from "./helpers";

const OPERATOR_NAME = "Operatore Test";
const ADMIN_NAME = "Admin Test";

async function hydrated(page: Page) {
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
}

async function openHome(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Oggi" })).toBeVisible();
  await hydrated(page);
}

const section = (page: Page, name: string | RegExp) =>
  typeof name === "string" ? page.getByRole("region", { name, exact: true }) : page.getByRole("region", { name });

/** "+ Attività" on the home: fills the dialog and saves. */
async function addTaskFromHome(
  page: Page,
  o: { title: string; due?: "Oggi" | "Domani"; date?: string; job?: Created; assignee?: string },
) {
  await page.getByRole("button", { name: "Nuova attività" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuova attività" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Cosa c'è da fare").fill(o.title);
  if (o.due) await dialog.getByRole("radio", { name: o.due }).click();
  if (o.date) {
    await dialog.getByRole("radio", { name: "Data" }).click();
    await dialog.getByLabel("Data di scadenza").fill(o.date);
  }
  if (o.job) {
    await dialog.getByLabel("Progetto (facoltativo)").fill(o.job.code);
    await dialog.getByRole("button", { name: new RegExp(o.job.code) }).click();
    await expect(dialog.getByTestId("task-job")).toContainText(o.job.code);
  }
  if (o.assignee) {
    await dialog.getByRole("combobox", { name: "Per chi" }).click();
    await page.getByRole("option", { name: o.assignee }).click();
  }
  await dialog.getByRole("button", { name: "Aggiungi" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

/** The "⋯" menu of a home row. */
async function rowMenu(page: Page, label: string, item: string) {
  await page.getByRole("button", { name: `Azioni per ${label}` }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test.beforeEach(() => {
  test.slow(); // intake + server actions + RSC refresh; WebKit emulation on this machine is slow
});

test("the operator adds a task for today, finds it in Da fare and completes it; the project timeline records it", async ({ page }) => {
  await login(page, OPERATOR);
  const job = await createJobViaIntake(page);
  const title = `Raccogliere i testi del cliente ${uid()}`;
  await openHome(page);
  await addTaskFromHome(page, { title, due: "Oggi", job });

  const todo = section(page, "Da fare");
  const box = todo.getByRole("checkbox", { name: title });
  await expect(box).toBeVisible({ timeout: 20_000 });
  const row = todo.getByRole("listitem").filter({ hasText: title });
  await expect(row).toContainText("Scade oggi");
  await expect(row).toContainText(job.code);

  await box.click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Attività completata" });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole("button", { name: "Annulla" })).toBeVisible();
  await expect(todo.getByRole("checkbox", { name: title })).toHaveCount(0, { timeout: 20_000 });

  await page.goto(job.url);
  const timeline = page.getByRole("list", { name: "Cronologia" });
  await expect(timeline).toContainText(`Attività completata: ${title} (${OPERATOR_NAME})`);
  // the project's "Attività" card lists it among the completed ones
  await expect(section(page, "Attività").getByRole("checkbox", { name: title })).toBeChecked();
});

test("a reminder due in months shows its date; the whole 44×44 box around the checkbox completes it", async ({ page }) => {
  await login(page, OPERATOR);
  const title = `Rinnovo licenza ${uid()}`;
  const year = new Date().getFullYear() + 1;
  await openHome(page);
  await addTaskFromHome(page, { title, date: `${year}-03-12` });

  const todo = section(page, "Da fare");
  const row = todo.getByRole("listitem").filter({ hasText: title });
  await expect(row).toContainText("Promemoria", { timeout: 20_000 });
  await expect(row).toContainText(`12 mar ${year}`);

  // tap near the corner of the hit area, outside the 20 px circle
  const box = todo.getByRole("checkbox", { name: title });
  await box.scrollIntoViewIfNeeded(); // the box coordinates must be inside the viewport
  const b = (await box.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2 - 19, b.y + b.height / 2 + 19);
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Attività completata" })).toBeVisible();
  await expect(todo.getByRole("checkbox", { name: title })).toHaveCount(0, { timeout: 20_000 });
});

test("Annulla in the toast reopens the task", async ({ page }) => {
  await login(page, OPERATOR);
  const title = `Richiamare fornitore ${uid()}`;
  await openHome(page);
  await addTaskFromHome(page, { title, due: "Domani" });
  const todo = section(page, "Da fare");
  await expect(todo.getByRole("listitem").filter({ hasText: title })).toContainText("Scade domani", { timeout: 20_000 });
  // one toast at a time: the stacked "aggiunta" one can push the next out of reach on small screens
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 15_000 });
  await todo.getByRole("checkbox", { name: title }).click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Attività completata" });
  await toast.getByRole("button", { name: "Annulla" }).click();
  await expect(todo.getByRole("checkbox", { name: title })).not.toBeChecked({ timeout: 20_000 });
  await page.reload();
  await expect(section(page, "Da fare").getByRole("checkbox", { name: title })).toBeVisible();
  // tidy up
  await hydrated(page);
  await rowMenu(page, title, "Elimina");
  await page.getByRole("alertdialog").getByRole("button", { name: "Elimina" }).click();
  await expect(section(page, "Da fare").getByRole("checkbox", { name: title })).toHaveCount(0, { timeout: 20_000 });
});

test("Fissa in cima moves projects to In cima; the order survives a reload", async ({ page }) => {
  await login(page, OPERATOR);
  const a = await createJobViaIntake(page);
  const b = await createJobViaIntake(page);
  await openHome(page);
  const pinned = section(page, "In cima");
  for (const j of [a, b]) {
    await expect(section(page, "Da fare").getByRole("link", { name: new RegExp(j.code) })).toBeVisible();
    await rowMenu(page, j.code, "Fissa in cima");
    await expect(pinned.getByRole("link", { name: new RegExp(j.code) })).toBeVisible({ timeout: 20_000 });
  }
  await expect(section(page, "Da fare").getByRole("link", { name: new RegExp(a.code) })).toHaveCount(0);
  const order = async () =>
    (await pinned.getByRole("link").allTextContents()).map((t) => t.match(/(?:WEB|MKT)-\d{4}-\d+/)?.[0]).filter((c) => c === a.code || c === b.code);
  await expect.poll(order).toEqual([a.code, b.code]);

  await rowMenu(page, b.code, "Sposta su");
  await expect.poll(order, { timeout: 20_000 }).toEqual([b.code, a.code]);
  await page.reload();
  await hydrated(page);
  await expect.poll(order).toEqual([b.code, a.code]);

  // unpin: back to Da fare
  for (const j of [a, b]) {
    await rowMenu(page, j.code, "Togli dalla cima");
    await expect(section(page, "Da fare").getByRole("link", { name: new RegExp(j.code) })).toBeVisible({ timeout: 20_000 });
  }
});

test("a project in Proposta inviata shows under In attesa del cliente", async ({ page }) => {
  await login(page, ADMIN);
  const job = await createJobViaIntake(page);
  await hydrated(page);
  const card = page.getByRole("region", { name: "Proposta" });
  await card.getByRole("button", { name: "Invia proposta" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Importo").fill("180");
  await dialog.getByLabel("Descrizione").fill("Realizzazione sito vetrina");
  await dialog.getByRole("button", { name: "Invia proposta" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("job-status")).toHaveText("Proposta inviata");

  await openHome(page);
  await expect(section(page, "Da fare").getByRole("link", { name: new RegExp(job.code) })).toHaveCount(0);
  const waiting = section(page, /^In attesa del cliente/);
  const toggle = waiting.getByRole("button", { name: /^In attesa del cliente \(\d+\)/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false"); // closed by default
  await toggle.click();
  const row = waiting.getByRole("listitem").filter({ hasText: job.code });
  await expect(row).toContainText("Proposta inviata da oggi");
  await expect(row.getByRole("link", { name: "Sollecita su WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\//);
});

test("the admin assigns a task to the operator, who sees it on their home", async ({ page, browser }: { page: Page; browser: Browser }) => {
  await login(page, ADMIN);
  const title = `Preparare le bozze del logo ${uid()}`;
  await openHome(page);
  await addTaskFromHome(page, { title, assignee: OPERATOR_NAME });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: `Attività assegnata a ${OPERATOR_NAME}` })).toBeVisible();
  // not in the admin's own list
  await expect(section(page, "Da fare").getByRole("checkbox", { name: title })).toHaveCount(0);

  const ctx = await browser.newContext();
  const op = await ctx.newPage();
  await login(op, OPERATOR);
  const row = section(op, "Da fare").getByRole("listitem").filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect(row).toContainText(`da ${ADMIN_NAME}`);
  await ctx.close();
});

test("the project page Attività card adds a task for someone, read-only once the project is closed", async ({ page }) => {
  await login(page, ADMIN);
  await createJobViaIntake(page);
  await hydrated(page);
  const card = section(page, "Attività");
  const title = `Raccogliere le immagini ${uid()}`;
  await card.getByLabel("Nuova attività").fill(title);
  await card.getByRole("radio", { name: "Domani" }).click();
  await card.getByRole("combobox", { name: "Per chi" }).click();
  await page.getByRole("option", { name: OPERATOR_NAME }).click();
  await card.getByRole("button", { name: "Aggiungi attività" }).click();
  const box = card.getByRole("checkbox", { name: title });
  await expect(box).toBeVisible({ timeout: 20_000 });
  await expect(card.getByRole("listitem").filter({ hasText: title })).toContainText(OPERATOR_NAME);

  // close the project: the card turns read-only
  const header = page.getByRole("region", { name: "Intestazione progetto" });
  await header.getByRole("button", { name: "Cambia stato" }).click();
  await page.getByRole("menuitem", { name: "Annullato", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Conferma" }).click();
  await expect(page.getByTestId("job-status")).toHaveText("Annullato");
  await expect(card.getByRole("checkbox", { name: title })).toBeDisabled({ timeout: 20_000 });
  await expect(card.getByLabel("Nuova attività")).toHaveCount(0);
  await expect(card).toContainText("Progetto chiuso");
});

/** Positions of the given tasks in a section, as the user reads it (the DB is shared: others may sit in between). */
async function orderOf(page: Page, name: string, titles: string[]) {
  const rows = await section(page, name).getByRole("listitem").allInnerTexts();
  return titles
    .map((title) => ({ title, at: rows.findIndex((r) => r.includes(title)) }))
    .sort((a, b) => a.at - b.at)
    .map((x) => x.title);
}

const grip = (page: Page, label: string) => page.getByRole("button", { name: `Trascina per riordinare ${label}` });

/** Drags the row by its grip onto another row's grip, with real pointer moves. */
async function drag(page: Page, from: string, to: string) {
  // both grips must be on screen and clear of the phone's bottom bar: put the target mid-viewport
  await grip(page, to).evaluate((el) => el.scrollIntoView({ block: "center" }));
  const a = (await grip(page, from).boundingBox())!;
  const b = (await grip(page, to).boundingBox())!;
  const x = a.x + a.width / 2;
  const startY = a.y + a.height / 2;
  const endY = b.y + b.height / 2 + (b.y < a.y ? -4 : 4);
  await page.mouse.move(x, startY);
  await page.mouse.down();
  await page.mouse.move(x, startY + (endY < startY ? -8 : 8), { steps: 2 });
  await page.mouse.move(x, endY, { steps: 12 });
  await page.waitForTimeout(100); // let dnd-kit measure the final position
  await page.mouse.up();
}

/** Every server action of the home answers 200 once the new order is stored. */
const saved = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/" && r.ok());

test("dragging reorders Da fare; the order survives a reload and can go back to automatic", async ({ page }) => {
  await login(page, OPERATOR);
  const [one, two, three] = ["Uno", "Due", "Tre"].map((n) => `Trascina ${n} ${uid()}`);
  await openHome(page);
  for (const title of [one, two, three]) {
    await addTaskFromHome(page, { title, due: "Oggi" });
    await expect(section(page, "Da fare").getByRole("checkbox", { name: title })).toBeVisible({ timeout: 20_000 });
  }
  const todo = section(page, "Da fare");
  const auto = await orderOf(page, "Da fare", [one, two, three]);
  const [first, , last] = auto;

  // pointer: the last of the three goes above the first
  let stored = saved(page);
  await drag(page, last, first);
  await stored;
  const dragged = [last, first, auto[1]];
  await expect.poll(() => orderOf(page, "Da fare", dragged)).toEqual(dragged);
  await page.reload();
  await hydrated(page);
  expect(await orderOf(page, "Da fare", dragged)).toEqual(dragged);

  // keyboard: pick up, one step down, drop
  stored = saved(page);
  await grip(page, last).focus();
  await page.keyboard.press("Space");
  await expect(grip(page, last)).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(100);
  const rows = await todo.getByRole("listitem").allInnerTexts();
  const below = rows.findIndex((r) => r.includes(last)) + 2; // 1-based position one step down
  await page.keyboard.press("ArrowDown");
  // the page may scroll smoothly first: wait for the announced position, not for a fixed time
  await expect(page.locator("[id^=DndLiveRegion]").filter({ hasText: `${last}: posizione ${below} di` })).toHaveCount(1);
  await page.keyboard.press("Space");
  await stored;
  await expect.poll(() => orderOf(page, "Da fare", dragged)).toEqual([first, last, auto[1]]);

  // the "⋯" menu does the same with taps
  stored = saved(page);
  await rowMenu(page, last, "Sposta su");
  await stored;
  await page.reload();
  await hydrated(page);
  expect(await orderOf(page, "Da fare", dragged)).toEqual(dragged);

  stored = saved(page);
  await todo.getByRole("button", { name: "Ordine automatico" }).click();
  await stored;
  await expect(todo.getByRole("button", { name: "Ordine automatico" })).toHaveCount(0);
  await expect.poll(() => orderOf(page, "Da fare", auto)).toEqual(auto);
});

test("dragging reorders the pinned rows", async ({ page }) => {
  await login(page, OPERATOR);
  const [one, two] = ["Prima", "Seconda"].map((n) => `Fissata ${n} ${uid()}`);
  await openHome(page);
  for (const title of [one, two]) {
    await addTaskFromHome(page, { title });
    await rowMenu(page, title, "Fissa in cima");
    await expect(section(page, "In cima").getByRole("checkbox", { name: title })).toBeVisible({ timeout: 20_000 });
  }
  expect(await orderOf(page, "In cima", [one, two])).toEqual([one, two]);
  const stored = saved(page);
  await drag(page, two, one);
  await stored;
  await page.reload();
  await hydrated(page);
  expect(await orderOf(page, "In cima", [one, two])).toEqual([two, one]);
  for (const title of [one, two]) await rowMenu(page, title, "Togli dalla cima");
});
