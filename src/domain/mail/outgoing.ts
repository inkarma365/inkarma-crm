/**
 * What gets sent (docs/posta/DESIGN.md «Composizione»). Pure. The body is text with light formatting:
 * blank lines = paragraphs, `**bold**`, `*italic*`, `- ` lists, bare https links, `[text](https://…)`.
 * Everything else is escaped; other URL schemes stay plain text.
 */
import { TZ } from "../rome-time";
import { displayName } from "./addresses";

const QUOTE_MAX = 50_000;

const clean = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "");
const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// group 1+2: [label](url); group 3: bare url
const LINK = /\[([^\]\n]+)\]\((https:\/\/[^\s()<>"]*(?:\([^\s()<>"]*\)[^\s()<>"]*)*)\)|(https:\/\/[^\s<>"']+)/g;
const BOLD = /\*\*(?!\s)([^\n]+?)(?<!\s)\*\*/g;
const ITALIC = /(?<![\p{L}\p{N}*])\*(?![\s*])([^*\n]+?)(?<!\s)\*(?![\p{L}\p{N}*])/gu;

/** A bare URL without the punctuation that ends the sentence around it. */
function trimUrl(url: string): { url: string; rest: string } {
  let end = url.length;
  while (end > 0) {
    const ch = url[end - 1];
    const part = url.slice(0, end);
    if (".,;:!?»*]}".includes(ch) || (ch === ")" && part.split(")").length > part.split("(").length)) end--;
    else break;
  }
  return { url: url.slice(0, end), rest: url.slice(end) };
}

const anchor = (url: string, label: string) => `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`;

/** One line of text → safe HTML. Links are set aside first, so formatting never touches a URL. */
function inline(line: string, formatting = true): string {
  const links: string[] = [];
  const keep = (html: string) => `\u0000${links.push(html) - 1}\u0000`;
  const withMarks = line.replace(LINK, (_all, label: string | undefined, target: string | undefined, bare: string | undefined) => {
    if (target) return keep(anchor(target, label!));
    const { url, rest } = trimUrl(bare!);
    return url.length > "https://".length ? keep(anchor(url, url)) + rest : bare!;
  });
  let html = escapeHtml(withMarks);
  if (formatting) html = html.replace(BOLD, "<strong>$1</strong>").replace(ITALIC, "<em>$1</em>");
  return html.replace(/\u0000(\d+)\u0000/g, (_all, i) => links[Number(i)]);
}

/** The plain-text version: without the formatting marks, links as `text (url)`. */
function plain(text: string): string {
  const links: string[] = [];
  const keep = (value: string) => `\u0000${links.push(value) - 1}\u0000`;
  return text
    .replace(LINK, (all, label: string | undefined, target: string | undefined) =>
      keep(target ? (label === target ? target : `${label} (${target})`) : all),
    )
    .replace(BOLD, "$1")
    .replace(ITALIC, "$1")
    .replace(/\u0000(\d+)\u0000/g, (_all, i) => links[Number(i)]);
}

function blocks(body: string): string {
  const out: string[] = [];
  for (const paragraph of body.split(/\n[ \t]*\n/)) {
    let lines: string[] = [];
    let items: string[] = [];
    const flushLines = () => {
      if (lines.length) out.push(`<p>${lines.map((l) => inline(l)).join("<br>")}</p>`);
      lines = [];
    };
    const flushItems = () => {
      if (items.length) out.push(`<ul>${items.map((l) => `<li>${inline(l)}</li>`).join("")}</ul>`);
      items = [];
    };
    for (const line of paragraph.split("\n")) {
      const item = /^[ \t]*-[ \t]+(.*)$/.exec(line);
      if (item) {
        flushLines();
        items.push(item[1]);
      } else if (line.trim()) {
        flushItems();
        lines.push(line);
      }
    }
    flushLines();
    flushItems();
  }
  return out.join("\n");
}

/**
 * Text and HTML parts of a message: body, then the signature after the `-- ` separator, then the
 * quoted original (the string from `quoteForReply`, left exactly as it is).
 */
export function renderOutgoing(body: string, signature = "", quote = ""): { text: string; html: string } {
  const content = clean(body).trim();
  const sign = clean(signature).trim();
  const cited = clean(quote).trim();
  const text = [plain(content), sign && `-- \n${sign}`, cited].filter(Boolean).join("\n\n");

  const html = [
    blocks(content),
    sign && `<p style="color:#666666">-- <br>${sign.split("\n").map((l) => inline(l, false)).join("<br>")}</p>`,
    cited &&
      `<blockquote style="margin:16px 0 0;padding-left:12px;border-left:2px solid #cccccc;color:#555555">${cited
        .split("\n")
        .map(escapeHtml)
        .join("<br>")}</blockquote>`,
  ]
    .filter(Boolean)
    .join("\n");
  return { text, html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">${html}</div>` };
}

const quoteDate = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, day: "numeric", month: "long", year: "numeric" });
const quoteTime = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });

export type QuotedOriginal = { fromName?: string | null; fromAddress: string; date: Date; bodyText?: string | null };

/** «Il giorno … ha scritto:» followed by the original with `> ` in front of every line. */
export function quoteForReply(original: QuotedOriginal): string {
  const name = displayName({ name: original.fromName, address: original.fromAddress });
  const who = name === original.fromAddress ? `<${original.fromAddress}>` : `${name} <${original.fromAddress}>`;
  const header = `Il giorno ${quoteDate.format(original.date)} alle ore ${quoteTime.format(original.date)} ${who} ha scritto:`;
  const body = clean(original.bodyText ?? "").trim().slice(0, QUOTE_MAX);
  if (!body) return header;
  const lines = body.split("\n").map((l) => (l.startsWith(">") ? `>${l}` : l ? `> ${l}` : ">"));
  return `${header}\n${lines.join("\n")}`;
}
