import { z } from "zod";
import { API_ACTION_STATUSES } from "@/db/schema";
import { actionDetailSchema, actionSchema, toActionDto } from "../dto/actions";
import { getAction, listActions } from "../approvals";
import { notFound } from "../errors";
import { cursorParam, decodeCursor, encodeCursor, limitParam, pageOf } from "../pagination";
import { defineOperation, type ApiOperation, type OperationContext } from "../registry/types";

/*
 * The agent reads the outcome of its own approval requests (docs/api/DESIGN.md §7). Another key's
 * request is a 404, even from the same service account. Never a token, a public URL or the payload.
 */

const scopes = { anyOf: ["jobs:notify", "files:share"] } as const;
const view = (ctx: OperationContext) => ({ customers: ctx.principal.scopes.includes("customers:read") });

const list = defineOperation({
  id: "actions.list",
  method: "GET",
  path: "/actions",
  scopes,
  rateClass: "read",
  input: { query: z.strictObject({ status: z.enum(API_ACTION_STATUSES).optional(), cursor: cursorParam, limit: limitParam }) },
  output: pageOf(actionSchema),
  mutation: false,
  ifMatch: false,
  audit: { resourceType: "action", resourceId: () => null },
  summary: "List this key's approval requests",
  description:
    "Newest first, with an opaque `cursor` and `limit` (default 50, max 100); `status` filters (pending, approved, done, failed, rejected, cancelled, expired). Only the requests of this very key. `result` and `error` tell what happened after a person decided; they never hold a link.",
  async handler(ctx, input) {
    const { status, cursor, limit } = input.query;
    const after = cursor ? decodeCursor(cursor, z.object({ t: z.number(), i: z.string() })) : undefined;
    const page = listActions(ctx.db, { apiKeyId: ctx.principal.apiKey.id, status, after: after && { createdAt: after.t, id: after.i }, limit });
    return {
      body: {
        items: page.items.map((a) => toActionDto(a, view(ctx))),
        nextCursor: page.hasMore && page.last ? encodeCursor({ t: page.last.createdAt.getTime(), i: page.last.id }) : null,
      },
    };
  },
});

const get = defineOperation({
  id: "actions.get",
  method: "GET",
  path: "/actions/{id}",
  scopes,
  rateClass: "read",
  input: { params: z.strictObject({ id: z.string().min(1).max(100) }) },
  output: actionDetailSchema,
  mutation: false,
  ifMatch: false,
  audit: { resourceType: "action", resourceId: (i) => i.params.id },
  summary: "Get one of this key's approval requests",
  description: "The state of a request made by this key: `pending` until a person decides, then `done` or `failed` (with `error`), `rejected`, `cancelled` (key revoked) or `expired` (7 days).",
  async handler(ctx, input) {
    const a = getAction(ctx.db, input.params.id);
    if (!a || a.apiKeyId !== ctx.principal.apiKey.id) throw notFound();
    return { body: { action: toActionDto(a, view(ctx)) } };
  },
});

export const ops: ApiOperation[] = [list, get];
