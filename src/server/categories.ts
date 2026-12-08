import type { Locale } from "@/i18n/locales";
import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobCategory, jobService, projectCategory, projectService } from "@/db/schema";
import {
  CATEGORY_LABEL_MAX,
  isCategoryColor,
  nextCategoryColor,
  SERVICE_LABEL_MAX,
  uniqueSlug,
  type CategoryRef,
  type ServiceRef,
} from "@/domain/categories";
import type { CatalogLabels } from "@/domain/job-changes";
import { MSG } from "@/domain/intake";
import { IntakeFieldError, userError } from "@/server/errors";
import domainMsg from "@/i18n/messages/server-domain";
import msg from "@/i18n/messages/server-core";
import { ref, renderRef } from "@/i18n/ref";

/**
 * Project categories and services (Impostazioni › Categorie) and their link to projects
 * (`job_category`, `job_service`). Ids are slugs generated from the label at creation and never change
 * (renaming only changes the label), so old links, rules and URLs stay valid.
 */

export const CATEGORY_LAST = renderRef(ref(msg, "categories.last"), "it");
export const CATEGORY_NOT_FOUND = renderRef(ref(msg, "categories.notFound"), "it");
export const SERVICE_NOT_FOUND = renderRef(ref(msg, "notFound.service"), "it");
export const CATEGORY_DUPLICATE = renderRef(ref(msg, "categories.duplicate"), "it");
export const SERVICE_DUPLICATE = renderRef(ref(msg, "categories.serviceDuplicate"), "it");
export const COLOR_INVALID = renderRef(ref(msg, "categories.colorInvalid"), "it");

export type ServiceRow = ServiceRef & { position: number; archived: boolean; jobCount: number };
export type CategoryRow = CategoryRef & {
  position: number;
  archived: boolean;
  /** Projects that have this category (archived or not). */
  jobCount: number;
  services: ServiceRow[];
};

const asDb = (tx: unknown) => tx as Db;

/**
 * Categories by position, each with its services by position and the number of projects.
 * Archived categories and services are left out unless `includeArchived`.
 */
export function listCategories(db: Db, opts: { includeArchived?: boolean; locale?: Locale } = {}): CategoryRow[] {
  const all = opts.includeArchived === true;
  const catCounts = new Map(
    db.select({ id: jobCategory.categoryId, n: count() }).from(jobCategory).groupBy(jobCategory.categoryId).all().map((r) => [r.id, r.n]),
  );
  const svcCounts = new Map(
    db.select({ id: jobService.serviceId, n: count() }).from(jobService).groupBy(jobService.serviceId).all().map((r) => [r.id, r.n]),
  );
  const services = db.select().from(projectService).orderBy(asc(projectService.position), asc(projectService.id)).all();
  return db
    .select()
    .from(projectCategory)
    .orderBy(asc(projectCategory.position), asc(projectCategory.id))
    .all()
    .filter((c) => all || !c.archivedAt)
    .map((c) => ({
      id: c.id,
      label: localizedCatalogLabel(c, opts.locale),
      color: c.color,
      position: c.position,
      archived: c.archivedAt != null,
      jobCount: catCounts.get(c.id) ?? 0,
      services: services
        .filter((s) => s.categoryId === c.id && (all || !s.archivedAt))
        .map((s) => ({
          id: s.id,
          categoryId: s.categoryId,
          label: localizedCatalogLabel(s, opts.locale),
          position: s.position,
          archived: s.archivedAt != null,
          jobCount: svcCounts.get(s.id) ?? 0,
        })),
    }));
}

/** Labels of every category and service (archived too), for timelines and history. */
export function catalogLabels(db: Db): CatalogLabels {
  const cats = new Map(db.select({ id: projectCategory.id, label: projectCategory.label }).from(projectCategory).all().map((c) => [c.id, c.label]));
  const svcs = new Map(db.select({ id: projectService.id, label: projectService.label }).from(projectService).all().map((s) => [s.id, s.label]));
  return { category: (id) => cats.get(id) ?? id, service: (id) => svcs.get(id) ?? id };
}

// ── management ───────────────────────────────────────────────────────────────────────────────

function cleanLabel(raw: unknown, max: number, what: "category" | "service"): string {
  const v = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!v) throw userError(msg, what === "category" ? "categories.nameRequired" : "categories.serviceNameRequired");
  if (v.length > max) throw userError(msg, what === "category" ? "categories.nameTooLong" : "categories.serviceNameTooLong", { max });
  return v;
}

/** Empty Croatian names fall back to the Italian catalog label. */
export function cleanCroatianLabel(raw: string | null | undefined, max: number): string | null {
  const value = raw?.trim().replace(/\s+/g, " ") ?? "";
  if (value.length > max) throw userError(msg, "validation.max", { max });
  return value || null;
}

