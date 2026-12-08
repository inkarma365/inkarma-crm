import { fitLogo } from "@/domain/image-header";
import { BRAND_COLOR, type Brand } from "./brand";

/**
 * Content of one transactional email. `body` is plain text with the placeholders already replaced:
 * blank lines separate paragraphs, single line breaks stay line breaks, `http(s)://` URLs become
 * links and everything else is escaped.
 */
export type EmailContent = {
  /** Hidden preview line shown by mail clients next to the subject. */
  preheader?: string;
  body: string;
  /** One call to action, rendered as a bulletproof (table) button. */
  button?: { label: string; url: string };
  /** Small print above the company details in the footer (plain text). */
  footerNote?: string;
};

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const TEXT_COLOR = "#1f1f2b";
const MUTED_COLOR = "#6b6b7b";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING = /[.,;:!?)\]}»”’]+$/;

/** An absolute `http(s)` URL only (never `javascript:` and friends). */
export function isHttpUrl(url: string): boolean {
  return /^https?:\/\/[^\s<>"'`]+$/i.test(url);
}

function safeColor(color: string): string {
  return /^#[0-9a-f]{6}$/i.test(color) ? color : BRAND_COLOR;
}

/** Escapes `line` and turns `http(s)://` URLs into links. */
function linkify(line: string, color: string): string {
  let out = "";
  let last = 0;
  for (const m of line.matchAll(URL_RE)) {
    const raw = m[0];
    const url = raw.replace(TRAILING, "");
    const start = m.index;
    out += escapeHtml(line.slice(last, start));
    out += `<a href="${escapeHtml(url)}" target="_blank" style="color:${color};text-decoration:underline;word-break:break-all;">${escapeHtml(url)}</a>`;
    out += escapeHtml(raw.slice(url.length));
    last = start + raw.length;
  }
  return out + escapeHtml(line.slice(last));
}

const SIGNATURE_RE = /^(un cordiale saluto|cordiali saluti|distinti saluti|un saluto|il team di)\b/i;

/** Plain-text paragraphs (blank-line separated), trimmed. */
function paragraphs(body: string): string[] {
  return body
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((p) => p.replace(/^\n+|\s+$/g, ""))
    .filter((p) => p !== "");
}

function paragraphHtml(p: string, color: string): string {
  const html = p.split("\n").map((l) => linkify(l, color)).join("<br>");
  return `<p style="margin:0 0 16px 0;">${html}</p>`;
}

function buttonHtml(label: string, url: string, color: string): string {
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;"><tr>` +
    `<td align="center" bgcolor="${color}" style="background-color:${color};border-radius:6px;">` +
    `<a href="${escapeHtml(url)}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;font-weight:bold;line-height:20px;color:#ffffff;text-decoration:none;border-radius:6px;">${escapeHtml(label)}</a>` +
    `</td></tr></table>`
  );
}

/** Footer lines of the company: only the fields that are filled in. */
function companyLines(brand: Brand): string[] {
  const c = brand.company;
  const lines: string[] = [];
  if (c.legalName.trim()) lines.push(c.legalName.trim());
  if (c.vat.trim()) lines.push(`P.IVA ${c.vat.trim()}`);
  if (c.address.trim()) lines.push(c.address.trim());
  if (c.phone.trim()) lines.push(`Tel. ${c.phone.trim()}`);
  if (c.email.trim()) lines.push(c.email.trim());
  if (c.website.trim()) lines.push(c.website.trim());
  return lines;
}

export type RenderOptions = {
  /**
   * What the logo `<img>` points at: "cid" (default: the inline attachment of a real send) or an
   * absolute `http(s)` URL (the settings preview, which has no attachment).
   */
  logoSrc?: "cid" | string;
};

