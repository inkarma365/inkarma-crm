import { describe, expect, it } from "vitest";
import { daysSince, formatEuro } from "@/lib/format";

// Intl puts a narrow/normal no-break space before "€": compare on plain spaces.
const euro = (cents: number) => formatEuro(cents).replace(/[\u00A0\u202F]/g, " ");

describe("formatEuro (Node ICU)", () => {
  it.each([
    [0, "0,00 €"],
    [5, "0,05 €"],
    [99_950, "999,50 €"],
    [125_050, "1.250,50 €"],
    [999_999, "9.999,99 €"],
    [1_000_000, "10.000,00 €"],
    [123_456_789, "1.234.567,89 €"],
    [-125_050, "-1.250,50 €"],
  ])("%i cents → %s", (cents, out) => expect(euro(cents)).toBe(out));
});

describe("daysSince (Europe/Rome calendar days, T9 M5)", () => {
  it("counts calendar days, not 24-hour blocks", () => {
    // 23:30 Rome yesterday → 08:00 Rome today: 8.5 hours, but one calendar day
    expect(daysSince(new Date("2026-12-01T22:30:00Z"), new Date("2026-12-02T07:00:00Z"))).toBe(1);
    // 00:10 → 23:50 the same Rome day: almost 24 hours, still today
    expect(daysSince(new Date("2026-12-01T23:10:00Z"), new Date("2026-12-02T22:50:00Z"))).toBe(0);
  });
  it("uses the Rome date, not UTC, around midnight", () => {
    // 00:30 Rome on 2 Dec is 23:30 UTC on 1 Dec: same Rome day as 10:00 Rome on 2 Dec
    expect(daysSince("2026-12-01T23:30:00Z", new Date("2026-12-02T09:00:00Z"))).toBe(0);
  });
  it("is DST-proof and never negative", () => {
    // across the last Sunday of March (a 23-hour day)
    expect(daysSince(new Date("2026-03-28T12:00:00Z"), new Date("2026-03-30T08:00:00Z"))).toBe(2);
    expect(daysSince(new Date("2026-12-03T09:00:00Z"), new Date("2026-12-02T09:00:00Z"))).toBe(0);
  });
});

describe("format: optional locale", () => {
  it("keeps Italian by default and formats Croatian on request", async () => {
    const { formatDate, formatEuro, formatWhen } = await import("@/lib/format");
    const d = new Date("2026-12-02T09:00:00Z");
    expect(formatDate(d)).toBe("02/12/2026");
    expect(formatDate(d, "it")).toBe("02/12/2026");
    expect(formatDate(d, "hr")).toBe("2. 12. 2026.");
    expect(formatWhen(d, "hr")).toBe("2. 12. 2026. u 10:00");
    expect(euro(125050)).toBe("1.250,50 €");
  });
});
