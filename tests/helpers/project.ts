import type { IntakeInput } from "@/server/jobs";

/**
 * A valid "new project" input: category `siti_web`, service `sito_vetrina`, title "Sito vetrina".
 * `over` replaces any field: `projectInput(customer.id, { categoryIds: ["marketing"], serviceIds: ["seo"] })`.
 */
export function projectInput(customerId: string, over: Partial<IntakeInput> = {}): IntakeInput {
  return {
    customerId,
    title: "Sito vetrina",
    categoryIds: ["siti_web"],
    serviceIds: ["sito_vetrina"],
    description: "Sito di cinque pagine con modulo contatti",
    urgency: "standard",
    ...over,
  };
}
