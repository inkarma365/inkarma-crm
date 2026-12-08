import { describe, expect, it } from "vitest";
import { quoteFollowUp, quoteValidUntil } from "@/domain/quote-follow-up";

const SENT = new Date("2026-12-02T09:00:00Z");
const at = (iso: string) => new Date(iso);

describe("quoteValidUntil", () => {
  it("is the end of the Rome day sentAt + validityDays", () => {
    // 2026-12-02 + 30 days = 2027-01-01, until 23:59:59.999 Rome (22:59:59.999Z)
    expect(quoteValidUntil(SENT, 30)!.toISOString()).toBe("2027-01-01T22:59:59.999Z");
  });

  it("uses the Rome day of a late-evening send", () => {
    // 23:30 UTC on 02/12 is 00:30 on 03/12 in Rome
    expect(quoteValidUntil(at("2026-12-02T23:30:00Z"), 1)!.toISOString()).toBe("2026-12-04T22:59:59.999Z");
  });

  it("0 days: no validity", () => {
    expect(quoteValidUntil(SENT, 0)).toBeNull();
  });
});

describe("quoteFollowUp", () => {
  const unopened = { sentAt: SENT, firstOpenedAt: null };

  it("nothing for a fresh, unopened quote (under 2 days)", () => {
    expect(quoteFollowUp(unopened, at("2026-12-03T15:00:00Z"), 30)).toBeNull();
  });

  it("warns when not opened for 2 days", () => {
    expect(quoteFollowUp(unopened, at("2026-12-04T08:00:00Z"), 30)).toEqual({
      tone: "warn",
      text: "Preventivo non ancora aperto · inviato 2 giorni fa",
    });
  });

  it("opened less than 3 days ago: nothing", () => {
    expect(quoteFollowUp({ sentAt: SENT, firstOpenedAt: at("2026-12-03T10:00:00Z") }, at("2026-12-05T10:00:00Z"), 30)).toBeNull();
  });

  it("info after 3 days opened without an answer", () => {
    expect(quoteFollowUp({ sentAt: SENT, firstOpenedAt: at("2026-12-03T10:00:00Z") }, at("2026-12-06T10:00:00Z"), 30)).toEqual({
      tone: "info",
      text: "Aperto 3 giorni fa, nessuna risposta: un richiamo?",
    });
  });

  it("expired wins over everything else", () => {
    const opened = { sentAt: SENT, firstOpenedAt: at("2026-12-03T10:00:00Z") };
    expect(quoteFollowUp(opened, at("2027-01-02T08:00:00Z"), 30)).toEqual({
      tone: "warn",
      text: "Preventivo scaduto il 01/01/2027 senza risposta",
    });
    expect(quoteFollowUp(unopened, at("2027-01-02T08:00:00Z"), 30)?.text).toContain("scaduto");
  });

  it("the last valid day is not expired; validityDays 0 never expires", () => {
    expect(quoteFollowUp({ sentAt: SENT, firstOpenedAt: at("2027-01-01T08:00:00Z") }, at("2027-01-01T22:00:00Z"), 30)).toBeNull();
    expect(quoteFollowUp(unopened, at("2028-01-01T08:00:00Z"), 0)?.text).toContain("non ancora aperto");
  });
});
