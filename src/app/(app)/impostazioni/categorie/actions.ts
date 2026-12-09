"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { projectCategory, projectService } from "@/db/schema";
import { CATEGORY_LABEL_MAX, SERVICE_LABEL_MAX } from "@/domain/categories";
import { getLocale, getT } from "@/i18n/server";
import coreMessages from "@/i18n/messages/server-core";
import settingsCategories from "@/i18n/messages/settings-categories";
import { requireAdmin } from "@/lib/session";
import { z, vmsg } from "@/lib/zod-it";
import {
  archiveCategory,
  archiveService,
  createCategory,
  createService,
  moveCategory,
  moveService,
  renameService,
  restoreCategory,
  restoreService,
  updateCategory,
} from "@/server/categories";
import { userError, userMessage } from "@/server/errors";

/** Impostazioni › Categorie (admin only). Every action re-checks the session and never throws for user errors. */

export type CategoryResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type Direction = "up" | "down";

const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 200;
async function bad(): Promise<{ ok: false; error: string }> {
  return { ok: false, error: (await getT(settingsCategories))("errors.badRequest") };
}

/** The catalog feeds pickers, filters and the calendar on every page: refresh them all. */
function done<T extends object>(extra?: T): { ok: true } & T {
  revalidatePath("/", "layout");
  return { ok: true, ...(extra as T) };
}

async function guard<T extends object>(context: string, fn: () => T | void): Promise<CategoryResult<T>> {
  try {
    return done(fn() ?? ({} as T));
  } catch (e) {
    return { ok: false, error: userMessage(e, context, await getLocale()) };
  }
}

export async function createCategoryAction(input: { label: string; color?: string }): Promise<CategoryResult<{ id: string }>> {
  await requireAdmin();
  if (typeof input !== "object" || input === null) return bad();
  return guard("categories:create", () => ({ id: createCategory(getDb(), input).id }));
}

/** Renames and/or recolors (`color` is a palette key). */
export async function updateCategoryAction(id: string, patch: { label?: string; color?: string }): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || typeof patch !== "object" || patch === null) return bad();
  return guard("categories:update", () => updateCategory(getDb(), id, patch));
}

export async function moveCategoryAction(id: string, dir: Direction): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || (dir !== "up" && dir !== "down")) return bad();
  return guard("categories:move", () => moveCategory(getDb(), id, dir));
}

/** Archive (`archived: true`, refused for the last active category) or restore. */
export async function setCategoryArchivedAction(id: string, archived: boolean): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || typeof archived !== "boolean") return bad();
  return guard("categories:archive", () => (archived ? archiveCategory(getDb(), id) : restoreCategory(getDb(), id)));
}

export async function createServiceAction(input: { categoryId: string; label: string }): Promise<CategoryResult<{ id: string }>> {
  await requireAdmin();
  if (typeof input !== "object" || input === null || !isStr(input.categoryId)) return bad();
  return guard("services:create", () => ({ id: createService(getDb(), input).id }));
}

export async function renameServiceAction(id: string, label: string): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || typeof label !== "string") return bad();
  return guard("services:rename", () => renameService(getDb(), id, label));
}

export async function moveServiceAction(id: string, dir: Direction): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || (dir !== "up" && dir !== "down")) return bad();
  return guard("services:move", () => moveService(getDb(), id, dir));
}

export async function setServiceArchivedAction(id: string, archived: boolean): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || typeof archived !== "boolean") return bad();
  return guard("services:archive", () => (archived ? archiveService(getDb(), id) : restoreService(getDb(), id)));
}

/**
 * Croatian name of a category or service (shown to Croatian users instead of the Italian one).
 * Empty clears it. Written here because the shared catalog functions only know the Italian name.
 */
function cleanHr(raw: string, max: number): string | null {
  const v = raw.trim().replace(/\s+/g, " ");
  z.string().max(max, vmsg(settingsCategories, "hrName.tooLong", { max })).parse(v);
  return v || null;
}

export async function setCategoryLabelHrAction(id: string, labelHr: string): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || typeof labelHr !== "string") return bad();
  return guard("categories:label-hr", () => {
    const db = getDb();
    const value = cleanHr(labelHr, CATEGORY_LABEL_MAX);
    if (!db.select({ id: projectCategory.id }).from(projectCategory).where(eq(projectCategory.id, id)).get()) {
      throw userError(coreMessages, "categories.notFound");
    }
    db.update(projectCategory).set({ labelHr: value }).where(eq(projectCategory.id, id)).run();
  });
}

export async function setServiceLabelHrAction(id: string, labelHr: string): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || typeof labelHr !== "string") return bad();
  return guard("services:label-hr", () => {
    const db = getDb();
    const value = cleanHr(labelHr, SERVICE_LABEL_MAX);
    if (!db.select({ id: projectService.id }).from(projectService).where(eq(projectService.id, id)).get()) {
      throw userError(coreMessages, "notFound.service");
    }
    db.update(projectService).set({ labelHr: value }).where(eq(projectService.id, id)).run();
  });
}
