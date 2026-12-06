"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { projectHref } from "@/domain/paths";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { addAssignee, editJob, loadEditableJob, removeAssignee, type EditableJob, type JobEditPatch } from "@/server/job-edit";
import { STALE_STATUS } from "@/server/status";

/** Task 12b (I4): "Modifica progetto" and the "Assegnatari" card. Every action re-checks the session. */

type Result = { ok: true } | { ok: false; error: string };
/** On STALE_STATUS, `current` is the job as it is now: the dialog merges it with the user's edits. */
export type EditJobResult = { ok: true } | { ok: false; error: string; current?: EditableJob };
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;

/** `expectedUpdatedAt`: job.updatedAt (epoch ms) the form is based on; changed meanwhile → stale + current data. */
export async function editJobAction(jobId: string, patch: JobEditPatch, expectedUpdatedAt: number): Promise<EditJobResult> {
  const user = await requireUser();
  if (!isId(jobId) || typeof patch !== "object" || patch === null || !Number.isSafeInteger(expectedUpdatedAt)) {
    return { ok: false, error: "Richiesta non valida" };
  }
  try {
    editJob(getDb(), jobId, patch, { byUserId: user.id, expectedUpdatedAt }, getDeps());
  } catch (e) {
    const error = userMessage(e, "editJob");
    if (error === STALE_STATUS) return { ok: false, error, current: loadEditableJob(getDb(), jobId) ?? undefined };
    return { ok: false, error };
  }
  revalidatePath(projectHref(jobId));
  return { ok: true };
}

export async function addAssigneeAction(jobId: string, userId: string): Promise<Result> {
  const user = await requireUser();
  if (!isId(jobId) || !isId(userId)) return { ok: false, error: "Richiesta non valida" };
  try {
    addAssignee(getDb(), jobId, userId, user.id, getDeps());
  } catch (e) {
    return { ok: false, error: userMessage(e, "addAssignee") };
  }
  revalidatePath(projectHref(jobId));
  return { ok: true };
}

export async function removeAssigneeAction(jobId: string, userId: string): Promise<Result> {
  const user = await requireUser();
  if (!isId(jobId) || !isId(userId)) return { ok: false, error: "Richiesta non valida" };
  try {
    removeAssignee(getDb(), jobId, userId, user.id);
  } catch (e) {
    return { ok: false, error: userMessage(e, "removeAssignee") };
  }
  revalidatePath(projectHref(jobId));
  return { ok: true };
}
