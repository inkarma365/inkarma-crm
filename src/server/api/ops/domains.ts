import { z } from "zod";
import { isDateKey } from "@/domain/rome-time";
import { normalizeDomainName } from "@/domain/domain-name";
import { refreshDomainWhois } from "@/server/domain-lookup";
import { startDomainReading } from "@/server/domain-read";
import { createDomain, DomainConflictError, getDomain, listDomains, updateDomain, type DomainInput } from "@/server/domains";
import { todayKey } from "@/server/services";
import { checkDomainNow } from "@/server/uptime";
import { domainEtagDto, domainSchema, stripUserinfo, toDomainDto } from "../dto/domains";
import { etagOf } from "../etag";
import { ApiError, conflict, mapServiceError, notFound, upstreamError } from "../errors";
import { cursorParam, decodeCursor, encodeCursor, limitParam, pageOf } from "../pagination";
import { defineOperation, type ApiOperation, type OperationContext } from "../registry/types";

const idParams = z.strictObject({ id: z.string().min(1).max(100) });

// ── input ────────────────────────────────────────────────────────────────────────────────────

const day = z.string().refine(isDateKey, "Expected a date as YYYY-MM-DD");
const text = (max: number) => z.string().trim().max(max);

/** An http(s) address without `user:pass@` (credentials in a URL end up in logs and alerts). */
const monitorUrl = text(500)
  .refine((v) => {
    try {
      const u = new URL(v);
      return (u.protocol === "http:" || u.protocol === "https:") && !!u.hostname;
    } catch {
      return false;
    }
  }, "Expected an http(s) address such as https://example.com/")
  .refine((v) => {
    try {
      const u = new URL(v);
      return !u.username && !u.password;
    } catch {
      return true;
    }
  }, "The address must not contain credentials (user:pass@)");

const fields = {
  name: text(300).min(1),
  customerId: z.string().min(1).max(100),
  managedByUs: z.boolean(),
  renewalPriceCents: z.number().int().min(0).max(100_000_000).nullable(),
  reminderEnabled: z.boolean(),
  expiresAtManual: day.nullable(),
  monitorEnabled: z.boolean(),
  monitorUrl: monitorUrl.nullable(),
  notes: text(2000).nullable(),
};

/** `customerId` absent or null: a domain without customer (`reminderEnabled` is then always false). */
const createBody = z.strictObject({
  name: fields.name,
  customerId: fields.customerId.nullable().optional(),
  managedByUs: fields.managedByUs.optional(),
  renewalPriceCents: fields.renewalPriceCents.optional(),
  reminderEnabled: fields.reminderEnabled.optional(),
  expiresAtManual: fields.expiresAtManual.optional(),
  monitorEnabled: fields.monitorEnabled.optional(),
  monitorUrl: fields.monitorUrl.optional(),
  notes: fields.notes.optional(),
});

