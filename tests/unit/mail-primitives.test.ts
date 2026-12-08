import { describe, expect, it } from "vitest";
import { formatMailTime } from "@/components/mail/primitives";

// Tuesday 8 December 2026, 10:30 in Rome (UTC+1).
const NOW = new Date("2026-12-08T09:30:00Z");

describe("formatMailTime", () => {
  it("shows the Rome time for today, without a leading zero", () => {
    expect(formatMailTime(new Date("2026-12-08T08:05:00Z"), NOW)).toBe("9:05");
    expect(formatMailTime(new Date("2026-12-07T23:30:00Z"), NOW)).toBe("0:30"); // already the 8th in Rome
  });

  it("says «ieri» for the day before", () => {
    expect(formatMailTime(new Date("2026-12-07T22:59:00Z"), NOW)).toBe("ieri");
  });

  it("uses the weekday within the last six days", () => {
    expect(formatMailTime(new Date("2026-12-06T12:00:00Z"), NOW)).toBe("dom");
    expect(formatMailTime(new Date("2026-12-02T12:00:00Z"), NOW)).toBe("mer");
  });

  it("uses day and month this year, and adds the year before", () => {
    expect(formatMailTime(new Date("2026-12-01T12:00:00Z"), NOW)).toBe("1 dic");
    expect(formatMailTime(new Date("2025-03-15T12:00:00Z"), NOW)).toBe("15 mar 2025");
  });
});
