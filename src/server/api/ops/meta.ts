import { z } from "zod";
import { API_QUOTA_BUCKETS } from "@/db/schema";
import { buildOpenApi } from "../openapi";
import { quotaDay, quotaUsage } from "../quota";
import { defineOperation, type ApiOperation } from "../registry/types";

const bucketCounts = z.object(Object.fromEntries(API_QUOTA_BUCKETS.map((b) => [b, z.number().int()])) as Record<(typeof API_QUOTA_BUCKETS)[number], z.ZodNumber>);

const meOutput = z.object({
  key: z.object({
    id: z.string(),
    name: z.string(),
    createdAt: z.string(),
    expiresAt: z.string(),
    lastUsedAt: z.string().nullable(),
    allowedCidrs: z.array(z.string()).nullable(),
  }),
  account: z.object({ id: z.string(), name: z.string() }),
  scopes: z.array(z.string()),
  quotas: z.object({ day: z.string(), limits: bucketCounts, used: bucketCounts }),
});

const me = defineOperation({
  id: "me.get",
  method: "GET",
  path: "/me",
  scopes: [],
  rateClass: "read",
  input: {},
  output: meOutput,
  mutation: false,
  ifMatch: false,
  audit: { resourceType: "api_key", resourceId: () => null },
  summary: "Describe the calling key",
  description: "Returns the key (name, expiry, last use, allowed networks), the service account it acts as, its scopes and today's quota limits and usage. Needs no scope.",
  async handler(ctx) {
    const { apiKey } = ctx.principal;
    const day = quotaDay(ctx.now);
    return {
      body: {
        key: {
          id: apiKey.id,
          name: apiKey.name,
          createdAt: apiKey.createdAt.toISOString(),
          expiresAt: apiKey.expiresAt.toISOString(),
          lastUsedAt: apiKey.lastUsedAt ? apiKey.lastUsedAt.toISOString() : null,
          allowedCidrs: apiKey.allowedCidrs ?? null,
        },
        account: { id: ctx.principal.user.id, name: ctx.principal.user.name },
        scopes: ctx.principal.scopes,
        quotas: { day, limits: ctx.principal.quotas, used: quotaUsage(ctx.db, apiKey.id, day) },
      },
    };
  },
});

const openapi = defineOperation({
  id: "openapi.get",
  method: "GET",
  path: "/openapi.json",
  scopes: [],
  rateClass: "read",
  input: {},
  output: z.record(z.string(), z.unknown()),
  mutation: false,
  ifMatch: false,
  audit: { resourceType: "openapi", resourceId: () => null },
  summary: "OpenAPI 3.1 description",
  description: "The OpenAPI 3.1 document of this API, generated from the operation registry, with the scopes of every operation in `x-scopes`. Needs no scope.",
  async handler() {
    const { registry } = await import("../registry"); // late: the registry imports this file
    return { body: buildOpenApi(registry) };
  },
});

export const ops: ApiOperation[] = [me, openapi];
