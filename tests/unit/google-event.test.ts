import { describe, expect, it } from "vitest";
import {
  fromGoogle,
  googleIdFor,
  hashOf,
  patchBody,
  sameShape,
  titleFromGoogle,
  toCrmShape,
  toGooglePayload,
  type GoogleSourceEvent,
} from "@/domain/google-event";
import { romeToUtc } from "@/domain/rome-time";

const prefs = { timedReminderMin: 30, allDayReminderMin: 900 };
const BASE = "https://crm.example.it";

function ev(o: Partial<GoogleSourceEvent> = {}): GoogleSourceEvent {
  return {
    id: "0f8fad5b-d9cb-469f-a165-70867728950e",
    title: "Sopralluogo",
    kind: "appuntamento",
    startsAt: romeToUtc("2026-12-10", "10:00"),
    endsAt: romeToUtc("2026-12-10", "11:00"),
    allDay: false,
    categories: [],
    job: null,
    assignees: [{ id: "u1", name: "Anna" }],
    ...o,
  };
}

describe("googleIdFor", () => {
  it("is the uuid without dashes, lowercase, valid as a Google id", () => {
    const id = googleIdFor("0F8FAD5B-D9CB-469F-A165-70867728950E");
    expect(id).toBe("0f8fad5bd9cb469fa16570867728950e");
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
  });
});

describe("toGooglePayload", () => {
  it("timed events: UTC dateTime with the Rome zone, plain title, crmEventId", () => {
    const p = toGooglePayload(ev(), prefs, BASE, "u1");
    expect(p.summary).toBe("Sopralluogo");
    expect(p.start).toEqual({ dateTime: "2026-12-10T09:00:00.000Z", timeZone: "Europe/Rome" });
    expect(p.end).toEqual({ dateTime: "2026-12-10T10:00:00.000Z", timeZone: "Europe/Rome" });
    expect(p.extendedProperties.private).toEqual({ crmEventId: "0f8fad5b-d9cb-469f-a165-70867728950e", crm: "inkarma" });
    expect(p.reminders).toEqual({ useDefault: false, overrides: [{ method: "popup", minutes: 30 }] });
    expect(p.colorId).toBe("9");
    expect(p.source.url).toBe("https://crm.example.it/calendario?d=2026-12-10");
    expect(p.description).toContain("Apri nel CRM: https://crm.example.it/calendario?d=2026-12-10");
  });

  it("without endsAt the end is start + the kind's default length", () => {
    const p = toGooglePayload(ev({ endsAt: null, kind: "consegna" }), prefs, BASE);
    expect(p.end.dateTime).toBe("2026-12-10T09:30:00.000Z");
    expect(p.colorId).toBe("11");
  });

  it("all-day events: Rome date keys, end exclusive, day-before reminder", () => {
    const p = toGooglePayload(
      ev({ allDay: true, kind: "scadenza", startsAt: romeToUtc("2026-12-24"), endsAt: romeToUtc("2026-12-25") }),
      prefs,
      BASE,
    );
    expect(p.start).toEqual({ date: "2026-12-24" });
    expect(p.end).toEqual({ date: "2026-12-25" });
    expect(p.reminders.overrides).toEqual([{ method: "popup", minutes: 900 }]);
    expect(p.colorId).toBe("6");
  });

  it("null reminder preference means no overrides", () => {
    const p = toGooglePayload(ev(), { timedReminderMin: null, allDayReminderMin: 900 }, BASE);
    expect(p.reminders).toEqual({ useDefault: false, overrides: [] });
  });

  it("describes the project, the categories and the other people, linking to the project", () => {
    const p = toGooglePayload(
      ev({
        kind: "consegna",
        categories: [{ label: "Siti web" }, { label: "AI" }],
        job: { id: "j1", code: "W-2026-001", customer: "Mario Rossi" },
        assignees: [{ id: "u1", name: "Anna" }, { id: "u2", name: "Bruno" }],
      }),
      prefs,
      `${BASE}/`,
      "u1",
    );
    expect(p.description).toContain("Consegna");
    expect(p.description).toContain("Progetto: W-2026-001 · Mario Rossi");
    expect(p.description).toContain("Categorie: Siti web, AI");
    expect(p.description).toContain("Con: Bruno");
    expect(p.description).not.toContain("Anna");
    expect(p.description).toContain("Apri nel CRM: https://crm.example.it/progetti/j1");
  });

  it("DST: Rome wall time stays 10:00 on the change days", () => {
    const spring = toGooglePayload(ev({ startsAt: romeToUtc("2026-03-29", "10:00"), endsAt: romeToUtc("2026-03-29", "11:00") }), prefs, BASE);
    expect(spring.start.dateTime).toBe("2026-03-29T08:00:00.000Z"); // CEST, UTC+2
    const autumn = toGooglePayload(ev({ startsAt: romeToUtc("2026-10-25", "10:00"), endsAt: romeToUtc("2026-10-25", "11:00") }), prefs, BASE);
    expect(autumn.start.dateTime).toBe("2026-10-25T09:00:00.000Z"); // CET, UTC+1
    const day = toGooglePayload(ev({ allDay: true, startsAt: romeToUtc("2026-10-25"), endsAt: romeToUtc("2026-10-26") }), prefs, BASE);
    expect(day.start).toEqual({ date: "2026-10-25" });
    expect(day.end).toEqual({ date: "2026-10-26" });
  });
});

