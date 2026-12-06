import type { customer } from "@/db/schema";
import { centsToInput } from "@/domain/money";
import { displayDomainName } from "@/domain/domain-name";
import type { CustomerOption } from "@/domain/intake";
import type { DomainRow } from "@/server/domains";
import type { EditableDomain } from "./domain-form-dialog";

/** The customer as the form's picker wants it (plain data for the browser). */
export function customerOption(c: typeof customer.$inferSelect): CustomerOption {
  return {
    id: c.id,
    kind: c.kind,
    name: c.name,
    companyName: c.companyName,
    phone: c.phone,
    email: c.email,
    addressParts: c.addressParts ?? null,
    addressText: c.address ?? null,
  };
}

export function toEditableDomain(d: DomainRow, c: typeof customer.$inferSelect): EditableDomain {
  return {
    id: d.id,
    name: displayDomainName(d.name),
    customer: customerOption(c),
    managedByUs: d.managedByUs,
    renewalPrice: d.renewalPriceCents === null ? "" : centsToInput(d.renewalPriceCents),
    reminderEnabled: d.reminderEnabled,
    expiresAtManual: d.expiresAtManual ?? "",
    monitorEnabled: d.monitorEnabled,
    monitorUrl: d.monitorUrl ?? "",
    notes: d.notes ?? "",
  };
}
