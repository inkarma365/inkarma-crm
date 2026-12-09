import { z } from "zod";
import type { CategoryRow } from "@/server/categories";

export const catalogSchema = z.object({
  categories: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      color: z.string(),
      services: z.array(z.object({ id: z.string(), label: z.string() })),
    }),
  ),
  /** People a project can be assigned to: id and name only, never the email; service accounts are not listed. */
  users: z.array(z.object({ id: z.string(), name: z.string() })),
});

export function toCatalogDto(categories: CategoryRow[], users: { id: string; name: string }[]): z.infer<typeof catalogSchema> {
  return {
    categories: categories.map((c) => ({
      id: c.id,
      label: c.label,
      color: c.color,
      services: c.services.map((s) => ({ id: s.id, label: s.label })),
    })),
    users: users.map((u) => ({ id: u.id, name: u.name })),
  };
}
