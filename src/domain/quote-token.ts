import { randomBytes } from "node:crypto";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
export const QUOTE_TOKEN_LENGTH = 26;

/** 16 random bytes in lower-case base32, first 26 characters (130 bits). */
export function newQuoteToken(): string {
  const bytes = randomBytes(17);
  let bits = 0;
  let acc = 0;
  let out = "";
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5 && out.length < QUOTE_TOKEN_LENGTH) {
      out += ALPHABET[(acc >>> (bits - 5)) & 31];
      bits -= 5;
    }
    acc &= (1 << bits) - 1;
  }
  return out;
}

/** Shape check before any query: backfilled tokens (26 hex chars) pass too. */
export function isQuoteToken(s: string): boolean {
  return /^[a-z0-9]{20,40}$/.test(s);
}

/** The canonical customer link of a quote version. */
export function quoteUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/preventivo-${token}`;
}
