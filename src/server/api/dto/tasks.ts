import { z } from "zod";
import { STATUSES } from "@/domain/status";
import type { Task } from "@/server/tasks";
import { dateKeySchema, isoOrNull, iso } from "./common";
import { etagOf } from "../etag";

/** The project a task belongs to, only for a key with `jobs:read`. */
export const taskJobSchema = z.object({
  code: z.string(),
  title: z.string(),
  status: z.enum(STATUSES.map((s) => s.key) as [string, ...string[]]),
});
export type TaskJobInfo = z.infer<typeof taskJobSchema>;

export const taskSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** Always present: the id alone says nothing about the project. */
  jobId: z.string().nullable(),
  job: taskJobSchema.optional(),
  assigneeId: z.string(),
  createdById: z.string(),
  dueDate: dateKeySchema.nullable(),
  doneAt: z.string().nullable(),
  doneById: z.string().nullable(),
  createdAt: z.string(),
  /** The ETag of this task: use it in `If-Match` of `PATCH /tasks/{id}`. */
  etag: z.string(),
});
export type TaskDto = z.infer<typeof taskSchema>;

/** The fields the ETag stands for: the task itself, never the optional project info. */
export const taskEtagCore = (t: Task) => ({
  id: t.id,
  title: t.title,
  jobId: t.jobId,
  assigneeId: t.assigneeId,
  createdById: t.createdById,
  dueDate: t.dueDate,
  doneAt: isoOrNull(t.doneAt),
  doneById: t.doneById,
});

export const taskEtag = (t: Task): string => etagOf(taskEtagCore(t));

/** Explicit allowlist. `job` only when the caller passes it (key with `jobs:read`). */
export function toTaskDto(t: Task, job?: TaskJobInfo | null): TaskDto {
  return {
    id: t.id,
    title: t.title,
    jobId: t.jobId,
    ...(job ? { job } : {}),
    assigneeId: t.assigneeId,
    createdById: t.createdById,
    dueDate: t.dueDate,
    doneAt: isoOrNull(t.doneAt),
    doneById: t.doneById,
    createdAt: iso(t.createdAt),
    etag: taskEtag(t),
  };
}
