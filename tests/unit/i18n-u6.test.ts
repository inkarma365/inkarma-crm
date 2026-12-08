import { describe, expect, it } from "vitest";
import { PLURAL } from "@/i18n/define";
import mailClient from "@/i18n/messages/mail-client";
import mailCompose from "@/i18n/messages/mail-compose";
import mailDesk from "@/i18n/messages/mail-desk";
import { formatMailTime } from "@/components/mail/primitives";

const SAME_OK = new Set(["inKarma", "CRM", "Email", "OK", "PDF", "ICS", "URL", "IMAP", "SMTP", "AI", "Marketing", "Online", "Status", "Brief", "Newsletter", "Spam", "Web", "SMS", "API", "PEC", "Google", "Gmail"]);

function same(a: unknown, b: unknown, path: string, out: string[]) {
  if (typeof a === "string") {
    if (a === b && !SAME_OK.has(a)) out.push(`${path}: ${a}`);
    return;
  }
  const l = a as Record<string, unknown>;
  const r = b as Record<string, unknown>;
  if (l[PLURAL as unknown as string]) return;
  for (const k of Object.keys(l)) same(l[k], r[k], `${path}.${k}`, out);
}

describe("U6 mail catalogs", () => {
  for (const [name, c] of Object.entries({ mailClient, mailCompose, mailDesk })) {
    it(`${name}: hr differs from it`, () => {
      const out: string[] = [];
      same(c.it, c.hr, name, out);
      expect(out).toEqual([]);
    });
  }
  it("formats times per locale", () => {
    const d = new Date("2026-03-04T10:30:00Z");
    const now = new Date("2026-03-04T12:00:00Z");
    expect(formatMailTime(d, now)).toBe(formatMailTime(d, now, "it"));
    expect(formatMailTime(d, now, "hr")).toBe(formatMailTime(d, now, "it"));
    const old = new Date("2026-01-10T10:30:00Z");
    expect(formatMailTime(old, now, "hr")).not.toBe(formatMailTime(old, now, "it"));
  });
});
