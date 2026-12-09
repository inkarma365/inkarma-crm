import { describe, expect, it } from "vitest";
import { PLURAL } from "@/i18n/define";
export const SAME_OK = new Set(["inKarma", "CRM", "Email", "OK", "PDF", "ICS", "URL", "IMAP", "SMTP", "AI", "Marketing", "Online", "Status", "Brief", "Newsletter", "Google Calendar", "Phishing", "SSL/TLS", "STARTTLS", "OAuth", "Spam", "Web", "SMS", "Hosting", "Server", "Domain", "DNS", "SSL", "API", "SEO", "PEC", "SDI", "IP", "PayPal", "Google", "Gmail", "Hetzner Storage Box", "REA"]);
const placeholders = (s: string) => [...s.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]).sort();
describe("translation catalogs", () => {
  const catalogs = import.meta.glob<{ default: { it: unknown; hr: unknown } }>("../../src/i18n/messages/*.ts");
  for (const [file, load] of Object.entries(catalogs)) it(file, async () => {
    const catalog = await load();
    const ns = catalog.default;
    function check(a: unknown, b: unknown, path: string) {
      if (typeof a === "string") { expect(typeof b, path).toBe("string"); const value = b as string; expect(value.trim(), path).not.toBe(""); expect(placeholders(value), path).toEqual(placeholders(a)); if (!SAME_OK.has(a)) expect(value, path).not.toBe(a); /* {{...}} are template variable names, not prose */ expect(` ${value.toLowerCase().replace(/\{\{[^{}]*\}\}/g, "")} `, path).not.toMatch(/\b(?:il|della|degli|non|per)\b|(?:^|\s)è(?:\s|$)|progett|client|salva|annulla/i); return; }
      const left = a as Record<string | symbol, unknown>; const right = b as Record<string | symbol, unknown>;
      if (left[PLURAL]) { expect(right[PLURAL], path).toBe(true); expect(Object.keys(right).sort()).toEqual(["few", "one", "other"]); for (const form of ["one", "few", "other"]) { expect(String(right[form]), `${path}.${form}`).toContain("{count}"); check(left[form] ?? left.other, right[form], `${path}.${form}`); } return; }
      expect(Object.keys(right).sort(), path).toEqual(Object.keys(left).sort()); for (const key of Object.keys(left)) check(left[key], right[key], `${path}.${key}`);
    }
    check(ns.it, ns.hr, file);
  }, 30000);
});
