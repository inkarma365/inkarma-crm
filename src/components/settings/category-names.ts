import type { CategoryRow, ServiceRow } from "@/server/categories";

/** A service with its Croatian name (`null` = not set: Croatian viewers see the Italian one). */
export type ServiceRowHr = ServiceRow & { labelHr: string | null };
export type CategoryRowHr = Omit<CategoryRow, "services"> & { labelHr: string | null; services: ServiceRowHr[] };

/** Name of a category or service for a viewer: the Croatian name when set (Croatian viewers), else the Italian one. */
export const displayName = (x: { label: string; labelHr: string | null }, locale: string) =>
  locale === "hr" ? (x.labelHr ?? x.label) : x.label;