describe("hashOf", () => {
  it("ignores key order and changes with content, including reminders", () => {
    expect(hashOf({ a: 1, b: { c: 2, d: 3 } })).toBe(hashOf({ b: { d: 3, c: 2 }, a: 1 }));
    expect(hashOf({ a: 1 })).not.toBe(hashOf({ a: 2 }));
    const a = toGooglePayload(ev(), prefs, BASE);
    expect(hashOf(a)).toBe(hashOf(toGooglePayload(ev(), prefs, BASE)));
    expect(hashOf(a)).not.toBe(hashOf(toGooglePayload(ev(), { ...prefs, timedReminderMin: 60 }, BASE)));
    expect(hashOf(a)).not.toBe(hashOf(toGooglePayload(ev({ title: "Altro" }), prefs, BASE)));
  });
});

describe("patchBody", () => {
  it("nulls the other kind of time so switching all-day/timed replaces it", () => {
    const timed = patchBody(toGooglePayload(ev(), prefs, BASE)) as { start: Record<string, unknown> };
    expect(timed.start.date).toBeNull();
    const day = patchBody(toGooglePayload(ev({ allDay: true, endsAt: null }), prefs, BASE)) as { start: Record<string, unknown> };
    expect(day.start).toEqual({ date: "2026-12-10", dateTime: null, timeZone: null });
  });
});

