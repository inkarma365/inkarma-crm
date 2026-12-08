import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContactChangedNotice } from "@/components/customer/contact-changed-notice";
import { AgentEditNotice } from "@/components/service/agent-edit-notice";

// The notices only call these on click; the server actions need a Next request.
vi.mock("@/app/(app)/clienti/[id]/actions", () => ({ confirmCustomerContactAction: vi.fn() }));
vi.mock("@/components/service/actions", () => ({ confirmAgentEditAction: vi.fn() }));

describe("agent notices", () => {
  it("the contact notice shows the suspension text and a Conferma contatti button", () => {
    const html = renderToStaticMarkup(createElement(ContactChangedNotice, { customerId: "c1" }));
    expect(html).toContain("Contatti modificati dall&#x27;agente: promemoria e invii sospesi finché non confermi");
    expect(html).toContain("Conferma contatti");
  });

  it("the service and domain notice shows its text and a Conferma button", () => {
    const html = renderToStaticMarkup(createElement(AgentEditNotice, { kind: "servizio", id: "s1", customerId: "c1" }));
    expect(html).toContain("Modificato dall&#x27;agente: promemoria sospesi finché non confermi");
    expect(html).toContain("Conferma");
  });
});
