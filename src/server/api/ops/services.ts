import { z } from "zod";
import { BILLING_PERIODS, SERVICE_KINDS } from "@/db/schema";
import { addDaysKey, isDateKey } from "@/domain/rome-time";
import { getCustomer } from "@/server/customers";
import { listRenewals } from "@/server/renewals";
import {
  cancelService,
  createService,
  customerServicesSummary,
  getService,
  markServiceRenewed,
  reactivateService,
  todayKey,
  updateService,
  type Service,
  type ServiceInput,
} from "@/server/services";
import { dateKeySchema } from "../dto/common";
import { renewalSchema, serviceSchema, toRenewalDto, toServiceDto } from "../dto/services";
import { ApiError, conflict, mapServiceError, notFound } from "../errors";
import { defineOperation, type ApiOperation, type OperationContext } from "../registry/types";

const idParams = z.strictObject({ id: z.string().min(1).max(100) });

// ── input ────────────────────────────────────────────────────────────────────────────────────

const day = z.string().refine(isDateKey, "Expected a date as YYYY-MM-DD");
const cents = z.number().int().min(0).max(100_000_000_00);
const text = (max: number) => z.string().trim().max(max);

const serviceFields = {
  kind: z.enum(SERVICE_KINDS),
  description: text(200).min(1),
  domainId: z.string().max(100).nullable(),
  provider: text(100).nullable(),
  priceCents: cents,
  costCents: cents.nullable(),
  period: z.enum(BILLING_PERIODS),
  startedAt: day.nullable(),
  nextRenewalAt: day,
  autoRenew: z.boolean(),
  reminderEnabled: z.boolean(),
  notes: text(2000).nullable(),
};

const createBody = z.strictObject({
  kind: serviceFields.kind,
  description: serviceFields.description,
  domainId: serviceFields.domainId.optional(),
  provider: serviceFields.provider.optional(),
  priceCents: serviceFields.priceCents,
  costCents: serviceFields.costCents.optional(),
  period: serviceFields.period,
  startedAt: serviceFields.startedAt.optional(),
  nextRenewalAt: serviceFields.nextRenewalAt,
  autoRenew: serviceFields.autoRenew.optional(),
  reminderEnabled: serviceFields.reminderEnabled.optional(),
  notes: serviceFields.notes.optional(),
});

/** `null` clears an optional field. At least one field. */
const patchBody = z
  .strictObject(Object.fromEntries(Object.entries(serviceFields).map(([k, v]) => [k, v.optional()])) as { [K in keyof typeof serviceFields]: z.ZodOptional<(typeof serviceFields)[K]> })
  .refine((b) => Object.keys(b).length > 0, "Send at least one field");

/** The stored service as the service layer's input, for a PATCH to overlay (`updateService` replaces the whole record). */
const storedInput = (s: Service): ServiceInput => ({
  kind: s.kind,
  description: s.description,
  domainId: s.domainId,
  // not part of the API: carried over so a PATCH never clears what a person set
  parentServiceId: s.parentServiceId,
  paymentMethod: s.paymentMethod,
  reminderDays: s.reminderDays,
  provider: s.provider,
  priceCents: s.priceCents,
  costCents: s.costCents,
  period: s.period,
  startedAt: s.startedAt,
  nextRenewalAt: s.nextRenewalAt,
  autoRenew: s.autoRenew,
  reminderEnabled: s.reminderEnabled,
  notes: s.notes,
});

// ── errors ───────────────────────────────────────────────────────────────────────────────────

const serviceErrors = {
  "Servizio non trovato": notFound(),
  "Cliente non trovato": notFound(),
  "Il dominio scelto non appartiene a questo cliente": () =>
    new ApiError(422, "validation_failed", "Invalid input", { fields: { domainId: "The domain does not belong to this customer" } }),
  "Il servizio è cessato: riattivalo prima di rinnovarlo": () => conflict("The service is cancelled: reactivate it before renewing"),
};