/** Header: the colour band with the name, or (with a logo) a white strip with the logo over a thin brand line. */
function headerHtml(brand: Brand, color: string, opts: RenderOptions): string {
  const logo = brand.logo;
  const src = opts.logoSrc === undefined || opts.logoSrc === "cid" ? `cid:${logo?.cid}` : opts.logoSrc;
  if (!logo || (src !== `cid:${logo.cid}` && !isHttpUrl(src))) {
    return `<tr><td bgcolor="${color}" style="background-color:${color};padding:20px 28px;font-family:${FONT};font-size:20px;font-weight:bold;line-height:26px;color:#ffffff;">${escapeHtml(brand.name)}</td></tr>`;
  }
  const { width, height } = fitLogo(logo, 480, 40);
  return (
    `<tr><td bgcolor="#ffffff" style="background-color:#ffffff;padding:20px 28px 16px 28px;">` +
    `<img src="${escapeHtml(src)}" alt="${escapeHtml(brand.name)}" height="${Math.round(height)}" width="${Math.round(width)}" style="display:block;border:0;height:${Math.round(height)}px;width:${Math.round(width)}px;">` +
    `</td></tr>` +
    `<tr><td bgcolor="${color}" height="3" style="background-color:${color};height:3px;font-size:1px;line-height:3px;">&nbsp;</td></tr>`
  );
}

/**
 * Renders an email as HTML (600 px table, inline CSS only; the only image is the optional logo,
 * inline by CID) plus its plain-text alternative. Pure: no I/O, every dynamic value escaped.
 */
export function renderEmail(input: EmailContent, brand: Brand, opts: RenderOptions = {}): { html: string; text: string } {
  const color = safeColor(brand.color);
  const button = input.button && isHttpUrl(input.button.url) && input.button.label.trim() ? input.button : undefined;
  const paras = paragraphs(input.body);
  // The sign-off stays at the bottom: the button goes right above it.
  const last = paras.at(-1);
  const signoff = paras.length > 1 && last !== undefined && SIGNATURE_RE.test(last) ? paras.pop() : undefined;

  const bodyHtml =
    paras.map((p) => paragraphHtml(p, color)).join("") +
    (button ? buttonHtml(button.label, button.url, color) : "") +
    (signoff ? paragraphHtml(signoff, color) : "");

  const lines = companyLines(brand);
  const note = input.footerNote?.trim();
  const footerParts: string[] = [];
  if (note) footerParts.push(`<p style="margin:0 0 8px 0;">${note.split("\n").map((l) => linkify(l, MUTED_COLOR)).join("<br>")}</p>`);
  if (lines.length) footerParts.push(`<p style="margin:0;">${lines.map((l) => linkify(l, MUTED_COLOR)).join("<br>")}</p>`);
  const footerHtml = footerParts.length
    ? `<tr><td style="padding:20px 28px;border-top:1px solid #ececf2;background-color:#fafafc;font-family:${FONT};font-size:12px;line-height:18px;color:${MUTED_COLOR};">${footerParts.join("")}</td></tr>`
    : "";

  const pre = input.preheader?.trim();
  const preheaderHtml = pre
    ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;color:transparent;mso-hide:all;">${escapeHtml(pre)}${"&nbsp;&zwnj;".repeat(20)}</div>`
    : "";

  const html =
    `<!doctype html>\n<html lang="it" style="color-scheme:light;">` +
    `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">` +
    `<title>${escapeHtml(brand.name)}</title></head>` +
    `<body style="margin:0;padding:0;background-color:#f4f4f8;color-scheme:light;">` +
    preheaderHtml +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f8;"><tr><td align="center" style="padding:24px 12px;">` +
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border-radius:8px;overflow:hidden;">` +
    headerHtml(brand, color, opts) +
    `<tr><td style="padding:28px 28px 12px 28px;font-family:${FONT};font-size:16px;line-height:25px;color:${TEXT_COLOR};">${bodyHtml}</td></tr>` +
    footerHtml +
    `</table></td></tr></table></body></html>`;

  const textParts = [paragraphs(input.body).join("\n\n")];
  if (button && !input.body.includes(button.url)) textParts.push(`${button.label}: ${button.url}`);
  const footerText = [...(note ? [note] : []), ...lines];
  const text = textParts.join("\n\n") + (footerText.length ? `\n\n--\n${footerText.join("\n")}` : "") + "\n";
  return { html, text };
}
