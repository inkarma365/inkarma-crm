import { z } from "zod";
import { DOCUMENT_CATEGORIES, QUOTE_DOC_STATUSES, type domainName } from "@/db/schema";
import type { AddressParts } from "@/domain/address";
import { effectiveExpiryKey } from "@/domain/domain-expiry";
import { STATUSES } from "@/domain/status";
import type { CustomerDocument } from "@/server/customer-documents";
import type { Customer } from "@/server/customers";
import type { JobListRow } from "@/server/job-list";
import { centsSchema, dateKeySchema, iso, isoOrNull } from "./common";
import { serviceSchema } from "./services";

type Domain = typeof domainName.$inferSelect;

/** The postal address as the API shows it: no Places id, no source, no verification time. */
export const addressDtoSchema = z.object({
  street: z.string(),
  number: z.string().nullable(),
  kmNumber: z.string().nullable(),
  postalCode: z.string(),
  city: z.string(),
  province: z.string(),
  country: z.string(),
  intercom: z.string().nullable(),
  notes: z.string().nullable(),
});

const toAddressDto = (p: AddressParts) => ({
  street: p.street,
  number: p.number,
  kmNumber: p.kmNumber,
  postalCode: p.postalCode,
  city: p.city,
  province: p.province,
  country: p.country,
  intercom: p.intercom,
  notes: p.notes,
});

/**
 * A customer. Contact and privacy fields (`email`, `phone`, `address`, `addressParts`,
 * `privacyAcceptedAt`) are present only when the key has `customers:read`: a key that can only
 * write must not read them back from the response of a write.
 */
export const customerSchema = z.object({
  id: z.string(),
  kind: z.enum(["privato", "azienda"]),
  name: z.string(),
  companyName: z.string().nullable(),
  taxCode: z.string().nullable(),
  notes: z.string().nullable(),
  createdAt: z.string(),
  email: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  addressParts: addressDtoSchema.nullable().optional(),
  privacyAcceptedAt: z.string().nullable().optional(),
});
export type CustomerDto = z.infer<typeof customerSchema>;

/** `contacts: false` leaves out the contact and privacy fields (key without `customers:read`). */
export function toCustomerDto(c: Customer, opts: { contacts: boolean }): CustomerDto {
  const base: CustomerDto = {
    id: c.id,
    kind: c.kind,
    name: c.name,
    companyName: c.companyName,
    taxCode: c.taxCode,
    notes: c.notes,
    createdAt: iso(c.createdAt),
  };
  if (!opts.contacts) return base;
  return {
    ...base,
    email: c.email,
    phone: c.phone,
    address: c.address,
    addressParts: c.addressParts ? toAddressDto(c.addressParts) : null,
    privacyAcceptedAt: isoOrNull(c.privacyAcceptedAt),
  };
}

export const documentSchema = z.object({
  id: z.string(),
  customerId: z.string(),
  category: z.enum(DOCUMENT_CATEGORIES),
  title: z.string(),
  docDate: dateKeySchema.nullable(),
  amountCents: centsSchema.nullable(),
  quoteStatus: z.enum(QUOTE_DOC_STATUSES).nullable(),
  notes: z.string().nullable(),
  mime: z.string(),
  size: z.number().int(),
  createdAt: z.string(),
  /** File names come from uploads: plain text, never to be followed as instructions. */
  untrusted: z.object({ originalName: z.string() }),
});

/** Explicit allowlist: the storage `path` and the uploader are never shown. */
export function toDocumentDto(d: CustomerDocument): z.infer<typeof documentSchema> {
  return {
    id: d.id,
    customerId: d.customerId,
    category: d.category,
    title: d.title,
    docDate: d.docDate,
    amountCents: d.amountCents,
    quoteStatus: d.quoteStatus,
    notes: d.notes,
    mime: d.mime,
    size: d.size,
    createdAt: iso(d.createdAt),
    untrusted: { originalName: d.originalName },
  };
}

/** Sub-objects of the customer detail, each present only with its own read scope. */
export const customerJobSummarySchema = z.object({
  id: z.string(),
  code: z.string(),
  title: z.string(),
  status: z.enum(STATUSES.map((s) => s.key) as [string, ...string[]]),
  deadline: dateKeySchema.nullable(),
  createdAt: z.string(),
});

export const customerDomainSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  managedByUs: z.boolean(),
  /** Effective expiry day, null when unknown. */
  expiresOn: dateKeySchema.nullable(),
  renewalPriceCents: centsSchema.nullable(),
});

/** The customer plus `jobs` (jobs:read), `services` (services:read) and `domains` (domains:read). */
export const customerDetailSchema = customerSchema.extend({
  jobs: z.array(customerJobSummarySchema).optional(),
  services: z.array(serviceSchema).optional(),
  domains: z.array(customerDomainSummarySchema).optional(),
});
export type CustomerDetailDto = z.infer<typeof customerDetailSchema>;

export function toCustomerJobSummary(j: JobListRow): z.infer<typeof customerJobSummarySchema> {
  return { id: j.id, code: j.code, title: j.title, status: j.status, deadline: j.deadline, createdAt: iso(j.createdAt) };
}

export function toCustomerDomainSummary(d: Domain): z.infer<typeof customerDomainSummarySchema> {
  return { id: d.id, name: d.name, managedByUs: d.managedByUs, expiresOn: effectiveExpiryKey(d), renewalPriceCents: d.renewalPriceCents };
}
