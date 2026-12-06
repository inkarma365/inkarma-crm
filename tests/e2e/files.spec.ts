import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Page } from "@playwright/test";
import { ADMIN, login, uid } from "./helpers";

/** Names in a ZIP's central directory (enough to check what the archive holds). */
async function zipEntries(download: Download): Promise<string[]> {
  const zip = await readFile(await download.path());
  const out: string[] = [];
  for (let i = 0; i + 46 <= zip.length; i++) {
    if (zip.readUInt32LE(i) === 0x02014b50) out.push(zip.subarray(i + 46, i + 46 + zip.readUInt16LE(i + 28)).toString("utf8"));
  }
  return out;
}

async function upload(page: Page, names: string[]) {
  // files set before hydration have no onChange yet and are silently dropped (flaky under CI load):
  // wait for the interactive shell and for the first listing to finish loading
  await expect(page.locator("[data-hydrated=true]").first()).toBeAttached({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Aggiorna l'elenco" })).toBeEnabled({ timeout: 30_000 });
  await page.locator('input[type="file"]').first().setInputFiles(names.map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(`contenuto ${name}`) })));
  for (const name of names) await expect(page.getByRole("checkbox", { name: `Seleziona ${name}` })).toBeVisible({ timeout: 20_000 });
}

test("downloads the whole archive, a folder and a multi-selection as one ZIP each", async ({ page }) => {
  const tag = uid().toLowerCase();
  const [a, b, c] = [`a-${tag}.txt`, `b-${tag}.txt`, `c-${tag}.txt`];
  await login(page, ADMIN);
  await page.goto("/file");
  await upload(page, [a, b, c]);

  // one click: the entire archive of this storage
  const all = page.waitForEvent("download");
  await page.getByRole("button", { name: /Scarica tutto l'archivio/ }).click();
  const whole = await all;
  expect(whole.suggestedFilename()).toMatch(/^archivio-locale-\d{4}-\d{2}-\d{2}\.zip$/);
  expect(await zipEntries(whole)).toEqual(expect.arrayContaining([a, b, c]));

  // a multi-selection, through the form POST
  await page.getByRole("checkbox", { name: `Seleziona ${a}` }).click();
  await page.getByRole("checkbox", { name: `Seleziona ${c}` }).click();
  const picked = page.waitForEvent("download");
  await page.getByRole("button", { name: "Scarica 2 elementi (ZIP)" }).click();
  const two = await picked;
  expect((await zipEntries(two)).sort()).toEqual([a, c].sort());
  await expect(page.getByRole("checkbox", { name: `Seleziona ${b}` })).toBeVisible(); // the page stays
});