/** The ETag of a service is the ETag of its DTO: renew, cancel and reactivate compare it inside the write. */
const checkEtag = (ctx: OperationContext) => (stored: Service) => ctx.assertIfMatch(toServiceDto(stored));

const refresh = (ctx: OperationContext, customerId: string) => {
  ctx.revalidate(`/clienti/${customerId}`);
  ctx.revalidate("/rinnovi");
};

// ── operations ───────────────────────────────────────────────────────────────────────────────

const listForCustomer = defineOperation({
  id: "customers.services.list",
  method: "GET",
  path: "/customers/{id}/services",
  scopes: ["services:read"],
  rateClass: "read",
  input: { params: idParams },
  output: z.object({ items: z.array(serviceSchema) }),
  mutation: false,
  ifMatch: false,
  audit: { resourceType: "customer", resourceId: (i) => i.params.id },
  summary: "List the services of a customer",
  description: "Every service of the customer, cancelled ones included, by next renewal date.",
  async handler(ctx, input) {
    if (!getCustomer(ctx.db, input.params.id)) throw notFound();
    return { body: { items: customerServicesSummary(ctx.db, input.params.id).services.map(toServiceDto) } };
  },
});

const create = defineOperation({
  id: "customers.services.create",
  method: "POST",
  path: "/customers/{id}/services",
  scopes: ["services:write"],
  rateClass: "write",
  input: { params: idParams, body: createBody },
  output: serviceSchema,
  successStatus: 201,
  mutation: true,
  ifMatch: false,
  etag: true,
  audit: { resourceType: "service", resourceId: (_i, o) => o?.id ?? null },
  summary: "Create a service for a customer",
  description: "Amounts are integer cents, VAT excluded. Dates are YYYY-MM-DD (Europe/Rome). `domainId` must be a domain of the same customer.",
  sample: {
    params: { id: "c1" },
    body: { kind: "hosting", description: "Hosting Pro", priceCents: 12000, period: "annuale", nextRenewalAt: "2027-03-12" },
  },
  async handler(ctx, input) {
    try {
      const row = createService(ctx.db, input.params.id, input.body, ctx.principal.user.id, ctx.now, { byServiceAccount: true });
      refresh(ctx, row.customerId);
      return { status: 201, body: toServiceDto(row) };
    } catch (e) {
      throw mapServiceError(e, serviceErrors);
    }
  },
});

const update = defineOperation({
  id: "services.update",
  method: "PATCH",
  path: "/services/{id}",
  scopes: ["services:write"],
  rateClass: "write",
  input: { params: idParams, body: patchBody },
  output: serviceSchema,
  mutation: true,
  ifMatch: true,
  etag: true,
  audit: { resourceType: "service", resourceId: (i) => i.params.id },
  summary: "Update a service",
  description: "Partial update; `null` clears an optional field. If-Match is the ETag of the service (any GET or write of it returns it).",
  sample: { params: { id: "s1" }, body: { description: "Hosting Pro" } },
  async handler(ctx, input) {
    try {
      const cur = getService(ctx.db, input.params.id);
      const row = updateService(ctx.db, cur.id, { ...storedInput(cur), ...input.body }, ctx.now, checkEtag(ctx), { byServiceAccount: true });
      refresh(ctx, row.customerId);
      return { body: toServiceDto(row) };
    } catch (e) {
      throw mapServiceError(e, serviceErrors);
    }
  },
});

const renew = defineOperation({
  id: "services.renew",
  method: "POST",
  path: "/services/{id}/renew",
  scopes: ["services:write"],
  rateClass: "write",
  input: { params: idParams },
  output: serviceSchema,
  mutation: true,
  ifMatch: true,
  etag: true,
  audit: { resourceType: "service", resourceId: (i) => i.params.id },
  summary: "Renew a service by one period",
  description:
    "Moves the next renewal one period ahead and logs the renewal at the current price. If-Match is the ETag of the service: after a renewal the ETag changes, so a second renewal with the old ETag answers 412 (no double renewal). A cancelled service answers 409.",
  async handler(ctx, input) {
    try {
      markServiceRenewed(ctx.db, input.params.id, ctx.principal.user.id, ctx.now, undefined, { check: checkEtag(ctx), byServiceAccount: true });
      const row = getService(ctx.db, input.params.id);
      refresh(ctx, row.customerId);
      return { body: toServiceDto(row) };
    } catch (e) {
      throw mapServiceError(e, serviceErrors);
    }
  },
});

