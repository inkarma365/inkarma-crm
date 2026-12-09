import { describe, expect, it } from "vitest";
import { buildTicketTriageRequest, parseTicketTriage } from "@/server/ai/prompts/ticket-triage";

const input = {
  model: "test/model",
  companyName: "Example",
  mailbox: { name: "Support", email: "support@example.com", purpose: "" },
  customerCategory: null,
  blocking: false,
  customer: null,
  previousTickets: 0,
  subject: "Problema",
  body: "Il sito non funziona",
  today: "2026-12-08",
};

describe("ticket triage Croatian output", () => {
  it("requests and stores translations only when needed", () => {
    const italian = buildTicketTriageRequest(input).response_format!.json_schema.schema;
    const croatian = buildTicketTriageRequest({ ...input, withHr: true }).response_format!.json_schema.schema;
    expect(italian.properties).not.toHaveProperty("summaryHr");
    expect(croatian.properties).toHaveProperty("summaryHr");
    expect(croatian.required).toContain("missingInfoHr");
    const content = JSON.stringify({ summary: "Il sito non funziona", summaryHr: "Stranica ne radi", missingInfoHr: ["Koja stranica?"], reasonHr: "Hitno" });
    expect(parseTicketTriage(content, true)?.i18n?.hr).toEqual({ summary: "Stranica ne radi", missingInfo: ["Koja stranica?"], reason: "Hitno" });
    expect(parseTicketTriage(content)?.i18n).toBeUndefined();
  });
});
