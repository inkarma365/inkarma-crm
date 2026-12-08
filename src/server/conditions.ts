import { createHash } from "node:crypto";
import type { ConditionsSnapshot } from "@/db/schema";
import { renderTemplate } from "@/domain/templates";
import type { Settings } from "@/server/settings";

export type { ConditionsSnapshot };

/** The remote sign page was loaded before the conditions changed: the customer must read the new text. */
export const CONDITIONS_CHANGED = "Le condizioni sono state aggiornate: ricarica la pagina";

export function conditionsHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The conditions (one text for every project) as shown to the customer ({{ragioneSociale}} filled in) and their sha256. */
export function currentConditions(settings: Settings): { text: string; hash: string } {
  const text = renderTemplate(settings.conditions.text, {
    ragioneSociale: settings.company.legalName.trim() || settings.company.name,
  });
  return { text, hash: conditionsHash(text) };
}

/** What the customer agreed to, stored with the signature (JobSignature.conditionsSnapshot). */
export function snapshotConditions(settings: Settings, at: Date): ConditionsSnapshot {
  return { ...currentConditions(settings), at: at.getTime() };
}
