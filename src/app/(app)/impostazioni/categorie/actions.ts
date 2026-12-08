"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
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
import { userMessage } from "@/server/errors";

/** Impostazioni › Categorie (admin only). Every action re-checks the session and never throws for user errors. */

export type CategoryResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type Direction = "up" | "down";

const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 200;
const BAD: { ok: false; error: string } = { ok: false, error: "Richiesta non valida" };

/** The catalog feeds pickers, filters and the calendar on every page: refresh them all. */
function done<T extends object>(extra?: T): { ok: true } & T {
  revalidatePath("/", "layout");
  return { ok: true, ...(extra as T) };
}

function guard<T extends object>(context: string, fn: () => T | void): CategoryResult<T> {
  try {
    return done(fn() ?? ({} as T));
  } catch (e) {
    return { ok: false, error: userMessage(e, context) };
  }
}

export async function createCategoryAction(input: { label: string; color?: string }): Promise<CategoryResult<{ id: string }>> {
  await requireAdmin();
  if (typeof input !== "object" || input === null) return BAD;
  return guard("categories:create", () => ({ id: createCategory(getDb(), input).id }));
}

/** Renames and/or recolors (`color` is a palette key). */
export async function updateCategoryAction(id: string, patch: { label?: string; color?: string }): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || typeof patch !== "object" || patch === null) return BAD;
  return guard("categories:update", () => updateCategory(getDb(), id, patch));
}

export async function moveCategoryAction(id: string, dir: Direction): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || (dir !== "up" && dir !== "down")) return BAD;
  return guard("categories:move", () => moveCategory(getDb(), id, dir));
}

/** Archive (`archived: true`, refused for the last active category) or restore. */
export async function setCategoryArchivedAction(id: string, archived: boolean): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || typeof archived !== "boolean") return BAD;
  return guard("categories:archive", () => (archived ? archiveCategory(getDb(), id) : restoreCategory(getDb(), id)));
}

export async function createServiceAction(input: { categoryId: string; label: string }): Promise<CategoryResult<{ id: string }>> {
  await requireAdmin();
  if (typeof input !== "object" || input === null || !isStr(input.categoryId)) return BAD;
  return guard("services:create", () => ({ id: createService(getDb(), input).id }));
}

export async function renameServiceAction(id: string, label: string): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || typeof label !== "string") return BAD;
  return guard("services:rename", () => renameService(getDb(), id, label));
}

export async function moveServiceAction(id: string, dir: Direction): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || (dir !== "up" && dir !== "down")) return BAD;
  return guard("services:move", () => moveService(getDb(), id, dir));
}

export async function setServiceArchivedAction(id: string, archived: boolean): Promise<CategoryResult> {
  await requireAdmin();
  if (!isStr(id) || typeof archived !== "boolean") return BAD;
  return guard("services:archive", () => (archived ? archiveService(getDb(), id) : restoreService(getDb(), id)));
}
