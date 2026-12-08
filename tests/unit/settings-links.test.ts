import { describe, expect, it } from "vitest";
import { quickLinkSchema, quickLinksSchema } from "@/domain/settings-validation";
import { getSettings, updateSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";

const ok = { label: "T3", url: "https://t3.inkarma.it", adminOnly: false };

describe("quick links", () => {
  it("accepts http and https links and trims", () => {
    expect(quickLinkSchema.parse(ok)).toEqual(ok);
    expect(quickLinkSchema.parse({ label: " Docs ", url: " http://example.com/a?b=1 ", adminOnly: true }))
      .toEqual({ label: "Docs", url: "http://example.com/a?b=1", adminOnly: true });
  });

  it.each([
    ["javascript:alert(1)"], ["data:text/html,<b>x</b>"], ["ftp://example.com"], ["not a url"], ["//example.com"], [""],
  ])("rejects url %j", (url) => {
    expect(quickLinkSchema.safeParse({ ...ok, url }).success).toBe(false);
  });

  it("rejects empty and too long labels, extra keys and a url over 500 characters", () => {
    expect(quickLinkSchema.safeParse({ ...ok, label: "   " }).success).toBe(false);
    expect(quickLinkSchema.safeParse({ ...ok, label: "x".repeat(41) }).success).toBe(false);
    expect(quickLinkSchema.safeParse({ ...ok, label: "x".repeat(40) }).success).toBe(true);
    expect(quickLinkSchema.safeParse({ ...ok, url: `https://e.it/${"a".repeat(500)}` }).success).toBe(false);
    expect(quickLinkSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(quickLinkSchema.safeParse({ label: "x", url: ok.url }).success).toBe(false);
  });

  it("allows at most 20 links", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...ok, label: `L${i}` }));
    expect(quickLinksSchema.safeParse(many(20)).success).toBe(true);
    expect(quickLinksSchema.safeParse(many(21)).success).toBe(false);
  });

  it("defaults to no links, round-trips, and a shorter list replaces the stored one", () => {
    const db = createTestDb();
    expect(getSettings(db).links).toEqual([]);
    const a = { ...ok, label: "A" };
    const b = { label: "B", url: "http://b.example", adminOnly: true };
    expect(updateSettings(db, { links: [a, b] }).links).toEqual([a, b]);
    expect(getSettings(db).links).toEqual([a, b]);
    expect(updateSettings(db, { links: [b] }).links).toEqual([b]);
    expect(updateSettings(db, { staleDays: 9 }).links).toEqual([b]); // other patches leave it alone
    expect(updateSettings(db, { links: [] }).links).toEqual([]);
  });

  it("refuses a bad link in updateSettings", () => {
    expect(() => updateSettings(createTestDb(), { links: [{ ...ok, url: "javascript:alert(1)" }] })).toThrow();
  });
});
