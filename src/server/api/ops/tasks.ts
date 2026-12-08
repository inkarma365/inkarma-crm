import { and, desc, eq, inArray, isNull, isNotNull, lt, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { job, task } from "@/db/schema";
import { projectHref } from "@/domain/paths";
import { isDateKey } from "@/domain/rome-time";
import { getActiveUserIds } from "@/server/active-users";
import { ASSIGNEE_INVALID, addTask, completeTask, reopenTask, TASK_FORBIDDEN, TASK_NOT_FOUND, TASK_TITLE_MAX, updateTask, type Task } from "@/server/tasks";
import { JOB_CLOSED } from "@/server/job-edit";
import { taskEtagCore, taskSchema, toTaskDto, type TaskDto, type TaskJobInfo } from "../dto/tasks";
import { ApiError, conflict, mapServiceError, notFound } from "../errors";
import { cursorParam, decodeCursor, encodeCursor, limitParam, pageOf } from "../pagination";
import { defineOperation, type ApiOperation, type OperationContext } from "../registry/types";
import { fieldError, JOB_NOT_FOUND } from "./jobs";

const idParams = z.strictObject({ id: z.string().min(1).max(100) });
const id = z.string().min(1).max(100);
const day = z.string().refine((d) => isDateKey(d) && d >= "2000-01-01" && d <= "2099-12-31", "Expected a date as YYYY-MM-DD");
const title = z.string().trim().min(1).max(TASK_TITLE_MAX);

const createBody = z.strictObject({
  title,
  jobId: id.nullable().optional(),
  /** Default: the service account itself. */
  assigneeId: id.optional(),
  dueDate: day.nullable().optional(),
});

/** `dueDate: null` clears the date. */
const patchBody = z
  .strictObject({ title: title.optional(), assigneeId: id.optional(), dueDate: day.nullable().optional() })
  .refine((b) => Object.keys(b).length > 0, "Send at least one field");

const listQuery = z.strictObject({
  mine: z.enum(["true", "false"]).optional(),
  jobId: id.optional(),
  status: z.enum(["open", "done", "all"]).default("open"),
  cursor: cursorParam,
  limit: limitParam,
});

const hasScope = (ctx: OperationContext, s: "jobs:read") => ctx.principal.scopes.includes(s);

/** A task the service account cannot act on does not exist for it (404, never 403). */
const taskErrors: Record<string, ApiError | (() => ApiError)> = {
  [TASK_NOT_FOUND]: notFound(),
  [TASK_FORBIDDEN]: notFound(),
  [JOB_CLOSED]: () => conflict("The project is closed: reopen it before changing its tasks"),
  [JOB_NOT_FOUND]: () => fieldError("jobId", "Project not found"),
  [ASSIGNEE_INVALID]: () => fieldError("assigneeId", "Only an active person can be assigned"),
};

/** The assignee is the service account itself or an active person (never another service account). */
function assertAssignable(ctx: OperationContext, assigneeId: string | undefined) {
  if (assigneeId === undefined || assigneeId === ctx.principal.user.id) return;
  if (!getActiveUserIds(ctx.db).includes(assigneeId)) throw fieldError("assigneeId", "Only an active person can be assigned");
}

/** Project code, title and status of the given ids (only asked for by a key with `jobs:read`). */
function jobInfo(db: Db, ids: (string | null)[]): Map<string, TaskJobInfo> {
  const want = [...new Set(ids.filter((i): i is string => !!i))];
  if (want.length === 0) return new Map();
  const rows = db.select({ id: job.id, code: job.code, title: job.title, status: job.status }).from(job).where(inArray(job.id, want)).all();
  return new Map(rows.map((r) => [r.id, { code: r.code, title: r.title, status: r.status }]));
}

function toDtos(ctx: OperationContext, rows: Task[]): TaskDto[] {
  const info = hasScope(ctx, "jobs:read") ? jobInfo(ctx.db, rows.map((r) => r.jobId)) : new Map<string, TaskJobInfo>();
  return rows.map((t) => toTaskDto(t, t.jobId ? info.get(t.jobId) : null));
}

const one = (ctx: OperationContext, t: Task, status?: number) => ({
  ...(status ? { status } : {}),
  body: toDtos(ctx, [t])[0],
});

function refresh(ctx: OperationContext, t: Task) {
  ctx.revalidate("/");
  if (t.jobId) ctx.revalidate(projectHref(t.jobId));
}

const taskAudit = { resourceType: "task", resourceId: (i: { params: { id: string } }) => i.params.id };

// ── operations ───────────────────────────────────────────────────────────────────────────────

const list = defineOperation({
  id: "tasks.list",
  method: "GET",
  path: "/tasks",
  scopes: (input) => (input.query.jobId ? ["tasks:read", "jobs:read"] : ["tasks:read"]),
  rateClass: "read",
  input: { query: listQuery },
  output: pageOf(taskSchema),
  mutation: false,
  ifMatch: false,
  audit: { resourceType: "task", resourceId: () => null },
  summary: "List tasks",
  description:
    "Without `jobId`: the tasks the service account created or is assigned (`mine=true`: only those assigned to it). With `jobId` (needs jobs:read as well): every task of that project. `status` is open (default), done or all. Newest first, with an opaque `cursor`. `job` (code, title, status) is present only with jobs:read; each item carries its `etag` for PATCH.",
  sample: { query: {} },
  async handler(ctx, input) {
    const { mine, jobId, status, cursor, limit } = input.query;
    const me = ctx.principal.user.id;
    const conds: SQL[] = [];
    if (jobId) conds.push(eq(task.jobId, jobId));
    if (mine === "true") conds.push(eq(task.assigneeId, me));
    else if (!jobId) conds.push(or(eq(task.assigneeId, me), eq(task.createdById, me))!);
    if (status === "open") conds.push(isNull(task.doneAt));
    if (status === "done") conds.push(isNotNull(task.doneAt));
    const after = cursor ? decodeCursor(cursor, z.object({ c: z.number(), i: z.string() })) : undefined;
    if (after) {
      const t = new Date(after.c);
      conds.push(or(lt(task.createdAt, t), and(eq(task.createdAt, t), lt(task.id, after.i)))!);
    }
    const rows = ctx.db
      .select()
      .from(task)
      .where(and(...conds))
      .orderBy(desc(task.createdAt), desc(task.id))
      .limit(limit + 1)
      .all();
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      body: {
        items: toDtos(ctx, page),
        nextCursor: rows.length > limit && last ? encodeCursor({ c: last.createdAt.getTime(), i: last.id }) : null,
      },
    };
  },
});

