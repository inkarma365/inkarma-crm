import { projectHref } from "@/domain/paths";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { job, note, task, todoOrder, todoPin, user } from "@/db/schema";
import { isDateKey, splitKey } from "@/domain/rome-time";
import { isTerminal } from "@/domain/status";
import type { Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { JOB_CLOSED } from "@/server/job-edit";
import { fireNotify } from "@/server/jobs";
import { addNote } from "@/server/notes";
import { getTodo } from "@/server/todo";

export type Task = typeof task.$inferSelect;

export const TASK_TITLE_MAX = 200;
export const TASK_NOT_FOUND = "Attività non trovata";
export const TASK_FORBIDDEN = "Non puoi modificare questa attività";
export const ASSIGNEE_INVALID = "Persona non trovata o disattivata";
/** Reopening within this time of the completion is an undo ("Annulla"): the timeline note goes. */
export const UNDO_WINDOW_MS = 10 * 60_000;

const title = z
  .string({ error: "Scrivi cosa c'è da fare" })
  .trim()
  .min(1, "Scrivi cosa c'è da fare")
  .max(TASK_TITLE_MAX, `Titolo: al massimo ${TASK_TITLE_MAX} caratteri`);
const id = z.string().min(1).max(100);
const dueDate = z
  .string({ error: "Data non valida" })
  .refine((d) => isDateKey(d) && d >= "2000-01-01" && d <= "2099-12-31", "Data non valida")
  .nullish();

export const taskInput = z.object({
  title,
  /** null/absent: a free reminder. */
  jobId: id.nullish(),
  /** Default: whoever creates it. */
  assigneeId: id.nullish(),
  dueDate,
});
export type TaskInput = z.input<typeof taskInput>;

export const taskPatch = z.object({ title: title.optional(), assigneeId: id.optional(), dueDate });
export type TaskPatch = z.input<typeof taskPatch>;

/** A transaction exposes the same query API as Db (sync driver). */
const asDb = (tx: unknown) => tx as Db;

const nameOf = (db: Db, userId: string) => db.select({ name: user.name }).from(user).where(eq(user.id, userId)).get()?.name ?? "Utente";

function assertActive(db: Db, userId: string) {
  const ok = db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, userId), sql`coalesce(${user.banned}, 0) = 0`))
    .get();
  if (!ok) throw new UserError(ASSIGNEE_INVALID);
}

function jobRow(db: Db, jobId: string) {
  const j = db.select({ id: job.id, code: job.code, status: job.status }).from(job).where(eq(job.id, jobId)).get();
  if (!j) throw new UserError("Progetto non trovato");
  return j;
}

/** The task, if `byUserId` may act on it: its author, its assignee or an admin. */
function loadForUser(db: Db, taskId: string, byUserId: string): Task {
  const t = db.select().from(task).where(eq(task.id, taskId)).get();
  if (!t) throw new UserError(TASK_NOT_FOUND);
  if (t.createdById !== byUserId && t.assigneeId !== byUserId) {
    const role = db.select({ role: user.role }).from(user).where(eq(user.id, byUserId)).get()?.role;
    if (role !== "admin") throw new UserError(TASK_FORBIDDEN);
  }
  return t;
}

/** Tasks of a closed job are frozen like the job itself (Task 12b). */
function assertJobOpen(db: Db, jobId: string | null) {
  if (jobId && isTerminal(jobRow(db, jobId).status)) throw new UserError(JOB_CLOSED);
}

const dayLabel = (key: string) => {
  const [y, m, d] = splitKey(key);
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
};

/** "Nuova attività · RD-2026-0001" (or "· Promemoria") to the assignee, with their badge count. */
function notifyAssignee(db: Db, t: Task, jobCode: string | null, byUserId: string, deps: Deps) {
  if (t.assigneeId === byUserId) return;
  let badge: number | undefined;
  try {
    badge = getTodo(db, t.assigneeId, deps.now()).badgeCount;
  } catch (e) {
    console.error("[tasks] badge non calcolato", e);
  }
  fireNotify(deps, {
    userIds: [t.assigneeId],
    title: `Nuova attività · ${jobCode ?? "Promemoria"}`,
    body: [t.title, t.dueDate ? `entro il ${dayLabel(t.dueDate)}` : null, `da ${nameOf(db, byUserId)}`].filter(Boolean).join(" · "),
    url: t.jobId ? projectHref(t.jobId) : "/",
    // one notification per task: two reminders (url "/") must not replace each other
    tag: `task-${t.id}`,
    ...(badge !== undefined ? { badge } : {}),
  });
}

/** New task (refused on closed jobs). Assigning it to someone else notifies them. */
export function addTask(db: Db, raw: TaskInput, byUserId: string, deps: Deps): Task {
  const v = taskInput.parse(raw);
  const assigneeId = v.assigneeId ?? byUserId;
  const created = db.transaction((txn) => {
    const tx = asDb(txn);
    const j = v.jobId ? jobRow(tx, v.jobId) : null;
    if (j && isTerminal(j.status)) throw new UserError(JOB_CLOSED);
    assertActive(tx, assigneeId);
    const row = tx
      .insert(task)
      .values({
        id: crypto.randomUUID(),
        title: v.title,
        jobId: j?.id ?? null,
        assigneeId,
        createdById: byUserId,
        dueDate: v.dueDate ?? null,
        createdAt: deps.now(),
      })
      .returning()
      .get();
    return { row, code: j?.code ?? null };
  });
  notifyAssignee(db, created.row, created.code, byUserId, deps);
  return created.row;
}

