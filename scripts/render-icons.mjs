// One-off generator for the PWA icons: renders the SVG sources in Playwright's Chromium (no native
// image library) and writes the PNGs to public/icons/ and src/app/favicon.ico.
// Also renders the iOS launch screens (public/splash/, list in src/lib/splash-screens.ts).
// Usage: node scripts/render-icons.mjs [icons|splash]   (default: both; the outputs are
// committed, rerun only to change the design)
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { SPLASH_DEVICES, SPLASH_SCHEMES, splashFile } from "../src/lib/splash-screens.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "assets/icon");
const OUT = path.join(ROOT, "public/icons");
const SPLASH_OUT = path.join(ROOT, "public/splash");
const only = process.argv[2];

// Palette: deep blue (the RD workspace hue, --ws-rd, darkened), white glyph, amber accent (--ws-re).
const BLUE_TOP = "#2456c7";
const BLUE_BOTTOM = "#173b8f";
const AMBER = "#f5a524";

/**
 * Database glyph (stacked disks, like the in-app lucide "Database" mark) on a 24-unit grid,
 * plus an amber activity light. `stroke` is in grid units.
 */
function glyph({ stroke = 1.9, color = "#fff", accent = AMBER } = {}) {
  return `
    <g fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">
      <ellipse cx="12" cy="5" rx="8.5" ry="3"/>
      <path d="M3.5 5v14a8.5 3 0 0 0 17 0V5"/>
      <path d="M3.5 12a8.5 3 0 0 0 17 0"/>
    </g>
    ${accent ? `<circle cx="16.6" cy="17.6" r="1.35" fill="${accent}"/>` : ""}`;
}

const defs = `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="${BLUE_TOP}"/><stop offset="1" stop-color="${BLUE_BOTTOM}"/></linearGradient></defs>`;

/** `glyphSize` = fraction of the canvas the 24-unit glyph box takes. */
function iconSvg({ size = 512, radius = 0, glyphSize = 0.56, stroke, transparentBg = false, accent } = {}) {
  const box = size * glyphSize;
  const offset = (size - box) / 2;
  const scale = box / 24;
  const bg = transparentBg ? "" : `<rect width="${size}" height="${size}" rx="${radius}" fill="url(#bg)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  ${defs}
  ${bg}
  <g transform="translate(${offset} ${offset}) scale(${scale})">${glyph({ stroke, accent })}</g>
</svg>`;
}

const VARIANTS = [
  // purpose "any": rounded square with transparent corners
  { file: "192.png", size: 192, svg: iconSvg({ size: 192, radius: 192 * 0.22 }) },
  { file: "512.png", size: 512, svg: iconSvg({ size: 512, radius: 512 * 0.22 }) },
  // maskable: full bleed; the glyph stays well inside the 80% safe zone (circle of radius 0.4)
  { file: "maskable-512.png", size: 512, svg: iconSvg({ size: 512, glyphSize: 0.46 }) },
  // iOS: opaque square, the system rounds the corners
  { file: "apple-touch-180.png", size: 180, svg: iconSvg({ size: 180, glyphSize: 0.54 }) },
  // Android status bar badge: white on transparent, monochrome, thicker strokes, no accent
  { file: "badge-72.png", size: 72, svg: iconSvg({ size: 72, glyphSize: 0.78, stroke: 2.4, transparentBg: true, accent: "" }) },
];

const FAVICON_SIZES = [16, 32, 48];
const faviconSvg = (size) => iconSvg({ size, radius: size * 0.22, glyphSize: size <= 16 ? 0.78 : 0.66, stroke: size <= 16 ? 2.8 : 2.3 });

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
  light: { bg: "#ffffff", fg: "#171717" },
  dark: { bg: "#0a0a0a", fg: "#fafafa" }, // .dark --background (src/lib/theme-colors.ts THEME_DARK)
};
function splashHtml(device, scheme) {
  const { bg, fg } = SPLASH_COLORS[scheme];
  const icon = iconSvg({ size: 112, radius: 112 * 0.22 });
  return `<!doctype html><html><body style="margin:0;width:${device.width}px;height:${device.height}px;background:${bg};
    display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;
    font:600 26px/1 -apple-system,'Segoe UI',system-ui,sans-serif;color:${fg};letter-spacing:-0.01em">
    ${icon}<div>inKarma</div></body></html>`;
}

const browser = await chromium.launch();

if (only !== "splash") {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(SRC, { recursive: true });
  writeFileSync(path.join(SRC, "icon.svg"), iconSvg({ size: 512, radius: 512 * 0.22 }));
  writeFileSync(path.join(SRC, "icon-maskable.svg"), iconSvg({ size: 512, glyphSize: 0.46 }));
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
