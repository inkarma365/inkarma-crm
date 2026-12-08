/**
 * Cheap, linear looks at received HTML before the real parsers see it. `html-to-text` and
 * `sanitize-html` slow down sharply on hostile shapes (tens of thousands of nested elements, or of
 * closing tags that close nothing): one email of a few hundred KB could block the single Node process
 * for a minute. Such HTML is shown and indexed as plain text instead. Pure.
 */

/** No email written by a person or a newsletter tool nests this deep. */
export const MAX_HTML_DEPTH = 400;
/** Closing tags that match no open element: a few are sloppy HTML, thousands are an attack. */
export const MAX_STRAY_CLOSES = 2_000;

const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
  // closed implicitly so often in email HTML that counting them would mistake sloppiness for depth
  "p", "li", "td", "th", "tr", "option", "dt", "dd",
]);

/** Reads the tag name starting at `i` (just after `<` or `</`). */
function tagName(html: string, i: number): string {
  let end = i;
  while (end < html.length && end - i < 20 && /[a-zA-Z0-9-]/.test(html[end])) end++;
  return html.slice(i, end).toLowerCase();
}

/** Whether `html` is too deep or too broken to hand to the HTML parsers. One pass, no regex. */
export function htmlTooTangled(html: string): boolean {
  let depth = 0;
  let stray = 0;
  let at = html.indexOf("<");
  while (at !== -1) {
    const closing = html[at + 1] === "/";
    const name = tagName(html, at + (closing ? 2 : 1));
    const end = html.indexOf(">", at + 1);
    if (end === -1) break;
    if (name && !VOID.has(name)) {
      if (closing) {
        if (depth > 0) depth--;
        else if (++stray > MAX_STRAY_CLOSES) return true;
      } else if (html[end - 1] !== "/" && ++depth > MAX_HTML_DEPTH) return true;
    }
    at = html.indexOf("<", end + 1);
  }
  return false;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Text of the HTML without any parser: tags dropped, blocks as line breaks, basic entities decoded. */
export function stripTags(html: string): string {
  let out = "";
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open === -1) {
      out += html.slice(at);
      break;
    }
    out += html.slice(at, open);
    const end = html.indexOf(">", open + 1);
    if (end === -1) break;
    const name = tagName(html, open + (html[open + 1] === "/" ? 2 : 1));
    if (/^(br|p|div|tr|li|h[1-6]|table|blockquote)$/.test(name)) out += "\n";
    at = end + 1;
  }
  return out
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (match, code: string) => {
      if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? match;
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
    })
    .split("\n")
    .map((line) => line.trimEnd()) // not /[ \t]+\n/: quadratic on a long run of spaces
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
