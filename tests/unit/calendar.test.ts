import { describe, expect, it } from "vitest";
import {
  addDaysKey,
  isDateKey,
  minutesOfRomeDay,
  romeDateKey,
  romeTime,
  romeToUtc,
  weekdayIndex,
} from "@/domain/rome-time";
import {
  eventDayKeys,
  groupByDay,
  hourBounds,
  monthWeeks,
  parseCalendarParams,
  timedLayout,
  viewRange,
  type CalendarItem,
} from "@/domain/calendar";

function item(o: Partial<CalendarItem> & Pick<CalendarItem, "startsAt">): CalendarItem {
  return { id: o.id ?? "e", endsAt: null, allDay: false, ...o };
}

describe("Europe/Rome time helpers", () => {
  it("converts wall time to UTC and back, on both sides of the DST changes", () => {
    expect(romeToUtc("2026-12-02", "10:00").toISOString()).toBe("2026-12-02T09:00:00.000Z");
    expect(romeToUtc("2026-07-01", "10:00").toISOString()).toBe("2026-07-01T08:00:00.000Z");
    expect(romeToUtc("2026-10-25", "00:00").toISOString()).toBe("2026-10-24T22:00:00.000Z");
    expect(romeToUtc("2026-10-26", "00:00").toISOString()).toBe("2026-10-25T23:00:00.000Z");
    expect(romeToUtc("2027-03-28", "00:00").toISOString()).toBe("2027-03-27T23:00:00.000Z");
    expect(romeToUtc("2027-03-29", "00:00").toISOString()).toBe("2027-03-28T22:00:00.000Z");
    for (const [k, t] of [["2026-10-25", "10:00"], ["2027-03-28", "10:00"], ["2026-12-31", "23:59"]] as const) {
      const d = romeToUtc(k, t);
      expect(romeDateKey(d)).toBe(k);
      expect(romeTime(d)).toBe(t);
    }
  });

  it("a wall time skipped by the March change moves forward", () => {
    const d = romeToUtc("2027-03-28", "02:30");
    expect(romeDateKey(d)).toBe("2027-03-28");
    expect(romeTime(d)).toBe("03:30");
  });

  it("day keys: validation, arithmetic, weekday (Monday = 0)", () => {
    expect(isDateKey("2026-12-02")).toBe(true);
    expect(isDateKey("2026-02-30")).toBe(false);
    expect(isDateKey("2026-1-2")).toBe(false);
    expect(isDateKey("x")).toBe(false);
    expect(addDaysKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysKey("2026-10-25", 1)).toBe("2026-10-26");
    expect(addDaysKey("2027-03-01", -1)).toBe("2027-02-28");
    expect(weekdayIndex("2026-11-30")).toBe(0);
    expect(weekdayIndex("2026-12-06")).toBe(6);
  });

  it("late evening is still the same Rome day (not the UTC one)", () => {
    expect(romeDateKey(new Date("2026-10-24T21:30:00Z"))).toBe("2026-10-24"); // 23:30 CEST
    expect(romeDateKey(new Date("2026-12-02T23:30:00Z"))).toBe("2026-12-03"); // 00:30 CET
  });
});

