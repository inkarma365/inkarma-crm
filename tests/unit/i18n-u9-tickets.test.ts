import { describe, expect, it } from "vitest";
import { ago, describeEvent, slaShort, slaText } from "@/components/tickets/staff/format";
import { tFor } from "@/i18n/translate";
import ticketsList from "@/i18n/messages/tickets-list";

describe("support desk translations", () => {
  it("preserves Italian SLA and event text and renders Croatian", () => {
    const sla = { state: "ok", kind: "prima_risposta", remainingMs: 90 * 60_000 };
    expect(slaText(sla)).toBe("Prima risposta tra 1 h");
    expect(slaText(sla, "hr")).toBe("Prvi odgovor za 1 h");
    expect(slaShort({ state: "scaduto", remainingMs: 26 * 3_600_000 })).toBe("In ritardo di 1 g 2 h");
    const event = { type: "stato" as const, actor: "staff", userName: null, data: { from: "nuovo", to: "risolto" } };
    expect(describeEvent(event, { users: {} })).toBe("Stato: Nuovo → Risolto");
    expect(describeEvent(event, { users: {} }, "hr")).not.toBe(describeEvent(event, { users: {} }));
    expect(ago(0, 120_000, "hr")).toBe("prije 2 min");
  });

  it("uses Croatian count forms for selected requests", () => {
    const t = tFor(ticketsList, "hr");
    expect(t.plural("chosen", 1)).not.toBe(t.plural("chosen", 2));
    expect(t.plural("chosen", 2)).not.toBe(t.plural("chosen", 5));
  });
});
