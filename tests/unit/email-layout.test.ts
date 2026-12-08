import { describe, expect, it } from "vitest";
import { BRAND_COLOR, brandFromSettings, type Brand } from "@/server/email/brand";
import { escapeHtml, renderEmail } from "@/server/email/layout";
import { DEFAULT_SETTINGS } from "@/domain/defaults";

const brand: Brand = brandFromSettings(DEFAULT_SETTINGS);

describe("brandFromSettings", () => {
  it("takes the name and company data from the settings, with the brand colour", () => {
    expect(brand.name).toBe("inKarma");
    expect(brand.color).toBe(BRAND_COLOR);
    expect(brand.company.vat).toBe(DEFAULT_SETTINGS.company.vat);
  });
});

describe("renderEmail", () => {
  it("escapes markup and quotes in the body, the button label and the footer note", () => {
    const { html, text } = renderEmail(
      {
        body: 'Ciao <script>alert("x")</script> & "amici" \'qui\'',
        button: { label: '<b>"Vai"</b>', url: "https://example.com/a" },
        footerNote: "<img src=x onerror=alert(1)>",
      },
      brand,
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &quot;amici&quot; &#39;qui&#39;");
    expect(html).toContain("&lt;b&gt;&quot;Vai&quot;&lt;/b&gt;");
    // the text part is plain text: nothing to escape
    expect(text).toContain('Ciao <script>alert("x")</script>');
  });

  it("escapes the brand name", () => {
    const { html } = renderEmail({ body: "x" }, { ...brand, name: "A&B <Studio>" });
    expect(html).toContain("A&amp;B &lt;Studio&gt;");
    expect(html).not.toContain("<Studio>");
  });

  it("links only http(s) URLs, leaves trailing punctuation outside, escapes the href", () => {
    const { html } = renderEmail(
      { body: 'Vedi https://example.com/a?x=1&y=2. Poi javascript:alert(1) e ftp://example.com e http://example.org/"onmouseover="x' },
      brand,
    );
    expect(html).toContain('<a href="https://example.com/a?x=1&amp;y=2"');
    expect(html).toContain("</a>. Poi");
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain('href="ftp');
    expect(html).not.toContain('onmouseover="x"');
  });

  it("splits paragraphs on blank lines and keeps single line breaks as <br>", () => {
    const { html } = renderEmail({ body: "Prima riga\nseconda riga\n\n\nNuovo paragrafo" }, brand);
    expect(html).toContain("Prima riga<br>seconda riga</p>");
    expect(html).toContain("Nuovo paragrafo</p>");
    expect((html.match(/<p style="margin:0 0 16px/g) ?? []).length).toBe(2);
  });

  it("renders a table button above the sign-off and repeats it in the text part", () => {
    const { html, text } = renderEmail(
      { body: "Gentile Mario,\n\nil progetto è pronto.\n\nUn cordiale saluto,\nIl team di inKarma", button: { label: "Segui il progetto", url: "https://crm.example.it/s/abc" } },
      brand,
    );
    expect(html).toMatch(/<table[^>]*role="presentation"[^>]*>[\s\S]*bgcolor="#5b2be0"[\s\S]*<a href="https:\/\/crm\.example\.it\/s\/abc"[^>]*>Segui il progetto<\/a>/);
    expect(html.indexOf("Segui il progetto")).toBeLessThan(html.indexOf("Il team di inKarma"));
    expect(html.indexOf("Segui il progetto")).toBeGreaterThan(html.indexOf("il progetto è pronto"));
    expect(text).toContain("Segui il progetto: https://crm.example.it/s/abc");
  });

  it("does not repeat the button URL in the text when the body already has it", () => {
    const { text } = renderEmail({ body: "Apri https://crm.example.it/s/abc", button: { label: "Vai", url: "https://crm.example.it/s/abc" } }, brand);
    expect(text.match(/crm\.example\.it\/s\/abc/g)).toHaveLength(1);
  });

  it("drops a button whose URL is not http(s)", () => {
    const { html, text } = renderEmail({ body: "x", button: { label: "Clicca", url: "javascript:alert(1)" } }, brand);
    expect(html).not.toContain("Clicca");
    expect(text).not.toContain("Clicca");
  });

  it("omits empty company fields from the footer (html and text)", () => {
    const sparse: Brand = { ...brand, company: { legalName: "", vat: "", address: "Via Roma 1, Ferrara", phone: "", email: "", website: "" } };
    const { html, text } = renderEmail({ body: "x" }, sparse);
    expect(html).toContain("Via Roma 1, Ferrara");
    expect(html).not.toContain("P.IVA");
    expect(html).not.toContain("Tel.");
    expect(text).toBe("x\n\n--\nVia Roma 1, Ferrara\n");

    const none: Brand = { ...brand, company: { legalName: "", vat: "", address: "", phone: "", email: "", website: "" } };
    const bare = renderEmail({ body: "x" }, none);
    expect(bare.text).toBe("x\n");
    expect(bare.html).not.toContain("border-top");
  });

  it("writes every filled company field in the footer, and the footer note first", () => {
    const { html, text } = renderEmail({ body: "x", footerNote: "Notifica automatica del CRM inKarma" }, brand);
    for (const v of [DEFAULT_SETTINGS.company.legalName, "P.IVA 02211980384", DEFAULT_SETTINGS.company.address, "Tel. +39 351 335 7923", DEFAULT_SETTINGS.company.email]) {
      expect(html).toContain(escapeHtml(v));
      expect(text).toContain(v);
    }
    expect(text.indexOf("Notifica automatica")).toBeLessThan(text.indexOf("P.IVA"));
    expect(html).toContain('href="https://inkarma.it"');
  });

  it("hides the preheader and omits it when empty", () => {
    const withPre = renderEmail({ body: "x", preheader: "Anteprima <b>nascosta</b>" }, brand);
    expect(withPre.html).toMatch(/<div style="display:none;[^"]*">Anteprima &lt;b&gt;nascosta&lt;\/b&gt;/);
    expect(withPre.text).not.toContain("Anteprima");
    expect(renderEmail({ body: "x" }, brand).html).not.toContain("display:none");
  });

  it("is a 600 px, lang=it, light-only document with inline CSS and no remote images", () => {
    const { html } = renderEmail({ body: "x" }, brand);
    expect(html).toContain('<html lang="it"');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<meta name="color-scheme" content="light">');
    expect(html).toContain("max-width:600px");
    expect(html).not.toMatch(/<img|<style|<link|url\(/i);
  });

  it("ignores a brand colour that is not #rrggbb", () => {
    const { html } = renderEmail({ body: "x", button: { label: "Vai", url: "https://example.com" } }, { ...brand, color: 'red;" onload="x' });
    expect(html).not.toContain("onload");
    expect(html).toContain(BRAND_COLOR);
  });
});

describe("renderEmail with a logo", () => {
  const withLogo: Brand = { ...brand, logo: { cid: "logo@crm", mime: "image/png", bytes: Buffer.from("png"), width: 600, height: 150 } };

  it("shows the inline logo in a white header over a thin brand line, sized from the proportions", () => {
    const { html, text } = renderEmail({ body: "Ciao" }, withLogo);
    expect(html).toContain('<img src="cid:logo@crm" alt="inKarma" height="40" width="160"');
    expect(html).toContain(`bgcolor="${BRAND_COLOR}" height="3"`);
    // the name band is gone, the text alternative is unchanged
    expect(html).not.toContain("font-size:20px;font-weight:bold");
    expect(text).toBe(renderEmail({ body: "Ciao" }, brand).text);
  });

  it("points the image at a public URL for the settings preview", () => {
    const { html } = renderEmail({ body: "x" }, withLogo, { logoSrc: "https://crm.example.it/brand/logo/abc" });
    expect(html).toContain('src="https://crm.example.it/brand/logo/abc"');
    expect(html).not.toContain("cid:");
  });

  it("falls back to the text band for an unsafe logo source, and without a logo", () => {
    expect(renderEmail({ body: "x" }, withLogo, { logoSrc: "javascript:alert(1)" }).html).not.toContain("<img");
    const plain = renderEmail({ body: "x" }, brand).html;
    expect(plain).not.toContain("<img");
    expect(plain).toContain("font-size:20px;font-weight:bold");
  });

  it("escapes the company name in alt", () => {
    expect(renderEmail({ body: "x" }, { ...withLogo, name: 'A"><b>' }).html).toContain('alt="A&quot;&gt;&lt;b&gt;"');
  });
});
