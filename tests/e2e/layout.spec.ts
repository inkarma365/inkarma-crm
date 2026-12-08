import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_DATA_DIR } from "./global-setup";
import { ADMIN, createJobViaIntake, login } from "./helpers";

/**
 * Task 16: at 375 px (the smallest phone we support) no screen scrolls sideways, in WebKit
 * (mobile project) and Chromium (desktop project), and on phones the fixed bottom bar never
 * covers the end of the page.
 */
test.use({ viewport: { width: 375, height: 667 } });

/** React has hydrated the document (body is rendered by the root layout). */
async function hydrated(page: Page) {
  await page.waitForFunction(() => Object.keys(document.body).some((k) => k.startsWith("__reactFiber")), null, { timeout: 30_000 });
}

/**
 * How far the page is wider than the viewport, and the first elements that stick out (outside
 * any horizontal scroller), or null.
 *
 * `dsf` is the configured device scale factor. WebKit on a Windows host with display scaling
 * (e.g. 125%) multiplies devicePixelRatio by the host scale and shrinks the CSS viewport by the
 * same factor (390 → 312 px) while still laying the page out at device-width: every page, even a
 * blank one, then looks ~78 px too wide. That is the emulator, not the app, so the host factor is
 * undone here; on Linux (CI) and real phones it is 1.
 */
async function overflow(page: Page, dsf: number) {
  return page.evaluate((dsf) => {
    const host = window.devicePixelRatio / dsf;
    const vw = Math.round(document.documentElement.clientWidth * host);
    const extra = document.documentElement.scrollWidth - vw;
    if (extra <= 1) return null; // sub-pixel rounding
    const clipped = (el: Element) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if (o !== "visible") return true;
      }
      return false;
    };
    const out: string[] = [];
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      const parent = el.parentElement?.getBoundingClientRect();
      if (r.width === 0 || r.right <= vw + 1 || (parent && parent.right > vw + 1) || clipped(el)) continue;
      out.push(`<${el.tagName.toLowerCase()} class="${el.getAttribute("class") ?? ""}"> right=${Math.round(r.right)}`);
      if (out.length === 3) break;
    }
    return `${extra}px wider than the ${vw}px viewport: ${out.join(" | ")}`;
  }, dsf);
}

/**
 * Phones: after scrolling to the end, the last content of <main> sits above the bars fixed to the
 * bottom of the screen (bottom nav with its raised + button, the new-project action bar).
 */
async function bottomBarsClear(page: Page) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(150);
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const bars = [...document.querySelectorAll("body *")].filter((el) => {
      if (getComputedStyle(el).position !== "fixed") return false;
      const r = el.getBoundingClientRect();
      // a bar: full width, against the bottom edge, in the lower half (not a full-screen layer)
      return r.height > 0 && r.top > vh / 2 && r.bottom >= vh - 2 && r.width >= vw * 0.9 && !el.closest("[data-sonner-toaster]");
    });
    if (bars.length === 0) return null;
    const top = Math.min(
      ...bars
        .flatMap((b) => [b, ...b.querySelectorAll("*")])
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width > 1 && r.height > 1) // not sr-only (1 px) or hidden parts
        .map((r) => r.top),
    );
    let bottom = 0;
    let last = "";
    for (const el of document.querySelectorAll("main *")) {
      if (bars.some((b) => b.contains(el))) continue;
      const s = getComputedStyle(el);
      if (s.position === "fixed" || s.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.width > 0 && r.bottom > bottom) {
        bottom = r.bottom;
        last = `<${el.tagName.toLowerCase()}> ${(el.textContent ?? "").trim().slice(0, 40)}`;
      }
    }
    return bottom <= top + 0.5 ? null : `${last} ends at ${Math.round(bottom)}px, under a bottom bar (top ${Math.round(top)}px)`;
  });
}

async function check(page: Page, name: string, dsf: number) {
  await hydrated(page);
  expect.soft(await overflow(page, dsf), `${name}: horizontal scroll at 375 px`).toBeNull();
  expect.soft(await bottomBarsClear(page), `${name}: bottom bar`).toBeNull();
}

test("no horizontal scroll at 375 px; the bottom bar never covers the page", async ({ page }, info) => {
  test.slow();
  const dsf = info.project.use.deviceScaleFactor ?? 1;
  await page.goto("/login");
  await check(page, "login", dsf);
  await login(page, ADMIN);
  await check(page, "Oggi", dsf);
  const job = await createJobViaIntake(page);
  for (const [name, url] of [
    ["Oggi (with a project)", "/"],
    ["project list", "/progetti"],
    ["project list (filtered)", "/progetti?categoria=ai&categoria=marketing"],
    ["new project", "/progetti/nuovo"],
    ["project page", job.url],
    ["calendar agenda", "/calendario?vista=agenda"],
    ["calendar week", "/calendario?vista=settimana"],
    ["calendar month", "/calendario?vista=mese"],
    ["customers", "/clienti"],
    ["settings", "/impostazioni"],
    ["settings: conditions", "/impostazioni/condizioni"],
    ["settings: users", "/impostazioni/utenti"],
    ["profile", "/profilo"],
  ] as const) {
    await page.goto(url);
    await check(page, name, dsf);
  }

  const db = new DatabaseSync(path.resolve(process.cwd(), E2E_DATA_DIR, "crm.sqlite"), { readOnly: true });
  const row = db.prepare("select publicToken from job where code = ?").get(job.code) as { publicToken: string };
  db.close();
  await page.goto(`/s/${row.publicToken}`); // same page for a customer (no session)
  await check(page, "/s/[token]", dsf);
});
