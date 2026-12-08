"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { projectHref } from "@/domain/paths";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { addAssignee, editJob, loadEditableJob, removeAssignee, type EditableJob, type JobEditPatch } from "@/server/job-edit";
import { STALE_STATUS } from "@/server/status";
import { getLocale, getT } from "@/i18n/server";
import jobsActions from "@/i18n/messages/jobs-actions";

/** Task 12b (I4): "Modifica progetto" and the "Assegnatari" card. Every action re-checks the session. */

type Result = { ok: true } | { ok: false; error: string };
/** On STALE_STATUS, `current` is the job as it is now: the dialog merges it with the user's edits. */
export type EditJobResult = { ok: true } | { ok: false; error: string; current?: EditableJob };
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;

/** The generic "invalid request" failure, in the operator's language. */
const invalid = async (): Promise<Result> => ({ ok: false, error: (await getT(jobsActions))("invalid") });

/** `expectedUpdatedAt`: job.updatedAt (epoch ms) the form is based on; changed meanwhile → stale + current data. */
export async function editJobAction(jobId: string, patch: JobEditPatch, expectedUpdatedAt: number): Promise<EditJobResult> {
  const user = await requireUser();
  if (!isId(jobId) || typeof patch !== "object" || patch === null || !Number.isSafeInteger(expectedUpdatedAt)) {
    return await invalid();
  }
  try {
    editJob(getDb(), jobId, patch, { byUserId: user.id, expectedUpdatedAt }, getDeps());
  } catch (e) {
    // the stale check compares the Italian message: the translated one is for the operator only
    const stale = e instanceof Error && e.message === STALE_STATUS;
    const error = userMessage(e, "editJob", await getLocale());
    if (stale) return { ok: false, error, current: loadEditableJob(getDb(), jobId) ?? undefined };
    return { ok: false, error };
  }
  revalidatePath(projectHref(jobId));
  return { ok: true };
}

export async function addAssigneeAction(jobId: string, userId: string): Promise<Result> {
  const user = await requireUser();
  if (!isId(jobId) || !isId(userId)) return await invalid();
  try {
    addAssignee(getDb(), jobId, userId, user.id, getDeps());
  } catch (e) {
    return { ok: false, error: userMessage(e, "addAssignee", await getLocale()) };
  }
  revalidatePath(projectHref(jobId));
  return { ok: true };
}

export async function removeAssigneeAction(jobId: string, userId: string): Promise<Result> {
  const user = await requireUser();
  if (!isId(jobId) || !isId(userId)) return await invalid();
  try {
    removeAssignee(getDb(), jobId, userId, user.id);
  } catch (e) {
    return { ok: false, error: userMessage(e, "removeAssignee", await getLocale()) };
  }
  revalidatePath(projectHref(jobId));
  return { ok: true };
}
