/**
 * Cleans the HTML of an email into a self-contained document for the reader's sandboxed iframe
 * (docs/posta/DESIGN.md «Lettura»): allow-listed tags and attributes, no scripts, forms or frames,
 * links opening outside, remote images replaced by a placeholder unless asked, `cid:` images
 * pointed at the attachments route. Pure: no database, no network. The route's Content Security
 * Policy is the second wall, not the first.
 */
import sanitizeHtml from "sanitize-html";
import { htmlTooTangled, stripTags } from "@/domain/mail/html-shape";

export type SanitizeOptions = {
  allowRemoteImages: boolean;
  /** URL of the attachment with this Content-ID, or null when the message has none. */
  cidUrl: (contentId: string) => string | null;
};

export type SanitizedEmail = {
  /** A complete HTML document. `<body data-immagini-bloccate="N">` tells the reader what is hidden. */
  html: string;
  blockedImages: number;
};

const MAX_CSS_CHARS = 200_000;
const PLACEHOLDER = "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";
const BLOCKED_CLASS = "crm-immagine-bloccata";
const RASTER_DATA = /^data:image\/(png|jpe?g|gif|webp);/i;
const DROP = "crm-rimosso";

const BASE_CSS = `html,body{margin:0;padding:0;background:#fff;color:#1c1c1c}
body{padding:16px;font:14px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:anywhere}
img{max-width:100%}
pre{white-space:pre-wrap;font:inherit;margin:0}
.${BLOCKED_CLASS}{min-width:24px;min-height:24px;background:#f1f1f1;outline:1px dashed #b5b5b5;outline-offset:-1px}`;

const TAGS = [
  "a", "abbr", "acronym", "address", "article", "aside", "b", "bdi", "bdo", "big", "blockquote", "br",
  "caption", "center", "cite", "code", "col", "colgroup", "dd", "del", "details", "dfn", "dir", "div", "dl",
  "dt", "em", "figcaption", "figure", "font", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr",
  "i", "img", "ins", "kbd", "li", "main", "mark", "menu", "nav", "ol", "p", "pre", "q", "rp", "rt", "ruby",
  "s", "samp", "section", "small", "span", "strike", "strong", "sub", "summary", "sup", "table", "tbody",
  "td", "tfoot", "th", "thead", "time", "tr", "tt", "u", "ul", "var", "wbr",
];

const COMMON_ATTRIBUTES = [
  "style", "class", "id", "dir", "lang", "title", "align", "valign", "width", "height", "bgcolor", "color",
  "border", "cellpadding", "cellspacing", "colspan", "rowspan", "nowrap", "role", "aria-label",
  "aria-hidden", "background",
];

/** What a browser would read in a URL attribute: no surrounding blanks, no tabs or newlines. */
function urlText(value: string): string {
  return value.replace(/[\t\n\r\0]/g, "").trim();
}