const completedNote = (t: Task, name: string) => `Attività completata: ${t.title} (${name})`;

/** Marks it done; a job task also writes "Attività completata: <titolo> (<nome>)" in the timeline. */
export function completeTask(db: Db, taskId: string, byUserId: string, now: Date = new Date()): Task {
  return db.transaction((txn) => {
    const tx = asDb(txn);
    const t = loadForUser(tx, taskId, byUserId);
    assertJobOpen(tx, t.jobId);
    if (t.doneAt) return t;
    if (t.jobId) addNote(tx, { jobId: t.jobId, authorId: byUserId, body: completedNote(t, nameOf(tx, byUserId)) }, now);
    return tx.update(task).set({ doneAt: now, doneById: byUserId }).where(eq(task.id, taskId)).returning().get()!;
  });
}

/**
 * Opens it again, always noting "Attività riaperta: <titolo> (<nome>)" on a job task. When the
 * person who completed it reopens within UNDO_WINDOW_MS (the toast "Annulla"), their completion note
 * is removed too; otherwise both notes stay (someone else's work is never erased).
 */
export function reopenTask(db: Db, taskId: string, byUserId: string, now: Date = new Date()): Task {
  return db.transaction((txn) => {
    const tx = asDb(txn);
    const t = loadForUser(tx, taskId, byUserId);
    assertJobOpen(tx, t.jobId);
    if (!t.doneAt) return t;
    if (t.jobId) {
      const undo = t.doneById === byUserId && now.getTime() - t.doneAt.getTime() <= UNDO_WINDOW_MS;
      if (undo) {
        tx.delete(note)
          .where(
            and(
              eq(note.jobId, t.jobId),
              eq(note.authorId, byUserId),
              eq(note.createdAt, t.doneAt),
              eq(note.body, completedNote(t, nameOf(tx, byUserId))),
            ),
          )
          .run();
      }
      addNote(tx, { jobId: t.jobId, authorId: byUserId, body: `Attività riaperta: ${t.title} (${nameOf(tx, byUserId)})` }, now);
    }
    return tx.update(task).set({ doneAt: null, doneById: null }).where(eq(task.id, taskId)).returning().get()!;
  });
}

/** Title, due date (null clears it) and assignee; a new assignee other than the editor is notified. */
export function updateTask(
  db: Db,
  taskId: string,
  raw: TaskPatch,
  byUserId: string,
  deps: Deps,
  /** Runs inside the transaction on the stored task, once `byUserId` is known to be allowed; it may throw to refuse (the API's If-Match). */
  check?: (stored: Task) => void,
): Task {
  const v = taskPatch.parse(raw);
  const out = db.transaction((txn) => {
    const tx = asDb(txn);
    const t = loadForUser(tx, taskId, byUserId);
    check?.(t);
    assertJobOpen(tx, t.jobId);
    if (v.assigneeId && v.assigneeId !== t.assigneeId) assertActive(tx, v.assigneeId);
    const row = tx
      .update(task)
      .set({
        ...(v.title !== undefined ? { title: v.title } : {}),
        ...(v.assigneeId !== undefined ? { assigneeId: v.assigneeId } : {}),
        ...(v.dueDate !== undefined ? { dueDate: v.dueDate } : {}),
      })
      .where(eq(task.id, taskId))
      .returning()
      .get()!;
    return { row, before: t, code: t.jobId ? jobRow(tx, t.jobId).code : null };
  });
  if (out.row.assigneeId !== out.before.assigneeId) notifyAssignee(db, out.row, out.code, byUserId, deps);
  return out.row;
}

/** Deletes it with every pin and saved place on it. Author, assignee or admin only. */
export function deleteTask(db: Db, taskId: string, byUserId: string): { jobId: string | null } {
  return db.transaction((txn) => {
    const tx = asDb(txn);
    const t = loadForUser(tx, taskId, byUserId);
    tx.delete(todoPin).where(and(eq(todoPin.kind, "task"), eq(todoPin.refId, taskId))).run();
    tx.delete(todoOrder).where(and(eq(todoOrder.kind, "task"), eq(todoOrder.refId, taskId))).run();
    tx.delete(task).where(eq(task.id, taskId)).run();
    return { jobId: t.jobId };
  });
}

export type JobTask = {
  id: string;
  title: string;
  dueDate: string | null;
  assigneeId: string;
  assigneeName: string;
  createdById: string;
  doneAt: Date | null;
  doneByName: string | null;
  createdAt: Date;
};

/** Job page "Attività": open ones by due date (undated last), then completed ones, latest first. */
export function listJobTasks(db: Db, jobId: string): JobTask[] {
  const names = new Map(db.select({ id: user.id, name: user.name }).from(user).all().map((u) => [u.id, u.name]));
  const rows = db.select().from(task).where(eq(task.jobId, jobId)).orderBy(asc(task.createdAt), asc(task.id)).all();
  const open = rows
    .filter((t) => !t.doneAt)
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.createdAt.getTime() - b.createdAt.getTime());
  const done = rows.filter((t) => t.doneAt).sort((a, b) => b.doneAt!.getTime() - a.doneAt!.getTime());
  return [...open, ...done].map((t) => ({
    id: t.id,
    title: t.title,
    dueDate: t.dueDate,
    assigneeId: t.assigneeId,
    assigneeName: names.get(t.assigneeId) ?? "Utente rimosso",
    createdById: t.createdById,
    doneAt: t.doneAt,
    doneByName: t.doneById ? (names.get(t.doneById) ?? "Utente rimosso") : null,
    createdAt: t.createdAt,
  }));
}
