import { z } from "zod";
import { STATUSES } from "@/domain/status";

const statusKeys = STATUSES.map((s) => s.key) as [string, ...string[]];

/**
 * Search result groups. A group is present only when the key has the matching `*:read` scope; the
 * customer name inside a project, domain or service row only with `customers:read`.
 */
export const searchSchema = z.object({
  customers: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  jobs: z
    .array(z.object({ id: z.string(), code: z.string(), title: z.string(), status: z.enum(statusKeys), customerName: z.string().optional() }))
    .optional(),
  /** `customerName` null: a domain without customer. */
  domains: z.array(z.object({ id: z.string(), name: z.string(), customerName: z.string().nullable().optional() })).optional(),
  services: z
    .array(z.object({ id: z.string(), description: z.string(), customerId: z.string(), cancelled: z.boolean(), customerName: z.string().optional() }))
    .optional(),
});
export type SearchDto = z.infer<typeof searchSchema>;
