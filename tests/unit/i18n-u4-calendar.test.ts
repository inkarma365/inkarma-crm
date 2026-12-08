import { describe, expect, it } from "vitest";
import { dayLabel, eventTimeLabel, eventWhenLabel, shortDayLabel, type CalendarItem } from "@/domain/calendar";
import { eppStatusLabel } from "@/components/domain/epp-status";
import { relativeTime } from "@/components/domain/relative-time";
import { siteState } from "@/components/domain/site-status";
import { formatKey, monthLabel } from "@/components/service/types";

const allDay: CalendarItem = { id: "a", startsAt: new Date("2026-12-07T00:00:00Z"), endsAt: null, allDay: true };
const timed: CalendarItem = {
  id: "t",
  startsAt: new Date("2026-12-07T09:00:00Z"),
  endsAt: new Date("2026-12-07T10:30:00Z"),
  allDay: false,
};

describe("calendar labels (U4)", () => {
  it("keeps the Italian output", () => {
    expect(dayLabel("2026-12-07")).toBe("lunedì 7 dicembre");
    expect(eventTimeLabel(allDay)).toBe("Tutto il giorno");
    expect(eventWhenLabel(allDay)).toBe("lun 7 dic, tutto il giorno");
    expect(eventTimeLabel(timed)).toBe("10:00–11:30");
  });

  it("renders the Croatian labels from the catalog and date-fns", () => {
    expect(dayLabel("2026-12-07", "EEEE d MMMM", "hr")).toBe("ponedjeljak 7 prosinca");
    expect(eventTimeLabel(allDay, "hr")).toBe("Cijeli dan");
    expect(eventWhenLabel(allDay, "hr")).toBe("pon 7 pro, cijeli dan");
    expect(shortDayLabel("2026-12-07", "2026-01-01", "hr")).toBe("pon 7 pro");
  });
});

describe("domain labels (U4)", () => {
  it("translates EPP statuses and keeps unknown ones as they are", () => {
    expect(eppStatusLabel("clientTransferProhibited")).toBe("Trasferimento bloccato");
    expect(eppStatusLabel("clientTransferProhibited", "hr")).toBe("Prijenos blokiran");
    expect(eppStatusLabel("someNewStatus", "hr")).toBe("someNewStatus");
  });

  it("writes relative times with plural forms", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    expect(relativeTime(new Date(now.getTime() - 3 * 60_000), now)).toBe("3 min fa");
    expect(relativeTime(new Date(now.getTime() - 3 * 60_000), now, "hr")).toBe("prije 3 min");
    expect(relativeTime(new Date(now.getTime() - 2 * 3_600_000), now, "hr")).toBe("prije 2 sata");
    expect(relativeTime(new Date(now.getTime() - 5 * 3_600_000), now, "hr")).toBe("prije 5 sati");
    expect(relativeTime(new Date(now.getTime() - 5 * 86_400_000), now)).toBe("5 giorni fa");
  });

  it("states the site status in both languages", () => {
    expect(siteState({ monitorEnabled: true, siteStatus: "offline" }).label).toBe("Offline");
    expect(siteState({ monitorEnabled: true, siteStatus: "offline" }, "hr").label).toBe("Nedostupno");
    expect(siteState({ monitorEnabled: false, siteStatus: null }, "hr").label).toBe("Bez nadzora");
  });
});

describe("service labels (U4)", () => {
  it("formats keys and month names by locale", () => {
    expect(formatKey("2027-03-12")).toBe("12/03/2027");
    expect(formatKey("2027-03-12", "hr")).toBe("12. 03. 2027.");
    expect(monthLabel("2027-01")).toBe("Gennaio 2027");
    expect(monthLabel("2027-01", "hr")).toMatch(/^Siječanj 2027/);
  });
});
