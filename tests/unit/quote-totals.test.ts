import { describe, expect, it } from "vitest";
import { formatQuoteAmount, quoteBreakdown, quoteTotals } from "@/domain/quote-totals";

describe("quoteTotals", () => {
  it("splits net, VAT and gross", () => {
    expect(quoteTotals(100_000, 22)).toEqual({ net: 100_000, vat: 22_000, gross: 122_000 });
  });

  it("rounds the VAT to the cent (half up)", () => {
    expect(quoteTotals(12_345, 22)).toEqual({ net: 12_345, vat: 2_716, gross: 15_061 }); // 2715.9
    expect(quoteTotals(2_500, 22).vat).toBe(550);
    expect(quoteTotals(1, 22).vat).toBe(0); // 0.22
    expect(quoteTotals(3, 22).vat).toBe(1); // 0.66
    expect(quoteTotals(25, 10).vat).toBe(3); // 2.5 rounds up
  });

  it("rate 0 adds nothing", () => {
    expect(quoteTotals(99_999, 0)).toEqual({ net: 99_999, vat: 0, gross: 99_999 });
  });
});

describe("formatQuoteAmount", () => {
  it("company: net with '+ IVA'", () => {
    expect(formatQuoteAmount(100_000, "azienda", 22)).toMatch(/^1\.000,00\s€ \+ IVA$/);
  });

  it("private person: gross 'IVA inclusa'", () => {
    expect(formatQuoteAmount(100_000, "privato", 22)).toMatch(/^1\.220,00\s€ IVA inclusa$/);
  });

  it("rate 0: the plain amount for both", () => {
    expect(formatQuoteAmount(100_000, "azienda", 0)).toMatch(/^1\.000,00\s€$/);
    expect(formatQuoteAmount(100_000, "privato", 0)).toMatch(/^1\.000,00\s€$/);
  });
});

describe("quoteBreakdown", () => {
  it("company: net headline, three rows", () => {
    const b = quoteBreakdown(100_000, "azienda", 22);
    expect(b.headline).toMatch(/^1\.000,00\s€$/);
    expect(b.headlineNote).toBe("+ IVA");
    expect(b.rows.map((r) => r.label)).toEqual(["Imponibile", "IVA 22%", "Totale"]);
    expect(b.rows[2].value).toMatch(/^1\.220,00\s€$/);
  });

  it("private: gross headline", () => {
    const b = quoteBreakdown(100_000, "privato", 22);
    expect(b.headline).toMatch(/^1\.220,00\s€$/);
    expect(b.headlineNote).toBe("IVA inclusa");
  });

  it("rate 0: no rows, no note", () => {
    expect(quoteBreakdown(100_000, "privato", 0)).toMatchObject({ headlineNote: "", rows: [] });
  });
});
