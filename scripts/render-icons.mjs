// One-off generator for the PWA icons: builds them from the official inKarma mark, renders the SVG
// sources in Playwright's Chromium (no native image library) and writes the PNGs to public/icons/
// and src/app/favicon.ico.
// Also renders the iOS launch screens (public/splash/, list in src/lib/splash-screens.ts).
// Usage: node scripts/render-icons.mjs [icons|splash]   (default: both; the outputs are
// committed, rerun only to change the design)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { SPLASH_DEVICES, SPLASH_SCHEMES, splashFile } from "../src/lib/splash-screens.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "assets/icon");
const OUT = path.join(ROOT, "public/icons");
const SPLASH_OUT = path.join(ROOT, "public/splash");
const only = process.argv[2];

// Every icon is built from the official inKarma mark (assets/brand/mark.svg, viewBox 48x52): its
// inner markup is embedded, scaled by height and centred. No other colours are involved.
const MARK = readFileSync(path.join(ROOT, "assets/brand/mark.svg"), "utf8");
// The "inkarma" wordmark of the inkarma.it logo, outlined by scripts/render-wordmark.mjs.
const WORDMARK = readFileSync(path.join(ROOT, "assets/brand/wordmark.svg"), "utf8");
const MARK_W = 48;
const MARK_H = 52;
const MARK_INNER = MARK.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>[\s\S]*$/, "").trim();
const MARK_ORANGE = "#ff653b";

/** `markHeight` = fraction of the canvas height the mark takes; `color` recolours it (badge). */
function iconSvg({ size = 512, radius = 0, markHeight = 0.6, transparentBg = false, color } = {}) {
  const h = size * markHeight;
  const scale = h / MARK_H;
  const x = (size - MARK_W * scale) / 2;
  const y = (size - h) / 2;
  const bg = transparentBg ? "" : `<rect width="${size}" height="${size}" rx="${radius}" fill="#fff"/>`;
  const mark = color ? MARK_INNER.replaceAll(MARK_ORANGE, color) : MARK_INNER;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  ${bg}
  <g transform="translate(${x} ${y}) scale(${scale})">${mark}</g>
</svg>`;
}

const VARIANTS = [
  // purpose "any": rounded square with transparent corners
  { file: "192.png", size: 192, svg: iconSvg({ size: 192, radius: 192 * 0.22 }) },
  { file: "512.png", size: 512, svg: iconSvg({ size: 512, radius: 512 * 0.22 }) },
  // maskable: full bleed; the mark stays well inside the 80% safe zone (circle of radius 0.4)
  { file: "maskable-512.png", size: 512, svg: iconSvg({ size: 512, markHeight: 0.46 }) },
  // iOS: opaque square, the system rounds the corners
  { file: "apple-touch-180.png", size: 180, svg: iconSvg({ size: 180, markHeight: 0.56 }) },
  // Android status bar badge: white on transparent, monochrome
  { file: "badge-72.png", size: 72, svg: iconSvg({ size: 72, markHeight: 0.78, transparentBg: true, color: "#fff" }) },
];

const FAVICON_SIZES = [16, 32, 48];
// transparent background, the mark as large as possible so it reads at 16px
const faviconSvg = (size) => iconSvg({ size, markHeight: 0.92, transparentBg: true });

/** ICO with embedded PNG images (supported by every current browser). */
function ico(pngs) {
  const header = Buffer.alloc(6 + 16 * pngs.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...pngs.map((p) => p.data)]);
}

async function render(page, svg, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${svg}</body></html>`);
  return page.locator("svg").screenshot({ omitBackground: true });
}

/** Launch screen: app background (globals.css --background), the icon and the name, centered. */
const SPLASH_COLORS = {
  light: { bg: "#ffffff", fg: "#30131c" }, // ink of the inkarma.it wordmark
  dark: { bg: "#0a0a0a", fg: "#fafafa" }, // .dark --background (src/lib/theme-colors.ts THEME_DARK)
};
function splashHtml(device, scheme) {
  const { bg, fg } = SPLASH_COLORS[scheme];
  const icon = iconSvg({ size: 112, radius: 112 * 0.22 });
  const wordmark = WORDMARK.replace("<svg ", `<svg height="30" fill="${fg}" `);
  return `<!doctype html><html><body style="margin:0;width:${device.width}px;height:${device.height}px;background:${bg};
    display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px">
    ${icon}${wordmark}</body></html>`;
}

const browser = await chromium.launch();

if (only !== "splash") {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(SRC, { recursive: true });
  writeFileSync(path.join(SRC, "icon.svg"), iconSvg({ size: 512, radius: 512 * 0.22 }));
  writeFileSync(path.join(SRC, "icon-maskable.svg"), iconSvg({ size: 512, markHeight: 0.46 }));
  writeFileSync(path.join(SRC, "badge.svg"), VARIANTS.at(-1).svg);
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const v of VARIANTS) {
    writeFileSync(path.join(OUT, v.file), await render(page, v.svg, v.size));
    console.log(`public/icons/${v.file}`);
  }
  const favicons = [];
  for (const size of FAVICON_SIZES) favicons.push({ size, data: await render(page, faviconSvg(size), size) });
  writeFileSync(path.join(ROOT, "src/app/favicon.ico"), ico(favicons));
  console.log("src/app/favicon.ico");
  await page.close();
}

if (only !== "icons") {
  mkdirSync(SPLASH_OUT, { recursive: true });
  for (const device of SPLASH_DEVICES) {
    const page = await browser.newPage({
      viewport: { width: device.width, height: device.height },
      deviceScaleFactor: device.ratio,
    });
    for (const scheme of SPLASH_SCHEMES) {
      await page.setContent(splashHtml(device, scheme));
      const file = splashFile(device, scheme);
      writeFileSync(path.join(SPLASH_OUT, file), await page.screenshot());
      console.log(`public/splash/${file}`);
    }
    await page.close();
  }
}

await browser.close();
