import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { job, note, task, todoPin, user } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import { UserError } from "@/server/errors";
import { JOB_CLOSED } from "@/server/job-edit";
import { createJob, intakeInput } from "@/server/jobs";
import { projectInput } from "../helpers/project";
import {
  addTask,
  completeTask,
  deleteTask,
  listJobTasks,
  reopenTask,
  TASK_FORBIDDEN,
  TASK_NOT_FOUND,
  UNDO_WINDOW_MS,
  updateTask,
} from "@/server/tasks";
import { pinItem } from "@/server/todo";

const NOW = new Date("2026-12-02T09:00:00Z");

function setup() {
  const db = createTestDb();
  for (const [id, name, role, banned] of [
    ["u1", "Anna", "user", false],
    ["u2", "Bruno", "user", false],
    ["u3", "Carla", "user", true],
    ["u4", "Dario", "user", false],
    ["ad", "Admin", "admin", false],
  ] as const) {
    db.insert(user).values({ id, name, email: `${id}@x.it`, role, banned }).run();
  }
  const c = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567" });
  const { deps } = testDeps();
  const j = createJob(
    db,
    intakeInput.parse(projectInput(c.id)),
    "u1",
    deps,
  ).job;
  return { db, job: j };
}

function userMessageOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof UserError) return e.message;
    if (e instanceof ZodError) return e.issues[0].message;
    throw e;
  }
  throw new Error("no error");
}

const notes = (db: ReturnType<typeof setup>["db"], jobId: string) =>
  db.select().from(note).where(eq(note.jobId, jobId)).all().map((n) => n.body);

describe("addTask", () => {
  it("creates a task assigned to the creator by default, without notifying anyone", () => {
    const { db, job: j } = setup();
    const { deps, notified } = testDeps();
    const t = addTask(db, { title: "  Ordinare testina  ", jobId: j.id, dueDate: "2026-12-02" }, "u1", deps);
    expect(t).toMatchObject({ title: "Ordinare testina", jobId: j.id, assigneeId: "u1", createdById: "u1", dueDate: "2026-12-02", doneAt: null });
    expect(t.createdAt.toISOString()).toBe(NOW.toISOString());
    expect(notified).toHaveLength(0);
  });

  it("notifies the assignee when it is someone else, with the job code and url", async () => {
    const { db, job: j } = setup();
    const { deps, notified } = testDeps();
    addTask(db, { title: "Richiamare cliente", jobId: j.id, assigneeId: "u2" }, "u1", deps);
    await Promise.resolve();
    expect(notified).toHaveLength(1);
    const t = db.select().from(task).get()!;
    expect(notified[0]).toMatchObject({
      userIds: ["u2"],
      title: `Nuova attività · ${j.code}`,
      url: `/progetti/${j.id}`,
      tag: `task-${t.id}`,
    });
    expect(notified[0].body).toContain("Richiamare cliente");
    expect(notified[0].body).toContain("Anna");
    expect(typeof notified[0].badge).toBe("number");
  });

  it("a free reminder for someone else is titled Promemoria and links to the home", async () => {
    const { db } = setup();
    const { deps, notified } = testDeps();
    addTask(db, { title: "Comprare toner", assigneeId: "u2", dueDate: "2026-12-02" }, "u1", deps);
    await Promise.resolve();
    expect(notified[0]).toMatchObject({ userIds: ["u2"], title: "Nuova attività · Promemoria", url: "/" });
    // due today → the badge of the recipient counts it
    expect(notified[0].badge).toBe(1);
  });

  it("validates in Italian", () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    expect(userMessageOf(() => addTask(db, { title: "   " }, "u1", deps))).toBe("Scrivi cosa c'è da fare");
    expect(userMessageOf(() => addTask(db, { title: "x".repeat(201) }, "u1", deps))).toBe("Titolo: al massimo 200 caratteri");
    expect(userMessageOf(() => addTask(db, { title: "ok", dueDate: "2026-02-30" }, "u1", deps))).toBe("Data non valida");
    expect(userMessageOf(() => addTask(db, { title: "ok", assigneeId: "u3" }, "u1", deps))).toBe("Persona non trovata o disattivata");
    expect(userMessageOf(() => addTask(db, { title: "ok", jobId: "nope" }, "u1", deps))).toBe("Progetto non trovato");
    expect(db.select().from(task).all()).toHaveLength(0);
    // 200 characters are fine
    expect(addTask(db, { title: "x".repeat(200), jobId: j.id }, "u1", deps).title).toHaveLength(200);
  });

  it("refuses new tasks on a closed job", () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    db.update(job).set({ status: "chiuso" }).where(eq(job.id, j.id)).run();
    expect(userMessageOf(() => addTask(db, { title: "Ordinare testina", jobId: j.id }, "u1", deps))).toBe(JOB_CLOSED);
  });
});

