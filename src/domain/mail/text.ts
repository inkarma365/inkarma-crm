/** Plain-text helpers for message bodies. Pure. */

export const SNIPPET_MAX = 240;
export const BODY_TEXT_MAX_BYTES = 32 * 1024;

const QUOTE_HEADER =
  /^(?:\s*-{2,}\s*(?:messaggio originale|original message|messaggio inoltrato|forwarded message)\s*-{2,}.*|(?:il giorno|il|on)\b.{0,300}?(?:ha scritto|wrote)\s*:\s*)$/i;
const OUTLOOK_FROM = /^\s*(?:da|from):\s.+$/i;
const OUTLOOK_NEXT = /^\s*(?:inviato|sent|data|date):\s.+$/i;

/**
 * The new part of a reply: without `>` lines and without everything from the quote header on
 * («… ha scritto:», «-----Messaggio originale-----», Outlook's «Da: / Inviato:» block).
 */
export function stripQuotedText(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // mail clients wrap «Il giorno … ha scritto:» over two lines
    if (QUOTE_HEADER.test(line) || (/^(?:il |on )/i.test(line) && QUOTE_HEADER.test(`${line} ${lines[i + 1] ?? ""}`))) break;
    if (OUTLOOK_FROM.test(line) && OUTLOOK_NEXT.test(lines[i + 1] ?? "")) break;
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** One line of preview, ≤ 240 characters, preferring the new part of a reply. */
export function makeSnippet(text: string): string {
  const flat = (stripQuotedText(text) || text).replace(/\s+/g, " ").trim();
  const chars = Array.from(flat.slice(0, SNIPPET_MAX * 2));
  return chars.length <= SNIPPET_MAX ? flat : `${chars.slice(0, SNIPPET_MAX - 1).join("").trimEnd()}…`;
}

/** `text` cut to at most `maxBytes` of UTF-8, never inside a character. */
export function truncateUtf8(text: string, maxBytes = BODY_TEXT_MAX_BYTES): { text: string; truncated: boolean } {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= maxBytes) return { text, truncated: false };
  let end = maxBytes;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return { text: new TextDecoder().decode(bytes.subarray(0, end)), truncated: true };
}
