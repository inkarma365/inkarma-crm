import { describe, expect, it } from "vitest";
import { addMonthsClamped, anchorDayFor, annualCents, effectiveLeadDays, nextRenewalKey, type BillingPeriod } from "@/domain/billing-period";
import { effectiveExpiryKey } from "@/domain/domain-expiry";
import { normalizeDomainName } from "@/domain/domain-name";

describe("billing period", () => {
  it("clamps to the month end and keeps the anchor day", () => {
    expect(addMonthsClamped("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsClamped("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsClamped("2027-02-28", 1, 31)).toBe("2027-03-31");
    expect(addMonthsClamped("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonthsClamped("2027-03-10", -3)).toBe("2026-12-10");
  });
  it("moves a renewal by one period", () => {
    expect(nextRenewalKey("2027-02-28", "mensile", "2026-01-31")).toBe("2027-03-31");
    expect(nextRenewalKey("2027-06-30", "annuale")).toBe("2028-06-30");
    expect(nextRenewalKey("2028-02-29", "annuale")).toBe("2029-02-28");
    expect(nextRenewalKey("2027-01-01", "triennale")).toBe("2030-01-01");
  });
  it("keeps the day of a renewal moved off the start day (an add-on aligned to its main service)", () => {
    expect(nextRenewalKey("2027-03-15", "annuale", "2026-12-08")).toBe("2028-03-15");
    expect(nextRenewalKey("2027-04-30", "mensile", "2026-01-31")).toBe("2027-05-31");
  });
  it("takes the anchor of a hand-picked date", () => {
    expect(anchorDayFor("2027-01-31", "2026-12-15")).toBe(31);
    expect(anchorDayFor("2027-02-28", "2026-01-31")).toBe(31); // clamp of the start day
    expect(anchorDayFor("2027-02-28", "2026-12-15")).toBe(28);
    expect(anchorDayFor("2027-04-15", "2026-01-31")).toBe(15);
    expect(anchorDayFor("2027-04-15", null)).toBe(15);
  });
  const series = (from: string, period: BillingPeriod, startedAt: string, anchor?: number) => {
    const out: string[] = [];
    for (let key = from; out.length < 4; ) out.push((key = nextRenewalKey(key, period, startedAt, anchor)));
    return out;
  };
  it("follows the anchor day through short months", () => {
    expect(series("2027-01-31", "mensile", "2026-12-15", 31)).toEqual(["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
  });
  it.each([
    ["mensile", "2026-01-31", "2027-01-31", ["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]],
    ["trimestrale", "2026-08-31", "2026-11-30", ["2027-02-28", "2027-05-31", "2027-08-31", "2027-11-30"]],
    ["annuale", "2026-06-15", "2027-06-15", ["2028-06-15", "2029-06-15", "2030-06-15", "2031-06-15"]],
    ["annuale", "2028-02-29", "2029-02-28", ["2030-02-28", "2031-02-28", "2032-02-29", "2033-02-28"]],
  ] as const)("without a stored anchor a %s service started %s keeps its day", (period, startedAt, from, expected) => {
    expect(series(from, period, startedAt)).toEqual(expected);
  });
  it("annualizes", () => {
    expect(annualCents(1000, "mensile")).toBe(12000);
    expect(annualCents(3000, "trimestrale")).toBe(12000);
    expect(annualCents(9999, "biennale")).toBe(5000);
  });
  it("shortens the lead for short periods", () => {
    expect(effectiveLeadDays(30, "mensile", 7)).toBe(7);
    expect(effectiveLeadDays(30, "trimestrale", 7)).toBe(30);
    expect(effectiveLeadDays(5, "bimestrale", 7)).toBe(5);
  });
});

describe("domain helpers", () => {
  it.each([
    ["https://www.Esempio.it/contatti?x=1", "esempio.it"],
    ["esempio.it.", "esempio.it"],
    ["http://user:pw@shop.esempio.co.uk:8443/", "shop.esempio.co.uk"],
    ["perché.it", "xn--perch-fsa.it"],
    ["localhost", null],
    ["192.168.1.1", null],
    ["-bad.it", null],
    ["", null],
  ])("normalizes %s", (raw, out) => expect(normalizeDomainName(raw)).toBe(out));

  it("uses the later of registry and manual expiry", () => {
    const reg = new Date("2027-05-10T10:00:00Z");
    expect(effectiveExpiryKey({ expiresAt: reg, expiresAtManual: null })).toBe("2027-05-10");
    expect(effectiveExpiryKey({ expiresAt: reg, expiresAtManual: "2027-06-01" })).toBe("2027-06-01");
    expect(effectiveExpiryKey({ expiresAt: new Date("2028-05-10T10:00:00Z"), expiresAtManual: "2027-06-01" })).toBe("2028-05-10");
    expect(effectiveExpiryKey({ expiresAt: null, expiresAtManual: null })).toBeNull();
  });
});
