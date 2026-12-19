import { expect, test } from "@playwright/test";
import { ADMIN, login, OPERATOR, uid } from "./helpers";

test.describe("Note", () => {
  test("create, preview on hover, copy, edit and delete a personal note", async ({ page, context, isMobile }) => {
    test.skip(isMobile, "hover preview and clipboard permissions: desktop chromium only");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const name = `Nota ${uid()}`;
    const body = "Prima riga\nSeconda riga con dettagli";

    await login(page, OPERATOR);
    await page.getByRole("link", { name: "Note" }).first().click();
    await expect(page.getByRole("heading", { name: "Note", level: 1 })).toBeVisible();

    await page.getByRole("button", { name: "Nuova nota" }).click();
    const editor = page.getByRole("dialog", { name: "Nuova nota" });
    await editor.getByLabel("Nome").fill(name);
    await editor.getByLabel("Testo").fill(body);
    await editor.getByRole("button", { name: "Salva" }).click();
    await expect(editor).toBeHidden();

    const card = page.getByRole("button", { name: `Apri la nota «${name}»` });
    await expect(card).toBeVisible();

    // hovering shows the whole text with a copy button
    await card.hover();
    const preview = page.locator("[data-slot=hover-card-content]");
    await expect(preview).toContainText("Seconda riga con dettagli");
    await preview.getByRole("button", { name: "Copia" }).click();
    await expect(page.getByText("Nota copiata")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(body);

    // search
    await page.getByLabel("Cerca nelle note").fill("inesistente-xyz");
    await expect(card).toBeHidden();
    await page.getByLabel("Cerca nelle note").fill("seconda RIGA");
    await expect(card).toBeVisible();
    await page.getByLabel("Cerca nelle note").fill("");

    // edit
    await card.click();
    const edit = page.getByRole("dialog", { name: "Modifica nota" });
    await edit.getByLabel("Testo").fill("Testo cambiato");
    await edit.getByRole("button", { name: "Salva" }).click();
    await expect(edit).toBeHidden();
    await expect(card).toContainText("Testo cambiato");

    // another account never sees it
    const other = await context.browser()!.newContext();
    const otherPage = await other.newPage();
    await login(otherPage, ADMIN);
    await otherPage.goto("/note");
    await expect(otherPage.getByRole("heading", { name: "Note", level: 1 })).toBeVisible();
    await expect(otherPage.getByText(name)).toHaveCount(0);
    await other.close();

    // delete
    await card.click();
    await page.getByRole("dialog", { name: "Modifica nota" }).getByRole("button", { name: "Elimina" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Elimina nota" }).click();
    await expect(page.getByText("Nota eliminata")).toBeVisible();
    await expect(card).toHaveCount(0);
  });

  test("on a phone a tap opens the note: no hover preview needed", async ({ page, isMobile }) => {
    test.skip(!isMobile, "touch layout");
    const name = `Nota tel ${uid()}`;
    await login(page, OPERATOR);
    await page.goto("/note");
    await page.getByRole("button", { name: "Nuova nota" }).click();
    const editor = page.getByRole("dialog", { name: "Nuova nota" });
    await editor.getByLabel("Nome").fill(name);
    await editor.getByLabel("Testo").fill("Testo da telefono");
    await editor.getByRole("button", { name: "Salva" }).click();
    await expect(editor).toBeHidden();

    await page.getByRole("button", { name: `Apri la nota «${name}»` }).tap();
    const edit = page.getByRole("dialog", { name: "Modifica nota" });
    await expect(edit.getByLabel("Testo")).toHaveValue("Testo da telefono");
    await expect(edit.getByRole("button", { name: "Copia" })).toBeVisible();
    await edit.getByRole("button", { name: "Elimina" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Elimina nota" }).click();
    await expect(page.getByText("Nota eliminata")).toBeVisible();
  });
});