const create = defineOperation({
  id: "tasks.create",
  method: "POST",
  path: "/tasks",
  scopes: ["tasks:write"],
  rateClass: "write",
  input: { body: createBody },
  output: taskSchema,
  successStatus: 201,
  mutation: true,
  ifMatch: false,
  etag: true,
  audit: { resourceType: "task", resourceId: (_i, o) => o?.id ?? null },
  summary: "Create a task",
  description:
    "A reminder, or a task of a project (`jobId`; a closed project refuses it with 409). The assignee defaults to the service account; another assignee must be an active person and is notified inside the CRM. `dueDate` is YYYY-MM-DD (Europe/Rome).",
  sample: { body: { title: "Richiamare il cliente" } },
  async handler(ctx, input) {
    assertAssignable(ctx, input.body.assigneeId);
    try {
      const t = addTask(ctx.db, input.body, ctx.principal.user.id, ctx.deps);
      refresh(ctx, t);
      return { ...one(ctx, t, 201), headers: { ETag: toTaskDto(t).etag } };
    } catch (e) {
      throw mapServiceError(e, taskErrors);
    }
  },
});

const update = defineOperation({
  id: "tasks.update",
  method: "PATCH",
  path: "/tasks/{id}",
  scopes: ["tasks:write"],
  rateClass: "write",
  input: { params: idParams, body: patchBody },
  output: taskSchema,
  mutation: true,
  ifMatch: true,
  etag: true,
  audit: taskAudit,
  summary: "Edit a task",
  description:
    "Title, assignee and due date (`null` clears it). A task the service account did not create and is not assigned is not found (404). A task of a closed project cannot be changed (409). Needs `If-Match` (the `etag` of the task).",
  sample: { params: { id: "t1" }, body: { title: "Nuovo titolo" } },
  async handler(ctx, input) {
    assertAssignable(ctx, input.body.assigneeId);
    try {
      const t = updateTask(ctx.db, input.params.id, input.body, ctx.principal.user.id, ctx.deps, (stored) =>
        ctx.assertIfMatch(taskEtagCore(stored)),
      );
      refresh(ctx, t);
      return { ...one(ctx, t), headers: { ETag: toTaskDto(t).etag } };
    } catch (e) {
      throw mapServiceError(e, taskErrors);
    }
  },
});

function transition(kind: "complete" | "reopen") {
  const run = kind === "complete" ? completeTask : reopenTask;
  return defineOperation({
    id: `tasks.${kind}`,
    method: "POST",
    path: `/tasks/{id}/${kind}`,
    scopes: ["tasks:write"],
    rateClass: "write",
    input: { params: idParams },
    output: taskSchema,
    mutation: true,
    ifMatch: false,
    etag: true,
    audit: taskAudit,
    summary: kind === "complete" ? "Complete a task" : "Reopen a task",
    description:
      kind === "complete"
        ? "Marks the task done (a task of a project also writes a note in its timeline). Already done: nothing changes."
        : "Opens a completed task again, with a note in the project's timeline. Not done: nothing changes.",
    sample: { params: { id: "t1" } },
    async handler(ctx, input) {
      try {
        const t = run(ctx.db, input.params.id, ctx.principal.user.id, ctx.now);
        refresh(ctx, t);
        return { ...one(ctx, t), headers: { ETag: toTaskDto(t).etag } };
      } catch (e) {
        throw mapServiceError(e, taskErrors);
      }
    },
  });
}

export const ops: ApiOperation[] = [list, create, update, transition("complete"), transition("reopen")];
