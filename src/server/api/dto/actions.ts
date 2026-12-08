import { z } from "zod";
import { API_ACTION_KINDS, API_ACTION_STATUSES } from "@/db/schema";
import type { ActionRow, SharePayload } from "../approvals";
import { iso, isoOrNull } from "./common";

/** The answer to a proposal (202): just enough to poll `GET /actions/{id}`. */
export const actionRefSchema = z.object({
  action: z.object({ id: z.string(), kind: z.enum(API_ACTION_KINDS), status: z.enum(API_ACTION_STATUSES) }),
});

/**
 * A request of the key. Allowlist: no payload, no WhatsApp or public URL, no token. `result` holds
 * only counters and statuses (and the id of a share created from the request); `recipients` the
 * addresses the request resolved, and for a project's request only with `customers:read` (they are
 * the customer's own address), otherwise just their number.
 */
export const actionSchema = z.object({
  id: z.string(),
  kind: z.enum(API_ACTION_KINDS),
  status: z.enum(API_ACTION_STATUSES),
  targetType: z.string(),
  targetId: z.string(),
  recipientCount: z.number().int(),
  recipients: z.array(z.string()).optional(),
  /** Why each recipient of a share was known when asked: a customer's email, or only a sender of a received email. */
  recipientSources: z.array(z.object({ address: z.string(), source: z.enum(["customer", "sender"]) })).optional(),
  /** Some recipient is known only as the sender of a received email (anyone can plant that). */
  senderOnlyWarning: z.boolean(),
  contactChangedWarning: z.boolean(),
  result: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
});
export const actionDetailSchema = z.object({ action: actionSchema });
export type ActionDto = z.infer<typeof actionSchema>;

function sourcesOf(a: ActionRow): Record<string, "customer" | "sender"> {
  return a.kind === "share.create" ? ((a.payload as SharePayload).recipientSources ?? {}) : {};
}

export function toActionDto(a: ActionRow, view: { customers: boolean }): ActionDto {
  const showRecipients = a.kind === "share.create" || view.customers;
  return {
    id: a.id,
    kind: a.kind,
    status: a.status,
    targetType: a.targetType,
    targetId: a.targetId,
    recipientCount: a.recipients.length,
    ...(showRecipients ? { recipients: a.recipients } : {}),
    ...(a.kind === "share.create" ? { recipientSources: a.recipients.map((address) => ({ address, source: sourcesOf(a)[address] ?? "sender" })) } : {}),
    senderOnlyWarning: a.recipients.some((r) => sourcesOf(a)[r] === "sender"),
    contactChangedWarning: a.contactChangedWarning,
    result: a.result as ActionDto["result"],
    error: a.error,
    createdAt: iso(a.createdAt),
    decidedAt: isoOrNull(a.decidedAt),
  };
}
