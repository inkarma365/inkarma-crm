import type { IntakeInput } from "@/server/jobs";

/**
 * A valid "new project" input for the `web` workspace (type `sito_vetrina`, title "Sito vetrina").
 * `over` replaces any field: `projectInput(customer.id, { workspace: "mkt", projectType: "seo" })`.
 */
export function projectInput(customerId: string, over: Partial<IntakeInput> = {}): IntakeInput {
  return {
    workspace: "web",
    customerId,
    title: "Sito vetrina",
    projectType: "sito_vetrina",
    description: "Sito di cinque pagine con modulo contatti",
    urgency: "standard",
    ...over,
  };
}
