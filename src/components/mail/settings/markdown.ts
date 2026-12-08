/**
 * A tiny markdown reader for the knowledge base preview: headings, paragraphs, lists, fenced and
 * inline code, bold and italic. It produces data, never HTML: what it does not know stays text.
 */
export type Inline = { type: "text" | "bold" | "italic" | "code"; text: string };

export type Block =
  | { type: "heading"; level: 1 | 2 | 3 | 4; content: Inline[] }
  | { type: "paragraph"; content: Inline[] }
  | { type: "list"; ordered: boolean; items: Inline[][] }
  | { type: "code"; text: string };

// code first: nothing inside it is read; `_` only between non-word characters (snake_case stays)
const INLINE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\s](?:[^*\n]*[^*\s])?)\*|(?<![\p{L}\p{N}])_([^_\n]+)_(?![\p{L}\p{N}])/gu;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ type: "text", text: text.slice(last, m.index) });
    const [, code, bold, bold2, italic, italic2] = m;
    if (code !== undefined) out.push({ type: "code", text: code });
    else if (bold !== undefined || bold2 !== undefined) out.push({ type: "bold", text: bold ?? bold2 });
    else out.push({ type: "italic", text: italic ?? italic2 });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d{1,4}[.)]\s+(.*)$/;
const FENCE = /^\s*```/;

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", content: parseInline(paragraph.join(" ")) });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !FENCE.test(lines[i])) code.push(lines[i]);
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: "heading", level: Math.min(heading[1].length, 4) as 1 | 2 | 3 | 4, content: parseInline(heading[2]) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flush();
      const ordered = !bullet;
      const item = (bullet ?? numbered)![1];
      const previous = blocks.at(-1);
      // a blank line between two items does not end the list
      if (previous?.type === "list" && previous.ordered === ordered) previous.items.push(parseInline(item));
      else blocks.push({ type: "list", ordered, items: [parseInline(item)] });
      continue;
    }
    // an indented line right after an item continues it
    const previous = blocks.at(-1);
    if (!paragraph.length && previous?.type === "list" && /^\s{2,}/.test(line) && lines[i - 1]?.trim() !== "") {
      previous.items.at(-1)!.push(...parseInline(` ${line.trim()}`));
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}