export function localizedCatalogLabel(row: { label: string; labelHr?: string | null }, locale: "it" | "hr" = "it"): string {
  return locale === "hr" ? row.labelHr || row.label : row.label;
}

const sameLabel = (a: string, b: string) => a.localeCompare(b, "it", { sensitivity: "base" }) === 0;

/** Creates a category at the end of the list. The color defaults to the first unused palette color. */
export function createCategory(db: Db, input: { label: string; color?: string; labelHr?: string | null }, now: Date = new Date()): CategoryRef & { id: string } {
  const label = cleanLabel(input.label, CATEGORY_LABEL_MAX, "category");
  if (input.color !== undefined && !isCategoryColor(input.color)) throw userError(msg, "categories.colorInvalid");
  return db.transaction((txn) => {
    const tx = asDb(txn);
    const rows = tx.select().from(projectCategory).all();
    if (rows.some((r) => sameLabel(r.label, label))) throw userError(msg, "categories.duplicate");
    const id = uniqueSlug(label, new Set(rows.map((r) => r.id)), "categoria");
    const color = input.color ?? nextCategoryColor(rows.filter((r) => !r.archivedAt).map((r) => r.color));
    const position = rows.reduce((m, r) => Math.max(m, r.position + 1), 0);
    tx.insert(projectCategory).values({ id, label, labelHr: cleanCroatianLabel(input.labelHr, CATEGORY_LABEL_MAX), color, position, archivedAt: null, createdAt: now }).run();
    return { id, label, color };
  });
}

/** Renames and/or recolors a category (the id never changes). */
export function updateCategory(db: Db, id: string, patch: { label?: string; color?: string; labelHr?: string | null }): void {
  db.transaction((txn) => {
    const tx = asDb(txn);
    const row = tx.select().from(projectCategory).where(eq(projectCategory.id, id)).get();
    if (!row) throw userError(msg, "categories.notFound");
    const set: Partial<typeof projectCategory.$inferInsert> = {};
    if (patch.label !== undefined) {
      const label = cleanLabel(patch.label, CATEGORY_LABEL_MAX, "category");
      const others = tx.select().from(projectCategory).all().filter((r) => r.id !== id);
      if (others.some((r) => sameLabel(r.label, label))) throw userError(msg, "categories.duplicate");
      set.label = label;
    }
    if (patch.labelHr !== undefined) set.labelHr = cleanCroatianLabel(patch.labelHr, CATEGORY_LABEL_MAX);
    if (patch.color !== undefined) {
      if (!isCategoryColor(patch.color)) throw userError(msg, "categories.colorInvalid");
      set.color = patch.color;
    }
    if (Object.keys(set).length) tx.update(projectCategory).set(set).where(eq(projectCategory.id, id)).run();
  });
}

/** Swaps the position of a category with its neighbour of the same state (active / archived). */
function move<T extends { id: string; position: number }>(rows: T[], id: string, dir: "up" | "down"): { id: string; position: number }[] {
  const ordered = [...rows].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const i = ordered.findIndex((r) => r.id === id);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ordered.length) return [];
  const a = ordered[i];
  const b = ordered[j];
  // positions may tie after manual edits: renumber, then swap
  const pos = new Map(ordered.map((r, k) => [r.id, k]));
  pos.set(a.id, j);
  pos.set(b.id, i);
  return [...pos].map(([rid, position]) => ({ id: rid, position }));
}

/** Moves a category one place up or down among the categories of the same state; at the ends nothing happens. */
export function moveCategory(db: Db, id: string, dir: "up" | "down"): void {
  db.transaction((txn) => {
    const tx = asDb(txn);
    const all = tx.select().from(projectCategory).all();
    const row = all.find((r) => r.id === id);
    if (!row) throw userError(msg, "categories.notFound");
    const peers = all.filter((r) => (r.archivedAt != null) === (row.archivedAt != null));
    // renumber the peers; the others keep their positions (they are never shown in the same list)
    for (const { id: rid, position } of move(peers, id, dir)) {
      tx.update(projectCategory).set({ position }).where(eq(projectCategory.id, rid)).run();
    }
  });
}

/** Archives a category: it can no longer be assigned, projects that have it keep it. The last active one stays. */
export function archiveCategory(db: Db, id: string, now: Date = new Date()): void {
  db.transaction((txn) => {
    const tx = asDb(txn);
    const all = tx.select().from(projectCategory).all();
    const row = all.find((r) => r.id === id);
    if (!row) throw userError(msg, "categories.notFound");
    if (row.archivedAt) return;
    if (all.filter((r) => !r.archivedAt && r.id !== id).length === 0) throw userError(msg, "categories.last");
    tx.update(projectCategory).set({ archivedAt: now }).where(eq(projectCategory.id, id)).run();
  });
}

