import { describe, expect, it } from "vitest";
import { draftHeading } from "@/components/mail/compose/format";
import { PAYMENT_METHOD_LABELS, paymentInstructionsText } from "@/domain/payment";
import approvals from "@/i18n/messages/approvals";
import servicesExtra from "@/i18n/messages/services-extra";
import { tFor } from "@/i18n/translate";
import { kindLabel } from "@/server/api/approvals";
import { EMAIL_KINDS, emailKindsFor } from "@/server/email/catalog";
import { getSettings } from "@/server/settings";
import { localizeStoredError } from "@/server/stored-errors";
import { createTestDb } from "../helpers/db";

describe("add-ons, payments and external API in Croatian", () => {
  it("keeps the overdue reminder Italian for the customer while the operator reads its name in Croatian", () => {
    const settings = getSettings(createTestDb());
    const italian = EMAIL_KINDS.find((k) => k.key === "overdue")!;
    const croatian = emailKindsFor("hr").find((k) => k.key === "overdue")!;
    expect(croatian.label).not.toBe(italian.label);
    expect(italian.label).toBe("Sollecito di pagamento");
    const options = { draft: undefined, logo: null } as unknown as Parameters<typeof italian.build>[1];
    expect(croatian.build(settings, options)).toEqual(italian.build(settings, options));
  });

  it("writes {{pagamento}} with the Italian method names", () => {
    expect(paymentInstructionsText(["bonifico"], { bonifico: "IBAN X" })).toBe("Bonifico: IBAN X");
    expect(servicesExtra.it.method).toEqual(PAYMENT_METHOD_LABELS);
    expect(tFor(servicesExtra, "hr")("method.bonifico")).not.toBe(PAYMENT_METHOD_LABELS.bonifico);
  });

  it("translates stored Italian errors only for a Croatian operator", () => {
    for (const [stored, croatian] of [
      [approvals.it.error.projectGone, approvals.hr.error.projectGone],
      [servicesExtra.it.stored.refused, servicesExtra.hr.stored.refused],
    ]) {
      expect(localizeStoredError(stored, "hr")).toBe(croatian);
      expect(localizeStoredError(stored, "it")).toBe(stored);
    }
    expect(localizeStoredError("testo sconosciuto", "hr")).toBe("testo sconosciuto");
  });

  it("names approval requests and agent drafts in the reader's language, Italian by default", () => {
    expect(kindLabel("quote.send")).toBe(kindLabel("quote.send", "it"));
    expect(kindLabel("quote.send", "hr")).not.toBe(kindLabel("quote.send"));
    const draft = { origin: "api", kind: "reply", model: null, costUsd: null, edited: false } as unknown as Parameters<typeof draftHeading>[0];
    expect(draftHeading(draft).title).toBe("Proposta dall'agente");
    expect(draftHeading(draft, "hr").title).toBe("Prijedlog agenta");
  });
});
