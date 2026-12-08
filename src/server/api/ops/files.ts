import { z } from "zod";
import { STORAGE_IDS } from "@/db/schema";
import { proposeAction } from "../approvals";
import { actionRefSchema } from "../dto/actions";
import { mapServiceError } from "../errors";
import { defineOperation, type ApiOperation } from "../registry/types";

/*
 * `POST /shares` only PROPOSES a public share (docs/api/DESIGN.md §7): the share, its links and
 * tokens are created when an admin approves, and no URL is ever returned to the API.
 */

const shareBody = z.strictObject({
  storage: z.enum(STORAGE_IDS),
  paths: z.array(z.string().min(1).max(1024)).min(1).max(20),
  title: z.string().trim().min(1).max(200),
  message: z.string().trim().max(2000).optional(),
  /** ISO 8601 instant, in the future and at most 30 days away. */
  expiresAt: z
    .string()
    .refine((s) => /^\d{4}-\d{2}-\d{2}T/.test(s) && !Number.isNaN(Date.parse(s)), "Expected an ISO 8601 date and time"),
  /** Up to 5 addresses already known to the CRM (a customer's email or a sender in the mailboxes). */
  recipients: z.array(z.string().max(254)).max(5),
  customerId: z.string().min(1).max(100).optional(),
});

const shareRequest = defineOperation({
  id: "shares.create",
  method: "POST",
  path: "/shares",
  scopes: ["files:share"],
  rateClass: "write",
  input: { body: shareBody },
  output: actionRefSchema,
  mutation: true,
  ifMatch: false,
  successStatus: 202,
  audit: { resourceType: "action", resourceId: (_i, out) => out?.action.id ?? null },
  sample: { body: { storage: "locale", paths: ["x.pdf"], title: "x", expiresAt: "2030-01-01T00:00:00Z", recipients: [] } },
  summary: "Ask for approval to share files publicly",
  description:
    "Nothing is shared now: an admin approves the request in /approvazioni, and only then are the share and the emails to `recipients` created. The link is never returned to the API. `expiresAt` is required and at most 30 days away; at most 5 `recipients`, each an address already known to the CRM, otherwise 422. Counts against the daily `approvals` quota. Poll `GET /actions/{id}`.",
  async handler(ctx, input) {
    const b = input.body;
    try {
      const action = await proposeAction(
        ctx.db,
        ctx.principal,
        "share.create",
        { storage: b.storage, paths: b.paths, title: b.title, message: b.message, expiresAt: new Date(b.expiresAt), recipients: b.recipients, customerId: b.customerId },
        { now: () => ctx.now, notify: ctx.deps.notify },
      );
      ctx.revalidate("/approvazioni");
      ctx.revalidate("/");
      return { status: 202, body: { action: { id: action.id, kind: action.kind, status: action.status } } };
    } catch (e) {
      throw mapServiceError(e, {});
    }
  },
});

export const ops: ApiOperation[] = [shareRequest];
