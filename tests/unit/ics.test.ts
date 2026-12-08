import { describe, expect, it } from "vitest";
import { buildIcs, escapeIcsText, foldIcsLine, type IcsEvent } from "@/domain/ics";
import { romeToUtc } from "@/domain/rome-time";

const NOW = new Date("2026-12-02T09:00:00Z");
const BASE = "https://crm.example.it";

function ev(o: Partial<IcsEvent> = {}): IcsEvent {
  return {
    id: "e1",
    title: "Consegna",
    kind: "consegna",
    startsAt: new Date("2026-12-02T09:00:00Z"),
    endsAt: new Date("2026-12-02T09:30:00Z"),
    allDay: false,
    categories: [{ label: "Siti web" }],
    job: { id: "j1", code: "WEB-2026-0001" },
    ...o,
  };
}

const ics = (events: IcsEvent[]) => buildIcs(events, "inKarma CRM", { baseUrl: BASE, now: NOW });
/** Unfolded content lines (RFC 5545 §3.1). */
const lines = (s: string) => s.replace(/\r\n[ \t]/g, "").split("\r\n");

describe("buildIcs", () => {
  it("SEQUENCE and LAST-MODIFIED come from updatedAt, and grow with it; absent without it", () => {
    const a = lines(ics([ev({ updatedAt: new Date("2026-12-01T10:00:00Z") })]));
    const b = lines(ics([ev({ updatedAt: new Date("2026-12-01T10:05:00Z") })]));
    const seq = (l: string[]) => Number(l.find((x) => x.startsWith("SEQUENCE:"))!.slice(9));
    expect(a).toContain("LAST-MODIFIED:20261201T100000Z");
    expect(Number.isInteger(seq(a))).toBe(true);
    expect(seq(b)).toBeGreaterThan(seq(a));
    expect(seq(a)).toBeLessThan(2 ** 31);
    expect(lines(ics([ev()])).some((x) => x.startsWith("SEQUENCE:") || x.startsWith("LAST-MODIFIED:"))).toBe(false);
  });

  it("is a VCALENDAR with CRLF line endings only", () => {
    const out = ics([ev()]);
    expect(out.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(out.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(out.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    const l = lines(out);
    expect(l).toContain("VERSION:2.0");
    expect(l.some((x) => x.startsWith("PRODID:"))).toBe(true);
    expect(l).toContain("X-WR-CALNAME:inKarma CRM");
    expect(l.filter((x) => x === "BEGIN:VEVENT")).toHaveLength(1);
  });

  it("10:00 Europe/Rome on 2026-12-02 is DTSTART:20261202T090000Z", () => {
    const start = romeToUtc("2026-12-02", "10:00");
    const l = lines(ics([ev({ startsAt: start, endsAt: romeToUtc("2026-12-02", "10:30") })]));
    expect(l).toContain("DTSTART:20261202T090000Z");
    expect(l).toContain("DTEND:20261202T093000Z");
    expect(l).toContain("DTSTAMP:20261202T090000Z");
  });

  it("an all-day event uses DATE values (end exclusive)", () => {
    const l = lines(
      ics([ev({ allDay: true, startsAt: romeToUtc("2026-12-02", "00:00"), endsAt: romeToUtc("2026-12-03", "00:00") })]),
    );
    expect(l).toContain("DTSTART;VALUE=DATE:20261202");
    expect(l).toContain("DTEND;VALUE=DATE:20261203");
    expect(l.some((x) => x.startsWith("DTSTART:"))).toBe(false);
  });

  it("escapes commas, semicolons, backslashes and newlines in text", () => {
    const l = lines(ics([ev({ title: "Consegna, urgente; porta\\cavo\nseconda riga" })]));
    expect(l).toContain("SUMMARY:Consegna\\, urgente\\; porta\\\\cavo\\nseconda riga · WEB-2026-0001");
    expect(escapeIcsText("a,b;c\r\nd")).toBe("a\\,b\\;c\\nd");
  });

  it("UID, SUMMARY, categories, URL to the job", () => {
    const out = ics([
      ev(),
      ev({ id: "e2", categories: [{ label: "Marketing" }, { label: "AI" }], job: null, title: "Consegna sito" }),
      ev({ id: "e3", categories: [], job: null, title: "Riunione" }),
    ]);
    const l = lines(out);
    expect(l).toContain("UID:e1@inkarma-crm");
    expect(l).toContain("SUMMARY:Consegna · WEB-2026-0001");
    expect(l).toContain(`URL:${BASE}/progetti/j1`);
    expect(l).toContain("SUMMARY:Consegna sito");
    expect(l).toContain("SUMMARY:Riunione");
    expect(l).toContain("CATEGORIES:Consegna,Siti web");
    expect(l).toContain("CATEGORIES:Consegna,Marketing,AI");
    // events without a job link to their day in the CRM calendar
    expect(l).toContain(`URL:${BASE}/calendario?d=2026-12-02`);
  });

  it("does not repeat the code when the title already has it", () => {
    const l = lines(ics([ev({ title: "Consegna WEB-2026-0001" })]));
    expect(l).toContain("SUMMARY:Consegna WEB-2026-0001");
  });

  it("no line exceeds 75 octets, multi-byte characters are never split", () => {
    const title = "Àèìòù perché così è più già ".repeat(12) + "fine";
    const out = ics([ev({ title })]);
    for (const line of out.split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    expect(out).not.toContain("�");
    expect(lines(out)).toContain(`SUMMARY:${title} · WEB-2026-0001`);
  });

  it("foldIcsLine folds at 75 octets with a leading space", () => {
    const folded = foldIcsLine("X:" + "a".repeat(200));
    const parts = folded.split("\r\n");
    expect(parts[0]).toHaveLength(75);
    expect(parts.slice(1).every((p) => p.startsWith(" ") && Buffer.byteLength(p) <= 75)).toBe(true);
    expect(folded.replace(/\r\n /g, "")).toBe("X:" + "a".repeat(200));
  });

  it("an empty feed is still a valid calendar", () => {
    const l = lines(ics([]));
    expect(l[0]).toBe("BEGIN:VCALENDAR");
    expect(l).not.toContain("BEGIN:VEVENT");
  });
});

describe("buildIcs across DST changes (Europe/Rome)", () => {
  const at = (key: string, time: string) => lines(ics([ev({ startsAt: romeToUtc(key, time), endsAt: romeToUtc(key, "11:00") })]));

  it("end of October: CEST (+2) the day before, CET (+1) from the change", () => {
    expect(at("2026-10-24", "10:00")).toContain("DTSTART:20261024T080000Z");
    expect(at("2026-10-25", "10:00")).toContain("DTSTART:20261025T090000Z");
    expect(at("2026-10-25", "10:00")).toContain("DTEND:20261025T100000Z");
  });

  it("end of March: CET (+1) the day before, CEST (+2) from the change", () => {
    expect(at("2027-03-27", "10:00")).toContain("DTSTART:20270327T090000Z");
    expect(at("2027-03-28", "10:00")).toContain("DTSTART:20270328T080000Z");
  });

  it("all-day events on the change days keep their calendar date", () => {
    const oct = lines(
      ics([ev({ allDay: true, startsAt: romeToUtc("2026-10-25", "00:00"), endsAt: romeToUtc("2026-10-26", "00:00") })]),
    );
    expect(oct).toContain("DTSTART;VALUE=DATE:20261025");
    expect(oct).toContain("DTEND;VALUE=DATE:20261026");
    const mar = lines(
      ics([ev({ allDay: true, startsAt: romeToUtc("2027-03-28", "00:00"), endsAt: romeToUtc("2027-03-29", "00:00") })]),
    );
    expect(mar).toContain("DTSTART;VALUE=DATE:20270328");
    expect(mar).toContain("DTEND;VALUE=DATE:20270329");
  });
});