export function restoreCategory(db: Db, id: string): void {
  const r = db.update(projectCategory).set({ archivedAt: null }).where(eq(projectCategory.id, id)).returning({ id: projectCategory.id }).get();
  if (!r) throw userError(msg, "categories.notFound");
}

/** Creates a service at the end of its category. */
export function createService(db: Db, input: { categoryId: string; label: string; labelHr?: string | null }, now: Date = new Date()): ServiceRef {
  const label = cleanLabel(input.label, SERVICE_LABEL_MAX, "service");
  return db.transaction((txn) => {
    const tx = asDb(txn);
    if (!tx.select({ id: projectCategory.id }).from(projectCategory).where(eq(projectCategory.id, input.categoryId)).get()) {
      throw userError(msg, "categories.notFound");
    }
    const rows = tx.select().from(projectService).all();
    const mine = rows.filter((r) => r.categoryId === input.categoryId);
    if (mine.some((r) => sameLabel(r.label, label))) throw userError(msg, "categories.serviceDuplicate");
    const id = uniqueSlug(label, new Set(rows.map((r) => r.id)), "servizio");
    const position = mine.reduce((m, r) => Math.max(m, r.position + 1), 0);
    tx.insert(projectService).values({ id, categoryId: input.categoryId, label, labelHr: cleanCroatianLabel(input.labelHr, SERVICE_LABEL_MAX), position, archivedAt: null, createdAt: now }).run();
    return { id, categoryId: input.categoryId, label };
  });
}

export function renameService(db: Db, id: string, labelRaw: string, labelHr?: string | null): void {
  const label = cleanLabel(labelRaw, SERVICE_LABEL_MAX, "service");
  db.transaction((txn) => {
    const tx = asDb(txn);
    const row = tx.select().from(projectService).where(eq(projectService.id, id)).get();
    if (!row) throw userError(msg, "notFound.service");
    const others = tx.select().from(projectService).where(eq(projectService.categoryId, row.categoryId)).all().filter((r) => r.id !== id);
    if (others.some((r) => sameLabel(r.label, label))) throw userError(msg, "categories.serviceDuplicate");
    tx.update(projectService).set({ label, ...(labelHr !== undefined ? { labelHr: cleanCroatianLabel(labelHr, SERVICE_LABEL_MAX) } : {}) }).where(eq(projectService.id, id)).run();
  });
}

export function moveService(db: Db, id: string, dir: "up" | "down"): void {
  db.transaction((txn) => {
    const tx = asDb(txn);
    const row = tx.select().from(projectService).where(eq(projectService.id, id)).get();
    if (!row) throw userError(msg, "notFound.service");
    const peers = tx
      .select()
      .from(projectService)
      .where(eq(projectService.categoryId, row.categoryId))
      .all()
      .filter((r) => (r.archivedAt != null) === (row.archivedAt != null));
    for (const { id: rid, position } of move(peers, id, dir)) {
      tx.update(projectService).set({ position }).where(eq(projectService.id, rid)).run();
    }
  });
}

export function archiveService(db: Db, id: string, now: Date = new Date()): void {
  const r = db.update(projectService).set({ archivedAt: now }).where(and(eq(projectService.id, id), sql`${projectService.archivedAt} is null`)).returning({ id: projectService.id }).get();
  if (!r && !db.select({ id: projectService.id }).from(projectService).where(eq(projectService.id, id)).get()) throw userError(msg, "notFound.service");
}

export function restoreService(db: Db, id: string): void {
  const r = db.update(projectService).set({ archivedAt: null }).where(eq(projectService.id, id)).returning({ id: projectService.id }).get();
  if (!r) throw userError(msg, "notFound.service");
}

// ── projects ↔ categories ────────────────────────────────────────────────────────────────────

/** Categories and services of one project, in catalog order (archived ones included: history stays visible). */
export type JobCatalog = { categories: CategoryRef[]; services: ServiceRef[] };

export const EMPTY_JOB_CATALOG: JobCatalog = { categories: [], services: [] };

