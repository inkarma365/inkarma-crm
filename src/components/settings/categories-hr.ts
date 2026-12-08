import type { Db } from "@/db/client";
import { projectCategory, projectService } from "@/db/schema";
import { listCategories } from "@/server/categories";
import type { CategoryRowHr } from "./category-names";

/**
 * `listCategories` plus the Croatian names. Server only (the types and `displayName` are in category-names.ts): the shared catalog listing carries just the
 * Italian label, so the Croatian ones are read here (the editor and the rules page both need them).
 */
export function listCategoriesHr(db: Db, opts: { includeArchived?: boolean } = {}): CategoryRowHr[] {
  const categoryHr = new Map(db.select({ id: projectCategory.id, hr: projectCategory.labelHr }).from(projectCategory).all().map((r) => [r.id, r.hr]));
  const serviceHr = new Map(db.select({ id: projectService.id, hr: projectService.labelHr }).from(projectService).all().map((r) => [r.id, r.hr]));
  return listCategories(db, opts).map((c) => ({
    ...c,
    labelHr: categoryHr.get(c.id) ?? null,
    services: c.services.map((s) => ({ ...s, labelHr: serviceHr.get(s.id) ?? null })),
  }));
}
