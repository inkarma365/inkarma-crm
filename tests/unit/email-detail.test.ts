import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EmailDetailBody } from "@/components/email-log/detail";
import type { EmailDetail } from "@/server/email-log";

// the button calls a server action: not needed to read the page
vi.mock("@/components/email-log/resend-button", () => ({ ResendEmailButton: () => "Reinvia" }));

const email = (o: Partial<EmailDetail> = {}) =>
  ({
    id: "e1", kind: "preventivo", to: "a@example.it", bcc: null, subject: "Oggetto", text: "Testo segreto", html: null,
    truncated: false, attachments: null, status: "inviata", transport: "smtp", messageId: null, accepted: null,
    rejected: null, error: null, customerId: null, jobId: null, serviceId: null, ref: null, resendOfId: null,
    resentAt: null, byUserId: null, createdAt: new Date("2026-09-01T09:00:00Z"), sentAt: null, byUserName: null,
    customerLabel: null, jobCode: null, serviceDescription: null, resendBlock: "stato", ...o,
  }) as EmailDetail;

const render = (o: Partial<EmailDetail> = {}) => renderToStaticMarkup(createElement(EmailDetailBody, { email: email(o) }));
const NOTE = "Il reinvio non aggiorna";

describe("EmailDetailBody", () => {
  it("says when the content is no longer kept", () => {
    expect(render()).toContain("Testo segreto");
    const html = render({ text: null, truncated: true });
    expect(html).toContain("Contenuto non più conservato (oltre 90 giorni)");
    expect(html).not.toContain("accorciato");
  });

  it("notes that a resend leaves the project outcome as it was", () => {
    expect(render()).not.toContain(NOTE);
    expect(render({ resendOfId: "first" })).toContain(NOTE);
    expect(render({ status: "errore", resendBlock: "reinviata", resentAt: new Date() })).toContain(NOTE);
  });
});
