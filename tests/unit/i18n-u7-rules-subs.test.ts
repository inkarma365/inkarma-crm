import { describe, expect, it } from "vitest";
import { formatContext, formatUsd } from "@/components/mail/settings/logic";
import { applyMessage, ruleSentence, suggestedRuleName } from "@/components/mail/settings/rule-form";
import { headline, outcomeText, type SubscriptionRow } from "@/components/mail/subscriptions/logic";

describe("U7 rules and subscriptions texts", () => {
  it("keeps the Italian sentences", () => {
    expect(ruleSentence({ conditions: { fromContains: "a" }, actions: { moveTo: "gone", setPriority: 3 } }, () => null)).toBe(
      "Quando il mittente contiene «a», allora sposta in una cartella che non esiste più, importanza urgente.",
    );
    expect(headline({ senders: 1200, emails90: 4000, suggested: 0 })).toBe(
      "1.200 mittenti ti hanno scritto 4.000 email negli ultimi 90 giorni.",
    );
    expect(formatContext(128000)).toBe("128 mila token");
    expect(formatUsd(0.004)).toBe("0,4 cent");
  });

  it("says them in Croatian", () => {
    expect(
      ruleSentence({ conditions: { fromDomain: "example.com", subjectContains: "x" }, actions: { markRead: true } }, () => null, "hr"),
    ).toBe("Kada vrijedi: domena pošiljatelja je „example.com“ i predmet sadrži „x“, tada: označi kao pročitano.");
    expect(suggestedRuleName({ conditions: [{ key: "category", value: "newsletter" }] }, "hr")).toBe("Kategorija je: Bilten");
    expect(applyMessage({ matched: 3, moved: 2, markedRead: 0, updated: 0, failed: 0 }, "hr")).toBe(
      "3 e-maila odgovaraju – 2 premještena",
    );
    const row = { status: "disiscritta", actedAt: null, error: null } as SubscriptionRow;
    expect(outcomeText(row, new Date(), "hr")).toBe("Odjavljeno");
  });
});