/** `https://…` for an absolute or protocol-relative web address, else null. */
function remoteUrl(value: string): string | null {
  if (/^https?:\/\//i.test(value)) return value.replace(/^http:/i, "https:");
  if (/^\/\/[^/\\]/.test(value)) return `https:${value}`;
  return null;
}

type Context = SanitizeOptions & { blocked: number };

/** Where an image may come from: kept URL, `"blocked"` (remote, not allowed) or null (drop). */
function imageSource(value: string, ctx: Context): string | "blocked" | null {
  const url = urlText(value);
  if (RASTER_DATA.test(url)) return url;
  if (/^cid:/i.test(url)) {
    let id = url.slice(4);
    try {
      id = decodeURIComponent(id);
    } catch {
      // a stray «%»: use it as it is
    }
    return ctx.cidUrl(id.replace(/^<|>$/g, ""));
  }
  const remote = remoteUrl(url);
  if (!remote) return null;
  return ctx.allowRemoteImages ? remote : "blocked";
}

/**
 * CSS (a style block or attribute) without scripting, imports or fonts; `url()` only for allowed
 * images. Escapes are decoded first so that `u\72l(` cannot hide, and no `<` survives: the result
 * cannot close the `<style>` element it is written into.
 */
function cleanCss(css: string, ctx: Context): string {
  return css
    .slice(0, MAX_CSS_CHARS)
    .replace(/\/\*[\s\S]*?(\*\/|$)/g, " ")
    .replace(/<!--|-->/g, " ")
    .replace(/\\(?:([0-9a-fA-F]{1,6})[ \t\n\f\r]?|([^\n\f\r0-9a-fA-F]))/g, (match, hex: string, char: string) => {
      const decoded = hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : char;
      return decoded === '"' || decoded === "'" || decoded === "\\" ? match : decoded;
    })
    .replace(/\0|<|\/\*|\*\//g, "")
    // a space, not nothing: "@im@import x;port" must not close up into a new "@import"
    .replace(/@(import|charset|namespace)\b[^;{}]*;?/gi, " ")
    .replace(/@font-face\s*\{[^}]*\}?/gi, " ")
    .replace(/(javascript|vbscript|livescript)\s*:/gi, "bloccato:")
    .replace(/expression\s*\(|(-webkit-)?image-set\s*\(/gi, "bloccato(")
    .replace(/-moz-binding|behavior\s*:/gi, "bloccato:")
    .replace(
      /url\((?:\s*"([^"\n]*)"|\s*'([^'\n]*)'|\s*([^)"'\s]+)|)\s*\)|url\(/gi,
      (match, double?: string, single?: string, bare?: string) => {
        const target = double ?? single ?? bare;
        if (target === undefined) return match.endsWith(")") ? "none" : "bloccato("; // empty, or unterminated
        const source = imageSource(target, ctx);
        if (source === "blocked") {
          ctx.blocked++;
          return "none";
        }
        return source ? `url("${source.replace(/["\\\n\r<]/g, "")}")` : "none";
      },
    );
}

/** A 1×1 (or hidden) remote image is there to track the opening, not to be seen. */
function isTrackingPixel(attribs: Record<string, string>): boolean {
  const tiny = (v?: string) => v !== undefined && /^\s*[0-3](px)?\s*$/i.test(v);
  const style = attribs.style ?? "";
  return (
    tiny(attribs.width) ||
    tiny(attribs.height) ||
    /display\s*:\s*none|visibility\s*:\s*hidden|(^|;)\s*(width|height)\s*:\s*[0-3](px)?\s*(;|$|!)/i.test(style)
  );
}

function transform(tagName: string, raw: Record<string, string>, ctx: Context): sanitizeHtml.Tag {
  const attribs: Record<string, string> = { ...raw };
  const name = tagName === "body" ? "div" : tagName;
  const tracking = name === "img" && isTrackingPixel(raw);

  if (attribs.style !== undefined) attribs.style = cleanCss(attribs.style, ctx);
  if (attribs.background !== undefined) {
    const source = imageSource(attribs.background, ctx);
    if (source === "blocked") ctx.blocked++;
    if (!source || source === "blocked") delete attribs.background;
    else attribs.background = source;
  }

  if (name === "a") {
    const href = urlText(attribs.href ?? "");
    delete attribs.target;
    delete attribs.rel;
    if (href.startsWith("#")) attribs.href = href;
    else if (/^(https?:\/\/|mailto:|tel:)/i.test(href) || /^\/\/[^/\\]/.test(href)) {
      attribs.href = href.startsWith("//") ? `https:${href}` : href;
      attribs.target = "_blank";
      attribs.rel = "noopener noreferrer";
    } else delete attribs.href; // relative links would point into the CRM
  } else delete attribs.href;

  if (name === "img") {
    delete attribs.srcset;
    const source = imageSource(attribs.src ?? "", ctx);
    if (source === "blocked") {
      if (tracking) return { tagName: DROP, attribs: {} };
      ctx.blocked++;
      attribs.src = PLACEHOLDER;
      attribs.class = `${attribs.class ?? ""} ${BLOCKED_CLASS}`.trim();
    } else if (source) attribs.src = source;
    else delete attribs.src;
  } else delete attribs.src;

  return { tagName: name, attribs };
}

// i18n: data (HTML shell of the email body, language of the message)
function wrapDocument(body: string, css: string, blockedImages: number): string {
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><style>${BASE_CSS}</style>${
    css.trim() ? `<style>${css}</style>` : ""
  }</head><body data-immagini-bloccate="${blockedImages}">${body}</body></html>`;
}

/** Contents of every `<style>` block, found with indexOf (a lazy regex goes quadratic on unclosed blocks). */
function styleBlocks(html: string): string[] {
  const lower = html.toLowerCase();
  const blocks: string[] = [];
  let at = lower.indexOf("<style");
  while (at !== -1) {
    const next = lower[at + 6];
    const open = lower.indexOf(">", at + 6);
    if (open === -1) break;
    if (next !== undefined && /[a-z0-9-]/.test(next)) {
      at = lower.indexOf("<style", at + 6); // <styles>, not <style>
      continue;
    }
    const close = lower.indexOf("</style", open + 1);
    blocks.push(html.slice(open + 1, close === -1 ? undefined : close));
    if (close === -1) break;
    at = lower.indexOf("<style", close + 7);
  }
  return blocks;
}

export function sanitizeEmailHtml(html: string, opts: SanitizeOptions): SanitizedEmail {
  const ctx: Context = { ...opts, blocked: 0 };
  // too deep or too broken for the parser in reasonable time: shown as its text
  if (htmlTooTangled(html)) return { html: plainTextDocument(stripTags(html)), blockedImages: 0 };
  // style blocks are collected apart and cleaned: the sanitizer itself drops every <style>
  const css = styleBlocks(html)
    .map((block) => cleanCss(block, ctx))
    .join("\n");
  const body = sanitizeHtml(html, {
    allowedTags: TAGS,
    allowedAttributes: {
      "*": COMMON_ATTRIBUTES,
      a: [...COMMON_ATTRIBUTES, "href", "name", "target", "rel"],
      img: [...COMMON_ATTRIBUTES, "src", "alt", "hspace", "vspace"],
      font: [...COMMON_ATTRIBUTES, "face", "size"],
      ol: [...COMMON_ATTRIBUTES, "start", "type"],
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["https", "data"] },
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    // contents dropped together with the tag
    nonTextTags: ["script", "style", "textarea", "option", "title", "noscript", "noembed", "noframes", "template", "xmp", "svg", "math"],
    nestingLimit: 200,
    transformTags: { "*": (tagName, attribs) => transform(tagName, attribs, ctx) },
  });
  return { html: wrapDocument(body, css, ctx.blocked), blockedImages: ctx.blocked };
}

/** A plain-text message as a document, for the same iframe. */
export function plainTextDocument(text: string): string {
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return wrapDocument(`<pre>${escaped}</pre>`, "", 0);
}