/** Categories and services of many projects at once (a project without any gets an empty entry). */
export function loadJobCatalogs(db: Db, jobIds: readonly string[], locale: Locale = "it"): Map<string, JobCatalog> {
  const out = new Map<string, JobCatalog>();
  const ids = [...new Set(jobIds)];
  for (const id of ids) out.set(id, { categories: [], services: [] });
  if (ids.length === 0) return out;
  // chunked: the IN list stays below SQLite's variable limit on big lists
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const cats = db
      .select({ jobId: jobCategory.jobId, id: projectCategory.id, label: projectCategory.label, labelHr: projectCategory.labelHr, color: projectCategory.color })
      .from(jobCategory)
      .innerJoin(projectCategory, eq(projectCategory.id, jobCategory.categoryId))
      .where(inArray(jobCategory.jobId, chunk))
      .orderBy(asc(projectCategory.position), asc(projectCategory.id))
      .all();
    for (const r of cats) out.get(r.jobId)!.categories.push({ id: r.id, label: localizedCatalogLabel(r, locale), color: r.color });
    const svcs = db
      .select({ jobId: jobService.jobId, id: projectService.id, categoryId: projectService.categoryId, label: projectService.label, labelHr: projectService.labelHr })
      .from(jobService)
      .innerJoin(projectService, eq(projectService.id, jobService.serviceId))
      .innerJoin(projectCategory, eq(projectCategory.id, projectService.categoryId))
      .where(inArray(jobService.jobId, chunk))
      .orderBy(asc(projectCategory.position), asc(projectService.position), asc(projectService.id))
      .all();
    for (const r of svcs) out.get(r.jobId)!.services.push({ id: r.id, categoryId: r.categoryId, label: localizedCatalogLabel(r, locale) });
  }
  return out;
}

export function loadJobCatalog(db: Db, jobId: string, locale: Locale = "it"): JobCatalog {
  return loadJobCatalogs(db, [jobId], locale).get(jobId) ?? EMPTY_JOB_CATALOG;
}

export type CategorySelection = { categoryIds: string[]; serviceIds: string[] };

/**
 * Checks a project's categories and services (Italian `IntakeFieldError` on `categoryIds` / `serviceIds`):
 * at least one category; every id exists; a service belongs to one of the selected categories;
 * an archived category or service can only stay where the project already has it (`current`).
 * Returns the selection without duplicates.
 */
export function validateSelection(db: Db, sel: { categoryIds: readonly string[]; serviceIds?: readonly string[] }, current?: CategorySelection): CategorySelection {
  const categoryIds = [...new Set(sel.categoryIds)];
  const serviceIds = [...new Set(sel.serviceIds ?? [])];
  if (categoryIds.length === 0) throw new IntakeFieldError("categoryIds", MSG.categories, ref(domainMsg, "intake.categories"));
  const cats = new Map(db.select().from(projectCategory).where(inArray(projectCategory.id, categoryIds)).all().map((c) => [c.id, c]));
  for (const id of categoryIds) {
    const c = cats.get(id);
    if (!c) throw new IntakeFieldError("categoryIds", MSG.categoryInvalid, ref(domainMsg, "intake.categoryInvalid"));
    if (c.archivedAt && !current?.categoryIds.includes(id)) throw new IntakeFieldError("categoryIds", MSG.categoryArchived, ref(domainMsg, "intake.categoryArchived"));
  }
  if (serviceIds.length > 0) {
    const svcs = new Map(db.select().from(projectService).where(inArray(projectService.id, serviceIds)).all().map((s) => [s.id, s]));
    for (const id of serviceIds) {
      const s = svcs.get(id);
      if (!s) throw new IntakeFieldError("serviceIds", MSG.serviceInvalid, ref(domainMsg, "intake.serviceInvalid"));
      if (!categoryIds.includes(s.categoryId)) throw new IntakeFieldError("serviceIds", MSG.serviceCategory, ref(domainMsg, "intake.serviceCategory"));
      if (s.archivedAt && !current?.serviceIds.includes(id)) throw new IntakeFieldError("serviceIds", MSG.serviceArchived, ref(domainMsg, "intake.serviceArchived"));
    }
  }
  return { categoryIds, serviceIds };
}

/** Ids of the categories and services a project has now (no joins: archived and unknown ones included). */
export function currentSelection(db: Db, jobId: string): CategorySelection {
  return {
    categoryIds: db.select({ id: jobCategory.categoryId }).from(jobCategory).where(eq(jobCategory.jobId, jobId)).all().map((r) => r.id),
    serviceIds: db.select({ id: jobService.serviceId }).from(jobService).where(eq(jobService.jobId, jobId)).all().map((r) => r.id),
  };
}

/** Replaces the categories and services of a project (already validated). */
export function writeSelection(db: Db, jobId: string, sel: CategorySelection): void {
  db.delete(jobCategory).where(eq(jobCategory.jobId, jobId)).run();
  db.delete(jobService).where(eq(jobService.jobId, jobId)).run();
  for (const categoryId of sel.categoryIds) db.insert(jobCategory).values({ jobId, categoryId }).run();
  for (const serviceId of sel.serviceIds) db.insert(jobService).values({ jobId, serviceId }).run();
}

/** Category of the first project id in `ids` order → map jobId → first category, for coloured edges. */
export function firstCategoryOf(catalogs: Map<string, JobCatalog>, jobId: string | null | undefined): CategoryRef | null {
  return (jobId && catalogs.get(jobId)?.categories[0]) || null;
}