describe("completeTask / reopenTask", () => {
  it("completing a job task writes the timeline note with the person's name", () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    const t = addTask(db, { title: "Ordinare testina", jobId: j.id }, "u1", deps);
    const done = completeTask(db, t.id, "u1", NOW);
    expect(done.doneAt?.toISOString()).toBe(NOW.toISOString());
    expect(done.doneById).toBe("u1");
    expect(notes(db, j.id)).toEqual(["Attività completata: Ordinare testina (Anna)"]);
    // completing again changes nothing
    completeTask(db, t.id, "u1", new Date(NOW.getTime() + 60_000));
    expect(notes(db, j.id)).toHaveLength(1);
  });

  it("a free reminder writes no note", () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    const t = addTask(db, { title: "Comprare toner" }, "u1", deps);
    completeTask(db, t.id, "u1", NOW);
    expect(notes(db, j.id)).toEqual([]);
  });

  it("reopening always notes it; the completer's own undo within 10 minutes also removes the completion note", () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    const t = addTask(db, { title: "Ordinare testina", jobId: j.id, assigneeId: "u2" }, "u1", deps);
    completeTask(db, t.id, "u1", NOW);
    const open = reopenTask(db, t.id, "u1", new Date(NOW.getTime() + 5_000));
    expect(open.doneAt).toBeNull();
    expect(open.doneById).toBeNull();
    expect(notes(db, j.id)).toEqual(["Attività riaperta: Ordinare testina (Anna)"]);
  });

  it("someone else reopening within 10 minutes keeps the completion note", () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    const t = addTask(db, { title: "Ordinare testina", jobId: j.id, assigneeId: "u2" }, "u1", deps);
    completeTask(db, t.id, "u2", NOW);
    reopenTask(db, t.id, "u1", new Date(NOW.getTime() + 5 * 60_000));
    expect(notes(db, j.id).sort()).toEqual([
      "Attività completata: Ordinare testina (Bruno)",
      "Attività riaperta: Ordinare testina (Anna)",
    ]);
  });

  it("the completer reopening after 10 minutes keeps both notes", () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    const t = addTask(db, { title: "Ordinare testina", jobId: j.id }, "u1", deps);
    completeTask(db, t.id, "u1", NOW);
    reopenTask(db, t.id, "u1", new Date(NOW.getTime() + UNDO_WINDOW_MS + 1));
    expect(notes(db, j.id).sort()).toEqual([
      "Attività completata: Ordinare testina (Anna)",
      "Attività riaperta: Ordinare testina (Anna)",
    ]);
  });

  it("only the author, the assignee or an admin may complete", () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    const t = addTask(db, { title: "Ordinare testina", jobId: j.id, assigneeId: "u2" }, "u1", deps);
    expect(userMessageOf(() => completeTask(db, t.id, "u4", NOW))).toBe(TASK_FORBIDDEN);
    expect(completeTask(db, t.id, "u2", NOW).doneById).toBe("u2");
    expect(reopenTask(db, t.id, "ad", NOW).doneAt).toBeNull();
    expect(userMessageOf(() => completeTask(db, "nope", "u1", NOW))).toBe(TASK_NOT_FOUND);
  });

  it("tasks of a closed job are frozen", () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    const t = addTask(db, { title: "Ordinare testina", jobId: j.id }, "u1", deps);
    db.update(job).set({ status: "annullato" }).where(eq(job.id, j.id)).run();
    expect(userMessageOf(() => completeTask(db, t.id, "u1", NOW))).toBe(JOB_CLOSED);
  });
});

describe("updateTask", () => {
  it("changes title, due date and assignee; only the new assignee is notified", async () => {
    const { db, job: j } = setup();
    const { deps, notified } = testDeps();
    const t = addTask(db, { title: "Ordinare testina", jobId: j.id }, "u1", deps);
    const u = updateTask(db, t.id, { title: "Ordinare testina WD", dueDate: "2026-12-04", assigneeId: "u2" }, "u1", deps);
    expect(u).toMatchObject({ title: "Ordinare testina WD", dueDate: "2026-12-04", assigneeId: "u2" });
    await Promise.resolve();
    expect(notified.map((n) => n.userIds)).toEqual([["u2"]]);
    // clearing the due date
    expect(updateTask(db, t.id, { dueDate: null }, "u2", deps).dueDate).toBeNull();
    expect(userMessageOf(() => updateTask(db, t.id, { title: "x" }, "u4", deps))).toBe(TASK_FORBIDDEN);
  });
});

describe("deleteTask", () => {
  it("refuses other users; author, assignee and admin may delete (pins go too)", () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    const a = addTask(db, { title: "A", jobId: j.id, assigneeId: "u2" }, "u1", deps);
    const b = addTask(db, { title: "B", assigneeId: "u2" }, "u1", deps);
    const c = addTask(db, { title: "C", assigneeId: "u2" }, "u1", deps);
    pinItem(db, "u2", "task", a.id);
    expect(userMessageOf(() => deleteTask(db, a.id, "u4"))).toBe(TASK_FORBIDDEN);
    expect(deleteTask(db, a.id, "u1")).toEqual({ jobId: j.id });
    expect(db.select().from(todoPin).all()).toHaveLength(0);
    expect(deleteTask(db, b.id, "u2")).toEqual({ jobId: null });
    deleteTask(db, c.id, "ad");
    expect(db.select().from(task).all()).toHaveLength(0);
    expect(userMessageOf(() => deleteTask(db, c.id, "ad"))).toBe(TASK_NOT_FOUND);
  });
});

describe("listJobTasks", () => {
  it("open tasks first (by due date), completed ones last, with names", () => {
    const { db, job: j } = setup();
    const { deps } = testDeps();
    const later = addTask(db, { title: "Dopo", jobId: j.id, dueDate: "2026-12-10" }, "u1", deps);
    const done = addTask(db, { title: "Fatta", jobId: j.id }, "u1", deps);
    const noDue = addTask(db, { title: "Senza data", jobId: j.id, assigneeId: "u2" }, "u1", deps);
    const soon = addTask(db, { title: "Presto", jobId: j.id, dueDate: "2026-12-03" }, "u1", deps);
    addTask(db, { title: "Altro" }, "u1", deps);
    completeTask(db, done.id, "ad", NOW);
    const list = listJobTasks(db, j.id);
    expect(list.map((t) => t.id)).toEqual([soon.id, later.id, noDue.id, done.id]);
    expect(list.find((t) => t.id === noDue.id)).toMatchObject({ assigneeName: "Bruno", createdById: "u1" });
    expect(list.find((t) => t.id === done.id)).toMatchObject({ doneByName: "Admin" });
  });
});
