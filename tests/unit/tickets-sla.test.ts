import { describe, expect, it } from "vitest";
import { addDaysKey, romeToUtc } from "@/domain/rome-time";
import {
  addBusinessMs,
  businessMsBetween,
  easterSunday,
  formatSlaDuration,
  isBusinessTime,
  isItalianHoliday,
  promiseText,
  resolutionDueAfterPriorityChange,
  slaDueDates,
  slaInfo,
  slaState,
  type SlaTicket,
} from "@/domain/tickets/sla";
import { shiftDueForPause, transitionPatch } from "@/domain/tickets/status";
import { DEFAULT_TICKET_SETTINGS, type TicketBusinessHours, type TicketSettings } from "@/domain/tickets/types";

const at = (key: string, time: string) => romeToUtc(key, time);
const H = 3_600_000;
const cfg: TicketBusinessHours = { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", holidays: true };
const settings: TicketSettings = DEFAULT_TICKET_SETTINGS;

describe("Italian holidays", () => {
  it("computes Easter and Easter Monday for 2026-2028", () => {
    expect(easterSunday(2026)).toEqual({ month: 4, day: 5 });
    expect(easterSunday(2027)).toEqual({ month: 3, day: 28 });
    expect(easterSunday(2028)).toEqual({ month: 4, day: 16 });
    for (const d of ["2026-04-06", "2027-03-29", "2028-04-17"]) expect(isItalianHoliday(d)).toBe(true);
    for (const d of ["2026-04-05", "2026-04-07", "2027-03-30", "2028-04-18"]) expect(isItalianHoliday(d)).toBe(false);
  });
  it("knows the fixed national holidays", () => {
    for (const y of [2026, 2027, 2028]) {
      for (const md of ["01-01", "01-06", "04-25", "05-01", "06-02", "08-15", "11-01", "12-08", "12-25", "12-26"]) {
        expect(isItalianHoliday(`${y}-${md}`)).toBe(true);
      }
    }
    expect(isItalianHoliday("2026-12-24")).toBe(false);
    expect(isItalianHoliday("2026-12-27")).toBe(false);
  });
});

describe("business time", () => {
  it("opens at 09:00 (included) and closes at 18:00 (excluded)", () => {
    expect(isBusinessTime(at("2026-12-02", "08:59"), cfg)).toBe(false);
    expect(isBusinessTime(at("2026-12-02", "09:00"), cfg)).toBe(true);
    expect(isBusinessTime(at("2026-12-02", "17:59"), cfg)).toBe(true);
    expect(isBusinessTime(at("2026-12-02", "18:00"), cfg)).toBe(false);
  });
  it("excludes weekends and, when asked, holidays", () => {
    expect(isBusinessTime(at("2026-12-05", "10:00"), cfg)).toBe(false); // Saturday
    expect(isBusinessTime(at("2026-12-06", "10:00"), cfg)).toBe(false); // Sunday
    expect(isBusinessTime(at("2026-12-08", "10:00"), cfg)).toBe(false); // Immacolata (Tuesday)
    expect(isBusinessTime(at("2026-12-08", "10:00"), { ...cfg, holidays: false })).toBe(true);
    expect(isBusinessTime(at("2026-04-06", "10:00"), cfg)).toBe(false); // Easter Monday
  });
  it("adds business time inside the day, across closing time and across the weekend", () => {
    expect(addBusinessMs(at("2026-12-02", "10:00"), 4 * H, cfg)).toEqual(at("2026-12-02", "14:00"));
    expect(addBusinessMs(at("2026-12-02", "16:00"), 4 * H, cfg)).toEqual(at("2026-12-03", "11:00"));
    expect(addBusinessMs(at("2026-12-04", "17:00"), 2 * H, cfg)).toEqual(at("2026-12-07", "10:00"));
    expect(addBusinessMs(at("2026-12-05", "12:00"), 1 * H, cfg)).toEqual(at("2026-12-07", "10:00")); // Saturday start
    expect(addBusinessMs(at("2026-12-02", "07:00"), 1 * H, cfg)).toEqual(at("2026-12-02", "10:00")); // before opening
    expect(addBusinessMs(at("2026-12-02", "10:00"), 8 * H, cfg)).toEqual(at("2026-12-02", "18:00")); // ends exactly at closing
    expect(addBusinessMs(at("2026-12-02", "10:00"), 0, cfg)).toEqual(at("2026-12-02", "10:00"));
  });
  it("skips Easter Monday 2026, 2027 and 2028", () => {
    expect(addBusinessMs(at("2026-04-03", "17:00"), 2 * H, cfg)).toEqual(at("2026-04-07", "10:00"));
    expect(addBusinessMs(at("2027-03-26", "17:00"), 2 * H, cfg)).toEqual(at("2027-03-30", "10:00"));
    expect(addBusinessMs(at("2028-04-14", "17:00"), 2 * H, cfg)).toEqual(at("2028-04-18", "10:00"));
  });
  it("skips the 8 December holiday", () => {
    expect(addBusinessMs(at("2026-12-07", "17:00"), 2 * H, cfg)).toEqual(at("2026-12-09", "10:00"));
  });
  it("follows the wall clock across the DST changes (spring and autumn 2026)", () => {
    const spring = addBusinessMs(at("2026-03-27", "17:00"), 2 * H, cfg);
    expect(spring).toEqual(at("2026-03-30", "10:00"));
    expect(spring.getUTCHours()).toBe(8); // CEST = UTC+2
    const autumn = addBusinessMs(at("2026-10-23", "17:00"), 2 * H, cfg);
    expect(autumn).toEqual(at("2026-10-26", "10:00"));
    expect(autumn.getUTCHours()).toBe(9); // CET = UTC+1
  });
  it("counts the real hours of a 23, 24 and 25 hour day", () => {
    const all: TicketBusinessHours = { days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59", holidays: false };
    const day = (key: string) => businessMsBetween(at(key, "00:00"), at(addDaysKey(key, 1), "00:00"), all);
    expect(day("2026-06-10") / 60_000).toBe(23 * 60 + 59);
    expect(day("2026-03-29") / 60_000).toBe(22 * 60 + 59); // 23-hour day
    expect(day("2026-10-25") / 60_000).toBe(24 * 60 + 59); // 25-hour day
  });
  it("measures business time between two instants", () => {
    expect(businessMsBetween(at("2026-12-02", "10:00"), at("2026-12-03", "10:00"), cfg)).toBe(9 * H);
    expect(businessMsBetween(at("2026-12-04", "17:00"), at("2026-12-07", "10:00"), cfg)).toBe(2 * H);
    expect(businessMsBetween(at("2026-12-05", "10:00"), at("2026-12-06", "10:00"), cfg)).toBe(0);
    expect(businessMsBetween(at("2026-12-03", "10:00"), at("2026-12-02", "10:00"), cfg)).toBe(0);
    expect(businessMsBetween(at("2026-12-02", "07:00"), at("2026-12-02", "20:00"), cfg)).toBe(9 * H);
  });
});

describe("due dates", () => {
  it("uses business hours per priority", () => {
    const start = at("2026-12-02", "09:00"); // Wednesday
    expect(slaDueDates(0, start, settings).firstResponseDueAt).toEqual(at("2026-12-04", "15:00")); // 24 business hours
    expect(slaDueDates(1, start, settings).firstResponseDueAt).toEqual(at("2026-12-02", "17:00"));
    expect(slaDueDates(2, start, settings).firstResponseDueAt).toEqual(at("2026-12-02", "13:00"));
    expect(slaDueDates(1, start, settings).resolutionDueAt).toEqual(addBusinessMs(start, 40 * H, cfg));
  });
  it("counts calendar hours for an urgent ticket with urgent24x7, business hours without", () => {
    const start = at("2026-12-05", "15:00"); // Saturday afternoon
    expect(slaDueDates(3, start, settings).firstResponseDueAt).toEqual(at("2026-12-05", "16:00"));
    expect(slaDueDates(3, start, settings).resolutionDueAt).toEqual(at("2026-12-05", "23:00"));
    const off = { ...settings, sla: { ...settings.sla, urgent24x7: false } };
    expect(slaDueDates(3, start, off).firstResponseDueAt).toEqual(at("2026-12-07", "10:00"));
  });
  it("starts counting at the next opening for a ticket received at night", () => {
    expect(slaDueDates(2, at("2026-12-02", "22:00"), settings).firstResponseDueAt).toEqual(at("2026-12-03", "13:00"));
  });
});

describe("waiting pause", () => {
  it("shifts the due date by the business time spent waiting", () => {
    const due = at("2026-12-03", "12:00");
    const since = at("2026-12-02", "15:00");
    const shifted = shiftDueForPause(due, since, at("2026-12-03", "09:00"), 1, settings);
    expect(shifted).toEqual(at("2026-12-03", "15:00")); // 3 business hours (Wed 15-18)
    expect(shiftDueForPause(due, at("2026-12-03", "13:00"), at("2026-12-04", "13:00"), 1, settings)).toEqual(due); // already overdue
    expect(shiftDueForPause(null, since, at("2026-12-03", "09:00"), 1, settings)).toBeNull();
  });
  it("shifts by calendar time for an urgent 24x7 ticket", () => {
    const due = at("2026-12-05", "20:00");
    expect(shiftDueForPause(due, at("2026-12-05", "10:00"), at("2026-12-05", "14:00"), 3, settings)).toEqual(at("2026-12-06", "00:00"));
  });
  it("is applied by transitionPatch when leaving in_attesa_cliente, and warnings reset", () => {
    const t = {
      status: "in_attesa_cliente" as const,
      priority: 1,
      waitingSince: at("2026-12-02", "15:00"),
      resolutionDueAt: at("2026-12-03", "12:00"),
      resolvedAt: null,
      closedAt: null,
    };
    const p = transitionPatch({ ...t, firstResponseAt: at("2026-12-02", "10:00") }, "in_lavorazione", "cliente", at("2026-12-03", "09:00"), settings);
    expect(p.resolutionDueAt).toEqual(at("2026-12-03", "15:00"));
    expect(p.waitingSince).toBeNull();
    expect(p.slaWarnedAt).toBeNull();
    expect(p.slaBreachedAt).toBeNull();
    // G2/#2: no first reply yet: the marks belong to the first-response deadline, which never paused
    const noReply = transitionPatch(t, "in_lavorazione", "cliente", at("2026-12-03", "09:00"), settings);
    expect(noReply.resolutionDueAt).toEqual(at("2026-12-03", "15:00"));
    expect(noReply).not.toHaveProperty("slaWarnedAt");
    expect(noReply).not.toHaveProperty("slaBreachedAt");
    const enter = transitionPatch({ ...t, status: "in_lavorazione", waitingSince: null }, "in_attesa_cliente", "staff", at("2026-12-03", "10:00"), settings);
    expect(enter.waitingSince).toEqual(at("2026-12-03", "10:00"));
    expect(enter.resolutionDueAt).toBeUndefined();
  });
});

describe("slaState", () => {
  const base: SlaTicket = {
    status: "nuovo",
    priority: 1,
    createdAt: at("2026-12-02", "09:00"),
    confirmedAt: null,
    firstResponseDueAt: at("2026-12-02", "17:00"),
    firstResponseAt: null,
    resolutionDueAt: at("2026-12-09", "17:00"),
    resolvedAt: null,
    closedAt: null,
  };
  it("is ok, then a_rischio from 80% of the time, then scaduto", () => {
    expect(slaState(base, at("2026-12-02", "11:00"), settings)).toBe("ok");
    expect(slaState(base, at("2026-12-02", "15:00"), settings)).toBe("ok"); // 6/8 = 75%
    expect(slaState(base, at("2026-12-02", "15:30"), settings)).toBe("a_rischio"); // 6.5/8 = 81%
    expect(slaState(base, at("2026-12-02", "17:00"), settings)).toBe("scaduto");
    expect(slaState(base, at("2026-12-03", "10:00"), settings)).toBe("scaduto");
    const info = slaInfo(base, at("2026-12-02", "11:00"), settings);
    expect(info.kind).toBe("prima_risposta");
    expect(info.remainingMs).toBe(6 * H);
    expect(slaInfo(base, at("2026-12-02", "18:30"), settings).remainingMs).toBe(-1 * H); // overdue, business time only
  });
  it("switches to the resolution deadline after the first reply", () => {
    const t = { ...base, status: "in_lavorazione", firstResponseAt: at("2026-12-02", "10:00") };
    expect(slaInfo(t, at("2026-12-03", "10:00"), settings).kind).toBe("risoluzione");
    expect(slaState(t, at("2026-12-03", "10:00"), settings)).toBe("ok");
    expect(slaState(t, at("2026-12-09", "17:00"), settings)).toBe("scaduto");
  });
  it("pauses while waiting for the customer", () => {
    expect(slaState({ ...base, status: "in_attesa_cliente", firstResponseAt: at("2026-12-02", "10:00") }, at("2026-12-20", "10:00"), settings)).toBe("in_pausa");
  });
  it("keeps the first-response deadline running while waiting for the customer (K6)", () => {
    const waiting = { ...base, status: "in_attesa_cliente" };
    expect(slaInfo(waiting, at("2026-12-02", "11:00"), settings)).toMatchObject({ state: "ok", kind: "prima_risposta" });
    expect(slaState(waiting, at("2026-12-02", "15:30"), settings)).toBe("a_rischio");
    expect(slaState(waiting, at("2026-12-03", "10:00"), settings)).toBe("scaduto");
    // once the first reply is given, waiting pauses the resolution deadline
    expect(slaInfo({ ...waiting, firstResponseAt: at("2026-12-02", "10:00") }, at("2026-12-30", "10:00"), settings)).toMatchObject({ state: "in_pausa", kind: "risoluzione" });
  });
  it("keeps the shift of finished pauses when the priority changes (K10)", () => {
    const start = at("2026-12-02", "09:00");
    const normal = slaDueDates(1, start, settings).resolutionDueAt;
    const paused = shiftDueForPause(normal, at("2026-12-02", "12:00"), at("2026-12-03", "12:00"), 1, settings)!; // 9 business hours of pause
    expect(paused.getTime()).toBeGreaterThan(normal.getTime());
    const raised = resolutionDueAfterPriorityChange(paused, 1, 2, start, settings);
    const fresh = slaDueDates(2, start, settings).resolutionDueAt;
    expect(raised.getTime() - fresh.getTime()).toBeGreaterThan(0);
    expect(businessMsBetween(fresh, raised, settings.businessHours)).toBe(9 * H);
    // no pause: just the new budget
    expect(resolutionDueAfterPriorityChange(normal, 1, 2, start, settings)).toEqual(fresh);
  });
  it("is rispettato when everything was on time, scaduto when not", () => {
    const done = { ...base, status: "risolto", firstResponseAt: at("2026-12-02", "10:00"), resolvedAt: at("2026-12-03", "10:00") };
    expect(slaState(done, at("2026-12-20", "10:00"), settings)).toBe("rispettato");
    expect(slaState({ ...done, firstResponseAt: at("2026-12-02", "18:00") }, at("2026-12-20", "10:00"), settings)).toBe("scaduto");
    expect(slaState({ ...done, resolvedAt: at("2026-12-10", "10:00") }, at("2026-12-20", "10:00"), settings)).toBe("scaduto");
  });
  it("has nothing to say about unconfirmed and spam tickets", () => {
    for (const status of ["da_confermare", "spam"]) {
      const i = slaInfo({ ...base, status }, at("2026-12-30", "10:00"), settings);
      expect(i.state).toBe("ok");
      expect(i.kind).toBeNull();
    }
  });
  it("counts calendar time for an urgent 24x7 ticket", () => {
    const t: SlaTicket = { ...base, priority: 3, createdAt: at("2026-12-05", "10:00"), firstResponseDueAt: at("2026-12-05", "11:00") };
    expect(slaState(t, at("2026-12-05", "10:30"), settings)).toBe("ok");
    expect(slaState(t, at("2026-12-05", "10:50"), settings)).toBe("a_rischio");
    expect(slaState(t, at("2026-12-05", "11:00"), settings)).toBe("scaduto"); // Saturday: business time would not count
  });
});

describe("promiseText", () => {
  const now = at("2026-12-02", "10:00"); // Wednesday
  it.each([
    ["2026-12-02", "17:00", "entro oggi alle 17:00"],
    ["2026-12-03", "12:00", "entro domani alle 12:00"],
    ["2026-12-04", "09:30", "entro venerdì alle 09:30"],
    ["2026-12-07", "10:00", "entro lunedì alle 10:00"],
    ["2026-12-08", "10:00", "entro martedì alle 10:00"],
    ["2026-12-09", "10:00", "entro il 9 dicembre"],
    ["2027-01-12", "10:00", "entro il 12 gennaio"],
    ["2027-01-01", "10:00", "entro il 1° gennaio"],
  ])("%s %s → %s", (key, time, text) => expect(promiseText(at(key, time), now)).toBe(text));
  it("says «al più presto» for a due date that is not in the future", () => {
    expect(promiseText(at("2026-12-02", "09:00"), now)).toBe("al più presto");
    expect(promiseText(now, now)).toBe("al più presto");
  });
  it("uses Rome time around midnight UTC", () => {
    expect(promiseText(new Date("2026-12-02T23:30:00Z"), now)).toBe("entro domani alle 00:30");
  });
});

describe("formatSlaDuration", () => {
  it("is short and Italian", () => {
    expect(formatSlaDuration(35 * 60_000)).toBe("35 min");
    expect(formatSlaDuration(3 * H)).toBe("3 h");
    expect(formatSlaDuration(27 * H)).toBe("1 g 3 h");
    expect(formatSlaDuration(-48 * H)).toBe("2 g");
  });
});