const cancel = defineOperation({
  id: "services.cancel",
  method: "POST",
  path: "/services/{id}/cancel",
  scopes: ["services:write"],
  rateClass: "write",
  input: { params: idParams },
  output: serviceSchema,
  mutation: true,
  ifMatch: true,
  etag: true,
  audit: { resourceType: "service", resourceId: (i) => i.params.id },
  summary: "Cancel a service",
  description: "Ends the service: no reminders, out of totals and renewals, kept in the history. Nothing is deleted. An already cancelled service answers 409.",
  async handler(ctx, input) {
    try {
      cancelService(ctx.db, input.params.id, ctx.now, {
        check: (stored) => {
          checkEtag(ctx)(stored);
          if (stored.cancelledAt) throw conflict("The service is already cancelled");
        },
      });
      const row = getService(ctx.db, input.params.id);
      refresh(ctx, row.customerId);
      return { body: toServiceDto(row) };
    } catch (e) {
      throw mapServiceError(e, serviceErrors);
    }
  },
});

const reactivate = defineOperation({
  id: "services.reactivate",
  method: "POST",
  path: "/services/{id}/reactivate",
  scopes: ["services:write"],
  rateClass: "write",
  input: { params: idParams },
  output: serviceSchema,
  mutation: true,
  ifMatch: true,
  etag: true,
  audit: { resourceType: "service", resourceId: (i) => i.params.id },
  summary: "Reactivate a cancelled service",
  description: "Puts a cancelled service back among the active ones, with the renewal date it had. An active service answers 409.",
  async handler(ctx, input) {
    try {
      reactivateService(ctx.db, input.params.id, ctx.now, (stored) => {
        checkEtag(ctx)(stored);
        if (!stored.cancelledAt) throw conflict("The service is not cancelled");
      }, { byServiceAccount: true });
      const row = getService(ctx.db, input.params.id);
      refresh(ctx, row.customerId);
      return { body: toServiceDto(row) };
    } catch (e) {
      throw mapServiceError(e, serviceErrors);
    }
  },
});

const renewals = defineOperation({
  id: "renewals.list",
  method: "GET",
  path: "/renewals",
  scopes: ["services:read"],
  rateClass: "read",
  input: { query: z.strictObject({ withinDays: z.coerce.number().int().min(0).max(365).default(60) }) },
  output: z.object({ asOf: dateKeySchema, withinDays: z.number().int(), items: z.array(renewalSchema) }),
  mutation: false,
  ifMatch: false,
  audit: { resourceType: "renewal", resourceId: () => null },
  summary: "List upcoming and overdue renewals",
  description:
    "Active services due within `withinDays` days (default 60, max 365), overdue ones included, by due date. `customerLabel` (the customer's name) only with customers:read. Managed domains are listed only to a key that also has domains:read. Amounts are integer cents, dates YYYY-MM-DD.",
  async handler(ctx, input) {
    const asOf = todayKey(ctx.now);
    const withDomains = ctx.principal.scopes.includes("domains:read");
    const items = listRenewals(ctx.db, { toKey: addDaysKey(asOf, input.query.withinDays) })
      .filter((r) => withDomains || r.kind === "servizio")
      .map((r) => toRenewalDto(r, { customerName: ctx.principal.scopes.includes("customers:read") }));
    return { body: { asOf, withinDays: input.query.withinDays, items } };
  },
});

export const ops: ApiOperation[] = [listForCustomer, create, update, renew, cancel, reactivate, renewals];
