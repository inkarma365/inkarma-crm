import { describe, expect, it } from "vitest";
import { htmlTooTangled, MAX_HTML_DEPTH, stripTags } from "@/domain/mail/html-shape";
import { sanitizeEmailHtml } from "@/server/mail/sanitize";
import { htmlToPlainText } from "@/server/mail/sync";

const clean = (html: string) => sanitizeEmailHtml(html, { allowRemoteImages: false, cidUrl: () => null });
const timed = <T>(run: () => T): [T, number] => {
  const start = performance.now();
  const result = run();
  return [result, performance.now() - start];
};

describe("htmlTooTangled", () => {
  it("lets ordinary email HTML through, sloppy closing included", () => {
    const newsletter = `<html><body>${"<table><tr><td><p>Ciao<br>a tutti<td>x</table>".repeat(500)}</body></html>`;
    expect(htmlTooTangled(newsletter)).toBe(false);
    expect(htmlTooTangled("<div><span>x</span></div></div></div>")).toBe(false);
    expect(htmlTooTangled(`${"<div>".repeat(MAX_HTML_DEPTH)}x${"</div>".repeat(MAX_HTML_DEPTH)}`)).toBe(false);
  });

  it("stops hostile depth and floods of closing tags", () => {
    expect(htmlTooTangled("<div>".repeat(MAX_HTML_DEPTH + 1))).toBe(true);
    expect(htmlTooTangled("</b>".repeat(5_000))).toBe(true);
  });
});

describe("stripTags", () => {
  it("keeps the text, with blocks on their own lines and entities decoded", () => {
    expect(stripTags("<p>Ciao &amp; grazie</p><div>Prezzo &lt;10&euro; &#8364;5</div>   \n\n\n\nFine")).toBe(
      "Ciao & grazie\n\nPrezzo <10&euro; €5\n\nFine",
    );
  });

  it("stays fast on a long run of spaces", () => {
    const [, ms] = timed(() => stripTags(`x${" ".repeat(300_000)}y`));
    expect(ms).toBeLessThan(500);
  });
});

describe("hostile HTML does not block the process", () => {
  const deep = `${"<div>".repeat(60_000)}profondo${"</div>".repeat(60_000)}`;

  it("converts deep nesting to text quickly", () => {
    const [text, ms] = timed(() => htmlToPlainText(deep));
    expect(text).toContain("profondo");
    expect(ms).toBeLessThan(1_000);
  });

  it("shows deep nesting as plain text quickly", () => {
    const [result, ms] = timed(() => clean(deep));
    expect(result.html).toContain("<pre>");
    expect(result.html).toContain("profondo");
    expect(ms).toBeLessThan(1_000);
  });

  it("does not lay out huge table spans", () => {
    const [, ms] = timed(() => htmlToPlainText(`<table><tr><td colspan="100000000">x</td></tr></table>`.repeat(20)));
    expect(ms).toBeLessThan(1_000);
  });

  it("finds unclosed style blocks in linear time", () => {
    const [, ms] = timed(() => clean(`<style>${"a{}".repeat(10)}${"<style>".repeat(40_000)}`));
    expect(ms).toBeLessThan(2_000);
  });

  it("reads url( followed by a long run of spaces in linear time", () => {
    const [, ms] = timed(() => clean(`<style>a{background:url(${" ".repeat(150_000)}</style><p>x</p>`));
    expect(ms).toBeLessThan(2_000);
  });
});

describe("CSS cleaning", () => {
  it("does not let a removed @import close up into a new one", () => {
    const html = clean("<style>@im@import x;port url(https://evil.example/a.css);</style><p>x</p>").html;
    expect(html.toLowerCase()).not.toContain("@import");
    expect(html).not.toContain("evil.example");
  });

  it("drops an empty url() without breaking the rule", () => {
    expect(clean("<style>a{background:url() red}</style><p>x</p>").html).toContain("background:none red");
  });
});