/** `null` clears an optional field. At least one field. */
const patchBody = z
  .strictObject({
    name: fields.name.optional(),
    customerId: fields.customerId.nullable().optional(),
    managedByUs: fields.managedByUs.optional(),
    renewalPriceCents: fields.renewalPriceCents.optional(),
    reminderEnabled: fields.reminderEnabled.optional(),
    expiresAtManual: fields.expiresAtManual.optional(),
    monitorEnabled: fields.monitorEnabled.optional(),
    monitorUrl: fields.monitorUrl.optional(),
    notes: fields.notes.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Send at least one field");

type CreateBody = z.output<typeof createBody>;
type PatchBody = z.output<typeof patchBody>;

/** The service's input: `null` becomes the empty string its schema clears with. */
const toCreateInput = (b: CreateBody): DomainInput => ({
  name: b.name,
  customerId: b.customerId ?? null,
  managedByUs: b.managedByUs,
  renewalPriceCents: b.renewalPriceCents,
  reminderEnabled: b.reminderEnabled,
  expiresAtManual: b.expiresAtManual ?? "",
  monitorEnabled: b.monitorEnabled,
  monitorUrl: b.monitorUrl ?? "",
  notes: b.notes ?? "",
});

type Stored = NonNullable<ReturnType<typeof getDomain>>;

/**
 * `updateDomain` replaces the whole record: an absent field keeps its stored value, `null` clears
 * it. A legacy stored address with credentials is kept without them.
 */
function toUpdateInput(cur: Stored, b: PatchBody): DomainInput {
  return {
    name: b.name ?? cur.name,
    customerId: b.customerId === undefined ? cur.customerId : b.customerId,
    managedByUs: b.managedByUs ?? cur.managedByUs,
    renewalPriceCents: b.renewalPriceCents === undefined ? cur.renewalPriceCents : b.renewalPriceCents,
    reminderEnabled: b.reminderEnabled ?? cur.reminderEnabled,
    expiresAtManual: b.expiresAtManual === undefined ? (cur.expiresAtManual ?? "") : (b.expiresAtManual ?? ""),
    monitorEnabled: b.monitorEnabled ?? cur.monitorEnabled,
    monitorUrl: b.monitorUrl === undefined ? (stripUserinfo(cur.monitorUrl) ?? "") : (b.monitorUrl ?? ""),
    notes: b.notes === undefined ? (cur.notes ?? "") : (b.notes ?? ""),
  };
}

// ── errors and output ────────────────────────────────────────────────────────────────────────

function mapDomainError(e: unknown): ApiError {
  // The Italian clash messages name the owner customer: never forwarded.
  if (e instanceof DomainConflictError) {
    return conflict(
      e.kind === "duplicate"
        ? "A domain with this name is already registered"
        : "The domain is linked to services of its current customer: unlink or delete them before changing customer",
    );
  }
  return mapServiceError(e, {
    "Dominio non trovato": notFound(),
    "Cliente non trovato": () =>
      new ApiError(422, "validation_failed", "Invalid input", { fields: { customerId: "Customer not found" } }),
  });
}

const hasCustomers = (ctx: OperationContext) => ctx.principal.scopes.includes("customers:read");

/** DTO of a domain row; the customer's label only for a key with customers:read (cross-scope rule). */
const dtoOf = (ctx: OperationContext, d: Stored) => toDomainDto(d, hasCustomers(ctx) ? { customerLabel: d.customerLabel } : {});

/** The ETag stands for the editable fields only (see `domainEtagDto`). */
const etagHeader = (d: Stored) => ({ ETag: etagOf(domainEtagDto(d)) });

const load = (ctx: OperationContext, id: string): Stored => {
  const d = getDomain(ctx.db, id);
  if (!d) throw notFound();
  return d;
};

function refresh(ctx: OperationContext, id: string, customerIds: (string | null)[]) {
  ctx.revalidate("/domini");
  ctx.revalidate(`/domini/${id}`);
  for (const c of customerIds) if (c) ctx.revalidate(`/clienti/${c}`);
  ctx.revalidate("/rinnovi");
}

/**
 * WHOIS and the first uptime check start in the background (`startDomainReading`, the same function
 * as the "domini" action). They are not a separate quota event: the 1 `costly` unit taken by the
 * write that triggered them covers both.
 */
function readInBackground(ctx: OperationContext, id: string, monitor: boolean) {
  void startDomainReading(ctx.db, id, ctx.deps, { monitor, onDone: (done) => ctx.revalidate(`/domini/${done}`) });
}

// ── operations ───────────────────────────────────────────────────────────────────────────────

const list = defineOperation({
  id: "domains.list",
  method: "GET",
  path: "/domains",
  scopes: ["domains:read"],
  rateClass: "read",
  input: {
    query: z.strictObject({
      q: text(100).optional(),
      expiringWithinDays: z.coerce.number().int().min(0).max(3650).optional(),
      cursor: cursorParam,
      limit: limitParam,
    }),
  },
  output: pageOf(domainSchema),
  mutation: false,
  ifMatch: false,
  audit: { resourceType: "domain", resourceId: () => null },
  summary: "List domains",
  description:
    "By name, with an opaque `cursor` (`nextCursor` of the previous page) and `limit` (default 50, max 100). `q` searches the domain name, and the customer's name only with customers:read. `expiringWithinDays` keeps domains whose effective expiry is within that many days, expired ones included. `customerLabel` only with customers:read.",
  async handler(ctx, input) {
    const { q, expiringWithinDays, cursor, limit } = input.query;
    const after = cursor ? decodeCursor(cursor, z.object({ n: z.string() })).n : undefined;
    const rows = listDomains(ctx.db, { q, nameOnly: !hasCustomers(ctx) }, todayKey(ctx.now))
      .filter((d) => expiringWithinDays === undefined || (d.daysLeft !== null && d.daysLeft <= expiringWithinDays))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .filter((d) => after === undefined || d.name > after);
    const page = rows.slice(0, limit);
    return {
      body: {
        items: page.map((d) => dtoOf(ctx, d)),
        nextCursor: rows.length > limit ? encodeCursor({ n: page[page.length - 1].name }) : null,
      },
    };
  },
});

const create = defineOperation({
  id: "domains.create",
  method: "POST",
  path: "/domains",
  scopes: ["domains:write"],
  rateClass: "write",
  input: { body: createBody },
  output: domainSchema,
  successStatus: 201,
  mutation: true,
  ifMatch: false,
  etag: true,
  audit: { resourceType: "domain", resourceId: (_i, o) => o?.id ?? null },
  summary: "Create a domain",
  description:
    "Registers a domain, of a customer or (`customerId` absent or null) of nobody: without a customer `reminderEnabled` is always false and the domain is not a renewal. The WHOIS/DNS lookup (and, with the monitor on, a first uptime check) then runs in the background: read the domain again a few seconds later. This takes 1 unit of the daily `costly` quota, covering both. `monitorUrl` must be http(s) without credentials (422). A name already registered answers 409. Dates are YYYY-MM-DD, amounts integer cents.",
  sample: { body: { name: "esempio.it", customerId: "c1" } },
  async handler(ctx, input) {
    ctx.consumeQuota("costly", 1);
    let created;
    try {
      created = createDomain(ctx.db, toCreateInput(input.body), ctx.principal.user.id, ctx.now, { byServiceAccount: true });
    } catch (e) {
      throw mapDomainError(e);
    }
    readInBackground(ctx, created.id, created.monitorEnabled);
    refresh(ctx, created.id, [created.customerId]);
    const row = load(ctx, created.id);
    return { status: 201, body: dtoOf(ctx, row), headers: etagHeader(row) };
  },
});

const get = defineOperation({
  id: "domains.get",
  method: "GET",
  path: "/domains/{id}",
  scopes: ["domains:read"],
  rateClass: "read",
  input: { params: idParams },
  output: domainSchema,
  mutation: false,
  ifMatch: false,
  etag: true,
  audit: { resourceType: "domain", resourceId: (i) => i.params.id },
  summary: "Get a domain",
  description:
    "The domain with its WHOIS/DNS data and the state of the uptime monitor. The ETag covers the fields a PATCH can change (not the WHOIS and monitor readings, which change on their own), so it stays valid between refreshes.",
  async handler(ctx, input) {
    const row = load(ctx, input.params.id);
    return { body: dtoOf(ctx, row), headers: etagHeader(row) };
  },
});

const patch = defineOperation({
  id: "domains.update",
  method: "PATCH",
  path: "/domains/{id}",
  scopes: ["domains:write"],
  rateClass: "write",
  input: { params: idParams, body: patchBody },
  output: domainSchema,
  mutation: true,
  ifMatch: true,
  etag: true,
  audit: { resourceType: "domain", resourceId: (i) => i.params.id },
  summary: "Update a domain",
  description:
    "Partial update; `null` clears an optional field (`customerId: null` unlinks the customer and turns `reminderEnabled` off). If-Match is the ETag of GET /domains/{id}. A new name clears what was read for the old one and starts the background WHOIS/DNS lookup again (and the uptime check), taking 1 unit of the daily `costly` quota; a new `monitorUrl` clears the site status until the next check. `monitorUrl` with credentials answers 422. There is no delete in v1.",
  sample: { params: { id: "d1" }, body: { notes: "Rinnovo a settembre" } },
  async handler(ctx, input) {
    const cur = load(ctx, input.params.id);
    ctx.assertIfMatch(domainEtagDto(cur));
    const newName = input.body.name === undefined ? cur.name : (normalizeDomainName(input.body.name) ?? input.body.name);
    const renamed = newName !== cur.name;
    if (renamed) ctx.consumeQuota("costly", 1);
    let row;
    try {
      row = updateDomain(ctx.db, cur.id, toUpdateInput(cur, input.body), ctx.now, (stored) => ctx.assertIfMatch(domainEtagDto(stored)), { byServiceAccount: true });
    } catch (e) {
      throw mapDomainError(e);
    }
    if (renamed) readInBackground(ctx, row.id, row.monitorEnabled);
    refresh(ctx, row.id, [...new Set([cur.customerId, row.customerId])]);
    const out = load(ctx, row.id);
    return { body: dtoOf(ctx, out), headers: etagHeader(out) };
  },
});

/**
 * WHOIS and uptime failures are not errors of the request: the existing functions record them on the
 * domain (`whois.error`, `site.error`, a fixed vocabulary without addresses) and the answer shows
 * them. Only a failure to run the lookup at all is a 502 `upstream_error`, with a fixed message.
 */
const whoisRefresh = defineOperation({
  id: "domains.whois.refresh",
  method: "POST",
  path: "/domains/{id}/whois-refresh",
  scopes: ["domains:write"],
  rateClass: "costly",
  input: { params: idParams },
  output: domainSchema,
  mutation: true,
  ifMatch: false,
  etag: true,
  audit: { resourceType: "domain", resourceId: (i) => i.params.id },
  summary: "Refresh the WHOIS/RDAP and DNS data of a domain",
  description:
    "Waits for the lookup (seconds) and returns the domain. A registry that does not answer is reported in `whois.error`, not as an HTTP error; 502 `upstream_error` only if the lookup could not run. Takes 1 unit of the daily `costly` quota, before the network call.",
  async handler(ctx, input) {
    load(ctx, input.params.id);
    ctx.consumeQuota("costly", 1);
    try {
      await refreshDomainWhois(ctx.db, input.params.id, { now: () => ctx.deps.now() });
    } catch (e) {
      console.error("[api] whois-refresh failed", e);
      throw upstreamError();
    }
    const row = load(ctx, input.params.id);
    refresh(ctx, row.id, [row.customerId]);
    return { body: dtoOf(ctx, row), headers: etagHeader(row) };
  },
});

const check = defineOperation({
  id: "domains.check",
  method: "POST",
  path: "/domains/{id}/check",
  scopes: ["domains:write"],
  rateClass: "costly",
  input: { params: idParams },
  output: domainSchema,
  mutation: true,
  ifMatch: false,
  etag: true,
  audit: { resourceType: "domain", resourceId: (i) => i.params.id },
  summary: "Check now whether the site of a domain is up",
  description:
    "One uptime check of the monitored address (the same as \"Controlla ora\"): it is recorded, updates the site status and may alert the team like a scheduled one. Addresses on private, loopback or link-local networks are refused (`site.status` errore). Takes 1 unit of the daily `costly` quota, before the network call. 502 `upstream_error` only if the check could not run.",
  async handler(ctx, input) {
    load(ctx, input.params.id);
    ctx.consumeQuota("costly", 1);
    let done;
    try {
      done = await checkDomainNow(ctx.db, input.params.id, ctx.deps);
    } catch (e) {
      console.error("[api] domain check failed", e);
      throw upstreamError();
    }
    if (!done) throw notFound();
    if (!done.siteStatus) throw upstreamError();
    const row = load(ctx, input.params.id);
    refresh(ctx, row.id, [row.customerId]);
    return { body: dtoOf(ctx, row), headers: etagHeader(row) };
  },
});

export const ops: ApiOperation[] = [list, create, get, patch, whoisRefresh, check];
