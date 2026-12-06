"use server";

import { projectHref } from "@/domain/paths";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getDb } from "@/db/client";
import type { ItemRef, PinKind, ReorderList } from "@/domain/priority";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { addTask, completeTask, deleteTask, reopenTask, type TaskInput } from "@/server/tasks";
import { pinItem, reorderTodo, resetTodoOrder, unpinItem } from "@/server/todo";

/**
 * Home "Da fare" and job "Attività" actions. Every action re-checks the session (the layout is
 * not a data boundary); the services check who may act on a task (author, assignee, admin) and
 * that pins and the saved order belong to the caller.
 */

type Fail = { ok: false; error: string; field?: string };
export type TodoActionResult = { ok: true } | Fail;

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;
const isKind = (v: unknown): v is PinKind => v === "job" || v === "task";
const isRef = (v: unknown): v is ItemRef => !!v && typeof v === "object" && isKind((v as ItemRef).kind) && isId((v as ItemRef).refId);
const MAX_ITEMS = 2000;
const BAD: Fail = { ok: false, error: "Richiesta non valida" };

function fail(e: unknown, context: string): Fail {
  const field = e instanceof ZodError ? String(e.issues[0]?.path[0] ?? "") || undefined : undefined;
  return { ok: false, error: userMessage(e, context), field };
}

function revalidate(jobId: string | null | undefined) {
  revalidatePath("/");
  if (jobId) revalidatePath(projectHref(jobId));
}

export async function addTaskAction(input: TaskInput): Promise<{ ok: true; id: string } | Fail> {
  const user = await requireUser();
  if (!input || typeof input !== "object") return BAD;
  try {
    const t = addTask(getDb(), input, user.id, getDeps());
    revalidate(t.jobId);
    return { ok: true, id: t.id };
  } catch (e) {
    return fail(e, "addTask");
  }
}

export async function completeTaskAction(id: string): Promise<TodoActionResult> {
  const user = await requireUser();
  if (!isId(id)) return BAD;
  try {
    const t = completeTask(getDb(), id, user.id, new Date());
    revalidate(t.jobId);
    return { ok: true };
  } catch (e) {
    return fail(e, "completeTask");
  }
}

export async function reopenTaskAction(id: string): Promise<TodoActionResult> {
  const user = await requireUser();
  if (!isId(id)) return BAD;
  try {
    const t = reopenTask(getDb(), id, user.id, new Date());
    revalidate(t.jobId);
    return { ok: true };
  } catch (e) {
    return fail(e, "reopenTask");
  }
}

export async function deleteTaskAction(id: string): Promise<TodoActionResult> {
  const user = await requireUser();
  if (!isId(id)) return BAD;
  try {
    const r = deleteTask(getDb(), id, user.id);
    revalidate(r.jobId);
    return { ok: true };
  } catch (e) {
    return fail(e, "deleteTask");
  }
}

export async function pinAction(kind: PinKind, refId: string, pinned: boolean): Promise<TodoActionResult> {
  const user = await requireUser();
  if (!isKind(kind) || !isId(refId) || typeof pinned !== "boolean") return BAD;
  try {
    if (pinned) pinItem(getDb(), user.id, kind, refId);
    else unpinItem(getDb(), user.id, kind, refId);
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return fail(e, "pinItem");
  }
}

export async function reorderTodoAction(list: ReorderList, items: ItemRef[]): Promise<TodoActionResult> {
  const user = await requireUser();
  if ((list !== "pinned" && list !== "todo") || !Array.isArray(items) || items.length > MAX_ITEMS || !items.every(isRef)) return BAD;
  try {
    reorderTodo(getDb(), user.id, list, items, new Date());
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return fail(e, "reorderTodo");
  }
}

export async function resetTodoOrderAction(): Promise<TodoActionResult> {
  const user = await requireUser();
  try {
    resetTodoOrder(getDb(), user.id);
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return fail(e, "resetTodoOrder");
  }
}
