import { describe, expect, it } from "vitest";
import { isQuoteToken, newQuoteToken, quoteUrl } from "@/domain/quote-token";

describe("quote token", () => {
  it("is 26 characters of the lower-case base32 alphabet", () => {
    for (let i = 0; i < 50; i++) expect(newQuoteToken()).toMatch(/^[a-z2-7]{26}$/);
  });

  it("does not repeat", () => {
    const seen = new Set(Array.from({ length: 5000 }, newQuoteToken));
    expect(seen.size).toBe(5000);
  });

  it("uses every symbol of the alphabet (no stuck bits)", () => {
    const chars = new Set(Array.from({ length: 400 }, newQuoteToken).join(""));
    expect(chars.size).toBe(32);
  });

  it("isQuoteToken accepts 20-40 lower-case letters and digits, nothing else", () => {
    expect(isQuoteToken(newQuoteToken())).toBe(true);
    expect(isQuoteToken("0123456789abcdef01234567ff")).toBe(true); // the 26 hex characters of the backfill
    for (const bad of ["", "abc", "a".repeat(19), "a".repeat(41), "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abc-defghijklmnopqrstuvwxyz", "../etc/passwd/aaaaaaaaaaaa", "a".repeat(25) + " "]) {
      expect(isQuoteToken(bad), bad).toBe(false);
    }
  });

  it("builds the canonical link", () => {
    expect(quoteUrl("https://crm.example.it/", "abc")).toBe("https://crm.example.it/preventivo-abc");
  });
});