describe("calendar views", () => {
  it("month grid starts on Monday and covers whole weeks", () => {
    const weeks = monthWeeks("2026-12-15");
    expect(weeks[0][0]).toBe("2026-11-30");
    expect(weeks.at(-1)!.at(-1)).toBe("2027-01-03");
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks).toHaveLength(5);
    expect(monthWeeks("2027-02-10")).toHaveLength(4); // Feb 2027 starts on Monday, 28 days
  });

  it("view ranges are Rome midnights, so a DST week is 7 days + 1 hour", () => {
    const w = viewRange("settimana", "2026-10-21");
    expect(w.startKey).toBe("2026-10-19");
    expect(w.endKey).toBe("2026-10-26");
    expect(w.from.toISOString()).toBe("2026-10-18T22:00:00.000Z");
    expect(w.to.toISOString()).toBe("2026-10-25T23:00:00.000Z");
    expect(w.to.getTime() - w.from.getTime()).toBe(7 * 86_400_000 + 3_600_000);
    const m = viewRange("settimana", "2027-03-28");
    expect(m.to.getTime() - m.from.getTime()).toBe(7 * 86_400_000 - 3_600_000);
    const a = viewRange("agenda", "2026-12-02");
    expect([a.startKey, a.endKey]).toEqual(["2026-12-02", "2026-12-16"]);
    const mo = viewRange("mese", "2026-12-02");
    expect([mo.startKey, mo.endKey]).toEqual(["2026-11-30", "2027-01-04"]);
  });

  it("events land on their Rome day across the DST changes", () => {
    const lateOct = item({ startsAt: romeToUtc("2026-10-24", "23:30"), endsAt: romeToUtc("2026-10-24", "23:59") });
    expect(eventDayKeys(lateOct)).toEqual(["2026-10-24"]);
    const allDayOct = item({ allDay: true, startsAt: romeToUtc("2026-10-25", "00:00"), endsAt: romeToUtc("2026-10-26", "00:00") });
    expect(eventDayKeys(allDayOct)).toEqual(["2026-10-25"]);
    const allDayMar = item({ allDay: true, startsAt: romeToUtc("2027-03-28", "00:00"), endsAt: romeToUtc("2027-03-29", "00:00") });
    expect(eventDayKeys(allDayMar)).toEqual(["2027-03-28"]);
    const twoDays = item({ allDay: true, startsAt: romeToUtc("2026-10-24", "00:00"), endsAt: romeToUtc("2026-10-26", "00:00") });
    expect(eventDayKeys(twoDays)).toEqual(["2026-10-24", "2026-10-25"]);
    const noEnd = item({ startsAt: romeToUtc("2026-12-02", "10:00") });
    expect(eventDayKeys(noEnd)).toEqual(["2026-12-02"]);
  });

  it("groupByDay puts all-day events first, then by start, within the range", () => {
    const a = item({ id: "a", startsAt: romeToUtc("2026-10-25", "15:00"), endsAt: romeToUtc("2026-10-25", "16:00") });
    const b = item({ id: "b", startsAt: romeToUtc("2026-10-25", "09:00"), endsAt: romeToUtc("2026-10-25", "10:00") });
    const c = item({ id: "c", allDay: true, startsAt: romeToUtc("2026-10-25", "00:00"), endsAt: romeToUtc("2026-10-26", "00:00") });
    const outside = item({ id: "x", startsAt: romeToUtc("2026-10-30", "09:00") });
    const g = groupByDay([a, b, c, outside], "2026-10-19", "2026-10-26");
    expect(g.get("2026-10-25")!.map((e) => e.id)).toEqual(["c", "b", "a"]);
    expect(g.has("2026-10-30")).toBe(false);
  });

  it("week layout uses wall-clock minutes on DST days", () => {
    expect(minutesOfRomeDay(romeToUtc("2026-10-25", "10:00"))).toBe(600);
    expect(minutesOfRomeDay(romeToUtc("2027-03-28", "10:00"))).toBe(600);
    const oct = item({ id: "o", startsAt: romeToUtc("2026-10-25", "10:00"), endsAt: romeToUtc("2026-10-25", "11:30") });
    const [blk] = timedLayout([oct], "2026-10-25");
    expect(blk).toMatchObject({ startMin: 600, endMin: 690, lane: 0, lanes: 1 });
    const mar = item({ id: "m", startsAt: romeToUtc("2027-03-28", "08:00"), endsAt: romeToUtc("2027-03-28", "09:00") });
    expect(timedLayout([mar], "2027-03-28")[0]).toMatchObject({ startMin: 480, endMin: 540 });
  });

  it("overlapping events share the column in lanes; a night event is clipped to the day", () => {
    const a = item({ id: "a", startsAt: romeToUtc("2026-12-02", "10:00"), endsAt: romeToUtc("2026-12-02", "11:00") });
    const b = item({ id: "b", startsAt: romeToUtc("2026-12-02", "10:30"), endsAt: romeToUtc("2026-12-02", "12:00") });
    const c = item({ id: "c", startsAt: romeToUtc("2026-12-02", "12:00"), endsAt: romeToUtc("2026-12-02", "13:00") });
    const night = item({ id: "n", startsAt: romeToUtc("2026-12-02", "22:00"), endsAt: romeToUtc("2026-12-03", "02:00") });
    const l = timedLayout([a, b, c, night], "2026-12-02");
    const by = Object.fromEntries(l.map((x) => [x.item.id, x]));
    expect(by.a).toMatchObject({ lane: 0, lanes: 2 });
    expect(by.b).toMatchObject({ lane: 1, lanes: 2 });
    expect(by.c).toMatchObject({ lane: 0, lanes: 1 });
    expect(by.n).toMatchObject({ startMin: 22 * 60, endMin: 24 * 60 });
    expect(timedLayout([night], "2026-12-03")[0]).toMatchObject({ startMin: 0, endMin: 120 });
  });

  it("hour bounds are 08-20 unless events fall outside", () => {
    expect(hourBounds([])).toEqual({ from: 8, to: 20 });
    const early = { startMin: 7 * 60 + 30, endMin: 8 * 60 + 15 };
    const late = { startMin: 20 * 60, endMin: 21 * 60 + 10 };
    expect(hourBounds([early, late])).toEqual({ from: 7, to: 22 });
  });

  it("URL params: view, date, person and categories are validated", () => {
    const base = { view: null, date: "2026-12-02", who: "tutti", categoryIds: [] as string[] };
    expect(parseCalendarParams({}, "2026-12-02")).toEqual(base);
    expect(parseCalendarParams({ vista: "settimana", d: "2026-10-25", categoria: "siti_web" }, "2026-12-02")).toEqual({
      ...base,
      view: "settimana",
      date: "2026-10-25",
      categoryIds: ["siti_web"],
    });
    expect(parseCalendarParams({ filtro: "miei", categoria: ["marketing", "ai", "marketing"] }, "2026-12-02")).toEqual({
      ...base,
      who: "miei",
      categoryIds: ["marketing", "ai"],
    });
    // legacy ?ws=web|mkt and ?filtro=web|mkt map to the seeded categories; ?categoria wins
    expect(parseCalendarParams({ ws: "web" }, "2026-12-02")).toEqual({ ...base, categoryIds: ["siti_web"] });
    expect(parseCalendarParams({ ws: "mkt", categoria: "ai" }, "2026-12-02")).toEqual({ ...base, categoryIds: ["ai"] });
    expect(parseCalendarParams({ categoria: ["A B", "../x", "ok_1"] }, "2026-12-02")).toEqual({ ...base, categoryIds: ["ok_1"] });
    expect(parseCalendarParams({ persona: "u-123" }, "2026-12-02")).toEqual({ ...base, who: "u-123" });
    // "Solo miei" wins over a person; legacy ?filtro=web|mkt still means a category
    expect(parseCalendarParams({ filtro: "miei", persona: "u-123" }, "2026-12-02")).toEqual({ ...base, who: "miei" });
    expect(parseCalendarParams({ filtro: "mkt" }, "2026-12-02")).toEqual({ ...base, categoryIds: ["marketing"] });
    expect(
      parseCalendarParams({ vista: "x", d: "2026-13-01", filtro: ["miei"], persona: "x".repeat(200), ws: "zz" }, "2026-12-02"),
    ).toEqual(base);
    expect(parseCalendarParams({ persona: "tutti" }, "2026-12-02")).toEqual(base);
  });
});

describe("event kinds", () => {
  it("the client-safe list matches the schema enum", async () => {
    const { EVENT_KINDS: schemaKinds } = await import("@/db/schema");
    const { EVENT_KINDS } = await import("@/domain/calendar");
    expect([...EVENT_KINDS]).toEqual([...schemaKinds]);
  });
});
