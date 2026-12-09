import { z } from "zod";
import { searchAll, searchServices } from "@/server/search";
import { searchSchema, type SearchDto } from "../dto/search";
import { defineOperation, type ApiOperation } from "../registry/types";
import type { ApiScope } from "../scopes";

/** Types the search can return and the `*:read` scope that covers each one. There is no search scope. */
const SEARCHABLE = ["customers:read", "jobs:read", "domains:read", "services:read"] as const satisfies readonly ApiScope[];

const search = defineOperation({
  id: "search.get",
  method: "GET",
  path: "/search",
  scopes: { anyOf: SEARCHABLE },
  rateClass: "read",
  input: { query: z.strictObject({ q: z.string().trim().min(1).max(100) }) },
  output: searchSchema,
  mutation: false,
  ifMatch: false,
  audit: { resourceType: "search", resourceId: () => null },
  summary: "Search customers, projects, domains and services",
  description:
    "Free-text search. Only the groups covered by the key's read scopes are returned (customers:read, jobs:read, domains:read, services:read); a group the key cannot read is absent, not empty. The customer name inside a project, domain or service row needs customers:read. Without customers:read only the project's own code and title, the domain name and the service's description and supplier are matched, never customer data. A term shorter than 2 characters matches nothing.",
  async handler(ctx, input) {
    const has = (s: ApiScope) => ctx.principal.scopes.includes(s);
    const withCustomer = has("customers:read");
    const found = searchAll(ctx.db, input.query.q, { directOnly: !withCustomer });
    const out: SearchDto = {};
    if (has("customers:read")) out.customers = found.customers.map((c) => ({ id: c.id, name: c.name }));
    if (has("jobs:read")) {
      out.jobs = found.jobs.map((j) => ({
        id: j.id,
        code: j.code,
        title: j.title,
        status: j.status,
        ...(withCustomer ? { customerName: j.customer } : {}),
      }));
    }
    if (has("domains:read")) {
      out.domains = (found.domains ?? []).map((d) => ({ id: d.id, name: d.name, ...(withCustomer ? { customerName: d.customer } : {}) }));
    }
    if (has("services:read")) {
      out.services = searchServices(ctx.db, input.query.q, { directOnly: !withCustomer }).map((s) => ({
        id: s.id,
        description: s.description,
        customerId: s.customerId,
        cancelled: s.cancelled,
        ...(withCustomer ? { customerName: s.customer } : {}),
      }));
    }
    return { body: out };
  },
});

export const ops: ApiOperation[] = [search];