describe("fromGoogle", () => {
  it("reads an offset dateTime as Rome wall time (winter and summer)", () => {
    expect(
      fromGoogle({ id: "a", summary: "X", start: { dateTime: "2026-12-10T10:00:00+01:00" }, end: { dateTime: "2026-12-10T11:30:00+01:00" } }),
    ).toEqual({ title: "X", allDay: false, date: "2026-12-10", startTime: "10:00", endTime: "11:30" });
    // same instant written in another offset
    expect(
      fromGoogle({ id: "a", summary: "X", start: { dateTime: "2026-07-10T08:00:00Z" }, end: { dateTime: "2026-07-10T09:00:00Z" } }),
    ).toMatchObject({ date: "2026-07-10", startTime: "10:00", endTime: "11:00" });
  });

  it("DST change days", () => {
    expect(
      fromGoogle({ id: "a", summary: "X", start: { dateTime: "2026-03-29T10:00:00+02:00" }, end: { dateTime: "2026-03-29T11:00:00+02:00" } }),
    ).toMatchObject({ date: "2026-03-29", startTime: "10:00", endTime: "11:00" });
    expect(
      fromGoogle({ id: "a", summary: "X", start: { dateTime: "2026-10-25T10:00:00+01:00" }, end: { dateTime: "2026-10-25T11:00:00+01:00" } }),
    ).toMatchObject({ date: "2026-10-25", startTime: "10:00", endTime: "11:00" });
  });

  it("round-trips what the CRM sends", () => {
    for (const e of [
      ev(),
      ev({ startsAt: romeToUtc("2026-03-29", "01:30"), endsAt: romeToUtc("2026-03-29", "03:30") }),
      ev({ startsAt: romeToUtc("2026-10-25", "02:30"), endsAt: romeToUtc("2026-10-25", "03:30") }),
      ev({ allDay: true, startsAt: romeToUtc("2026-10-25"), endsAt: romeToUtc("2026-10-26") }),
      ev({ allDay: true, startsAt: romeToUtc("2026-03-29"), endsAt: romeToUtc("2026-03-30") }),
    ]) {
      const p = toGooglePayload(e, prefs, BASE);
      const back = fromGoogle({ id: "a", summary: p.summary, start: p.start, end: p.end });
      expect(back && sameShape(back, toCrmShape(e))).toBe(true);
    }
  });

  it("all-day events", () => {
    expect(fromGoogle({ id: "a", summary: "Ferie", start: { date: "2026-12-24" }, end: { date: "2026-12-25" } })).toEqual({
      title: "Ferie", allDay: true, date: "2026-12-24",
    });
    // a missing end means one day
    expect(fromGoogle({ id: "a", summary: "Ferie", start: { date: "2026-12-24" } })).toMatchObject({ allDay: true, date: "2026-12-24" });
  });

  it("rejects what the CRM cannot hold", () => {
    const t = (s: string, e: string) => ({ start: { dateTime: s }, end: { dateTime: e } });
    expect(fromGoogle({ id: "a", summary: "X", ...t("2026-12-10T10:00:00+01:00", "2026-12-11T10:00:00+01:00") })).toBeNull(); // timed, two days
    expect(fromGoogle({ id: "a", summary: "X", ...t("2026-12-10T22:00:00+01:00", "2026-12-11T00:00:00+01:00") })).toBeNull(); // ends at next midnight
    expect(fromGoogle({ id: "a", summary: "X", ...t("2026-12-10T11:00:00+01:00", "2026-12-10T10:00:00+01:00") })).toBeNull(); // end before start
    expect(fromGoogle({ id: "a", summary: "X", start: { date: "2026-12-24" }, end: { date: "2026-12-26" } })).toBeNull(); // all-day, two days
    expect(fromGoogle({ id: "a", summary: "X" })).toBeNull(); // no start
    const ok = { start: { dateTime: "2026-12-10T10:00:00+01:00" }, end: { dateTime: "2026-12-10T11:00:00+01:00" } };
    expect(fromGoogle({ id: "a", summary: "X", ...ok, recurrence: ["RRULE:FREQ=WEEKLY"] })).toBeNull();
    expect(fromGoogle({ id: "a", summary: "X", ...ok, recurringEventId: "base" })).toBeNull();
  });

  it("wall time without offset is Rome time only when the zone says so", () => {
    const r = (tz: string) =>
      fromGoogle({ id: "a", summary: "X", start: { dateTime: "2026-12-10T10:00:00", timeZone: tz }, end: { dateTime: "2026-12-10T11:00:00", timeZone: tz } });
    expect(r("Europe/Rome")).toMatchObject({ startTime: "10:00", endTime: "11:00" });
    expect(r("America/New_York")).toBeNull();
  });
});

describe("titleFromGoogle", () => {
  it("defaults an empty title and truncates to 120 characters", () => {
    expect(titleFromGoogle(undefined)).toBe("(senza titolo)");
    expect(titleFromGoogle("   ")).toBe("(senza titolo)");
    expect(titleFromGoogle("  Riunione  ")).toBe("Riunione");
    expect(titleFromGoogle("a".repeat(200))).toHaveLength(120);
    // never cuts an emoji in half
    const cut = titleFromGoogle("a".repeat(119) + "😀");
    expect(cut).toBe("a".repeat(119));
  });
});
