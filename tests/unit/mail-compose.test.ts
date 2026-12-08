import { describe, expect, it } from "vitest";
import { defaultMonogram, MAILBOX_COLORS, STAMP_BG, STAMP_TEXT } from "@/domain/mail/colors";
import { quoteForReply, renderOutgoing } from "@/domain/mail/outgoing";
import { ftsMatchExpression, parseSearchQuery } from "@/domain/mail/search-query";
import { MAILBOX_COLOR_KEYS } from "@/domain/mail/types";

const inner = (body: string) => renderOutgoing(body).html.replace(/^<div[^>]*>|<\/div>$/g, "");

describe("renderOutgoing", () => {
  it("renders paragraphs, line breaks, bold, italic, lists and links", () => {
    expect(inner("Gentile Anna,\ngrazie.\n\nEcco **cosa** *include*:\n- hosting\n- dominio")).toBe(
      "<p>Gentile Anna,<br>grazie.</p>\n<p>Ecco <strong>cosa</strong> <em>include</em>:</p>\n<ul><li>hosting</li><li>dominio</li></ul>",
    );
    expect(inner("Vedi https://example.com/a_*b*?x=1&y=2.")).toBe(
      '<p>Vedi <a href="https://example.com/a_*b*?x=1&amp;y=2">https://example.com/a_*b*?x=1&amp;y=2</a>.</p>',
    );
    expect(inner("(vedi [la pagina](https://example.com/wiki_(x)))")).toBe(
      '<p>(vedi <a href="https://example.com/wiki_(x)">la pagina</a>)</p>',
    );
    expect(inner("2 * 3 * 4 e a*b*c")).toBe("<p>2 * 3 * 4 e a*b*c</p>");
  });

  it("escapes everything else and keeps other schemes as text", () => {
    const html = inner('<script>alert("x")</script> <img src=x onerror=1> [clic](javascript:alert(1)) [d](data:text/html,x) http://example.com');
    expect(html).not.toMatch(/<script|<img|<a /);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("[clic](javascript:alert(1))");
    const quoted = inner('https://example.com/"onmouseover="x');
    expect(quoted).toContain('<a href="https://example.com/">');
    expect(quoted).toContain("&quot;onmouseover=&quot;x");
    expect(inner("[<b>](https://example.com)")).toBe('<p><a href="https://example.com">&lt;b&gt;</a></p>');
    expect(inner("a\u00000\u0000b https://example.com")).toBe('<p>a0b <a href="https://example.com">https://example.com</a></p>');
  });

  it("builds the text part and appends signature and quote", () => {
    const { text, html } = renderOutgoing(
      "Ecco **il** [listino](https://example.com/l).\r\n",
      "Mario <Rossi>\ninKarma",
      "Il giorno x ha scritto:\n> **ciao**",
    );
    expect(text).toBe("Ecco il listino (https://example.com/l).\n\n-- \nMario <Rossi>\ninKarma\n\nIl giorno x ha scritto:\n> **ciao**");
    expect(html).toContain("-- <br>Mario &lt;Rossi&gt;<br>inKarma");
    expect(html).toMatch(/<blockquote[^>]*>Il giorno x ha scritto:<br>&gt; \*\*ciao\*\*<\/blockquote>/);
    expect(renderOutgoing("solo testo").text).toBe("solo testo");
  });

  it("quotes the original with the Rome date", () => {
    const quote = quoteForReply({
      fromName: "Anna",
      fromAddress: "anna@example.com",
      date: new Date("2026-12-02T09:05:00Z"),
      bodyText: "Ciao\n\n> prima",
    });
    expect(quote).toBe("Il giorno 2 dicembre 2026 alle ore 10:05 Anna <anna@example.com> ha scritto:\n> Ciao\n>\n>> prima");
    expect(quoteForReply({ fromAddress: "a@x.it", date: new Date("2026-07-01T22:30:00Z") })).toBe(
      "Il giorno 2 luglio 2026 alle ore 00:30 <a@x.it> ha scritto:",
    );
  });
});

describe("search query", () => {
  it("reads the operators", () => {
    expect(
      parseSearchQuery('da:rossi a:info@example.com oggetto:"rinnovo dominio" ha:allegati è:nonletta è:stella categoria:Fornitore prima:2026-11-01 dopo:2026-10-01 fattura "da pagare"'),
    ).toEqual({
      words: ["fattura"],
      phrases: ["da pagare"],
      from: ["rossi"],
      to: ["info@example.com"],
      subject: ["rinnovo dominio"],
      hasAttachments: true,
      unread: true,
      flagged: true,
      category: "fornitore",
      before: "2026-11-01",
      after: "2026-10-01",
    });
  });

  it("keeps unknown or invalid operators as text", () => {
    const q = parseSearchQuery("https://example.com ore:10 prima:domani categoria:boh ha:fretta da:");
    expect(q.words).toEqual(["https://example.com", "ore:10", "prima:domani", "categoria:boh", "ha:fretta", "da:"]);
    expect(q.before).toBeUndefined();
    expect(q.category).toBeUndefined();
    // a decomposed accent (macOS keyboards) is the same operator
    expect(parseSearchQuery("è:stella").flagged).toBe(true);
  });

  it("builds the FTS expression", () => {
    expect(ftsMatchExpression(parseSearchQuery('preven "a b" da:x oggetto:y'))).toBe('"preven"* AND "a b" AND people : "x"* AND subject : "y"*');
    expect(ftsMatchExpression(parseSearchQuery("ha:allegati --"))).toBeNull();
  });
});

describe("colors and monogram", () => {
  it("monograms", () => {
    expect(defaultMonogram("Amministrazione")).toBe("Am");
    expect(defaultMonogram("Domini e hosting")).toBe("Dh");
    expect(defaultMonogram("info")).toBe("In");
    expect(defaultMonogram("è")).toBe("È");
    expect(defaultMonogram("  —  ")).toBe("?");
  });

  /** OKLCH → relative luminance (sRGB, clipped). */
  function luminance(color: string): number {
    const [L, C, h] = color.slice(6, -1).split(" ").map(Number);
    const a = C * Math.cos((h * Math.PI) / 180);
    const b = C * Math.sin((h * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const clip = (x: number) => Math.min(1, Math.max(0, x));
    return (
      0.2126 * clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) +
      0.7152 * clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) +
      0.0722 * clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
    );
  }
  const contrast = (x: string, y: string) => {
    const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
    return (hi + 0.05) / (lo + 0.05);
  };

  it("one entry per key, readable text, classes matching the values", () => {
    expect(MAILBOX_COLORS.map((c) => c.key)).toEqual([...MAILBOX_COLOR_KEYS]);
    const cls = (v: string) => `[${v.replaceAll(" ", "_")}]`;
    for (const c of MAILBOX_COLORS) {
      expect(contrast(c.light, c.text), `${c.key} light`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.dark, c.textDark), `${c.key} dark`).toBeGreaterThanOrEqual(4.49);
      expect(STAMP_BG[c.key]).toBe(`bg-${cls(c.light)} dark:bg-${cls(c.dark)}`);
      expect(STAMP_TEXT[c.key]).toBe(
        c.text === c.textDark ? `text-${cls(c.text)}` : `text-${cls(c.text)} dark:text-${cls(c.textDark)}`,
      );
    }
  });
});
