import { z } from "zod";
import { BILLING_PERIODS, SERVICE_KINDS } from "@/db/schema";
import type { RenewalItem } from "@/server/renewals";
import type { Service } from "@/server/services";
import { centsSchema, dateKeySchema, iso, isoOrNull } from "./common";

export const serviceSchema = z.object({
  id: z.string(),
  customerId: z.string(),
  domainId: z.string().nullable(),
  kind: z.enum(SERVICE_KINDS),
  description: z.string(),
  provider: z.string().nullable(),
  priceCents: centsSchema,
  costCents: centsSchema.nullable(),
  period: z.enum(BILLING_PERIODS),
  startedAt: dateKeySchema.nullable(),
  nextRenewalAt: dateKeySchema,
  autoRenew: z.boolean(),
  reminderEnabled: z.boolean(),
  cancelledAt: z.string().nullable(),
  notes: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ServiceDto = z.infer<typeof serviceSchema>;

/** Explicit allowlist: `createdById` is internal. The ETag of a service is the ETag of this DTO. */
export function toServiceDto(s: Service): ServiceDto {
  return {
    id: s.id,
    customerId: s.customerId,
    domainId: s.domainId,
    kind: s.kind,
    description: s.description,
    provider: s.provider,
    priceCents: s.priceCents,
    costCents: s.costCents,
    period: s.period,
    startedAt: s.startedAt,
    nextRenewalAt: s.nextRenewalAt,
    autoRenew: s.autoRenew,
    reminderEnabled: s.reminderEnabled,
    cancelledAt: isoOrNull(s.cancelledAt),
    notes: s.notes,
    createdAt: iso(s.createdAt),
    updatedAt: iso(s.updatedAt),
  };
}

export const renewalSchema = z.object({
  kind: z.enum(["dominio", "servizio"]),
  id: z.string(),
  customerId: z.string(),
  customerLabel: z.string().optional(),
  label: z.string(),
  dueDate: dateKeySchema,
  amountCents: centsSchema.nullable(),
  period: z.enum(BILLING_PERIODS),
  serviceKind: z.enum(SERVICE_KINDS).nullable(),
  reminderEnabled: z.boolean(),
  autoRenew: z.boolean(),
});

/** No customer email, and the customer's name (`customerLabel`) only with `customers:read`. */
export function toRenewalDto(r: RenewalItem, opts: { customerName: boolean }): z.infer<typeof renewalSchema> {
  return {
    kind: r.kind,
    id: r.id,
    customerId: r.customerId,
    ...(opts.customerName ? { customerLabel: r.customerLabel } : {}),
    label: r.label,
    dueDate: r.dueDate,
    amountCents: r.amountCents,
    period: r.period,
    serviceKind: r.serviceKind,
    reminderEnabled: r.reminderEnabled,
    autoRenew: r.autoRenew,
  };
}
