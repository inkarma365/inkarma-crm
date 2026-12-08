import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { job, jobAssignee, todoOrder, todoPin, user } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import { createEvent } from "@/server/events";
import { createJob, intakeInput } from "@/server/jobs";
import { projectInput } from "../helpers/project";
import { addTask, completeTask, deleteTask } from "@/server/tasks";
import { getTodo, pinItem, reorderTodo, resetTodoOrder, unpinItem } from "@/server/todo";
import { UserError } from "@/server/errors";
import { LIST_LIMIT } from "@/server/job-list";
import { statusWhatsAppUrl } from "@/server/status";

const NOW = new Date("2026-12-02T09:00:00Z");

type Opts = { ws?: "web" | "mkt"; urgency?: "standard" | "priorita" | "emergenza"; assignees?: string[]; customerName?: string; deadline?: string };

function setup() {
  const db = createTestDb();
  for (const [id, name, role] of [
    ["u1", "Anna", "user"],
    ["u2", "Bruno", "user"],
    ["ad", "Admin", "admin"],
  ] as const) {
    db.insert(user).values({ id, name, email: `${id}@x.it`, role }).run();
  }
  const { deps } = testDeps();
  let n = 0;
  const mk = (o: Opts = {}) => {
    n++;
    const c = createCustomer(db, { name: o.customerName ?? "Mario Rossi", phone: "333 1234567" });
    const ws = o.ws ?? "web";
    const j = createJob(
      db,
      intakeInput.parse(
        projectInput(c.id, {
          categoryIds: [ws === "web" ? "siti_web" : "marketing"],
          title: `Progetto ${n}`,
          serviceIds: [ws === "web" ? "sito_vetrina" : "seo"],
          urgency: o.urgency ?? "standard",
          deadline: o.deadline,
        }),
      ),
      "u1",
      deps,
    ).job;
    // no rules → every active user is assigned; narrow it down
    db.delete(jobAssignee).where(eq(jobAssignee.jobId, j.id)).run();
    for (const userId of o.assignees ?? ["u1"]) db.insert(jobAssignee).values({ jobId: j.id, userId }).run();
    return j;
  };
  const setStatus = (id: string, status: typeof job.$inferSelect.status, changedAt = NOW) =>
    db.update(job).set({ status, statusChangedAt: changedAt }).where(eq(job.id, id)).run();
  return { db, deps, mk, setStatus };
}

const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("getTodo", () => {
  it("lists only the open jobs assigned to me, plus my open tasks", () => {
    const { db, deps, mk, setStatus } = setup();
    const mine = mk();
    const theirs = mk({ assignees: ["u2"] });
    const closed = mk();
    setStatus(closed.id, "chiuso");
    const t1 = addTask(db, { title: "Ordinare testina", jobId: mine.id }, "u1", deps);
    const t2 = addTask(db, { title: "Promemoria mio" }, "u1", deps);
    addTask(db, { title: "Di Bruno", assigneeId: "u2" }, "u1", deps);
    const done = addTask(db, { title: "Fatta" }, "u1", deps);
    completeTask(db, done.id, "u1", NOW);
    // a task of someone else's job assigned to me is mine
    const onTheirs = addTask(db, { title: "Sul lavoro di Bruno", jobId: theirs.id }, "u1", deps);

    const r = getTodo(db, "u1", NOW);
    const all = [...r.pinned, ...r.todo, ...r.waiting];
    expect(ids(all).sort()).toEqual([mine.id, t1.id, t2.id, onTheirs.id].sort());
    expect(all.find((x) => x.id === theirs.id)).toBeUndefined();
    expect(all.find((x) => x.id === closed.id)).toBeUndefined();
  });

  it("describes job rows: short customer, title, next step, open tasks", () => {
    const { db, deps, mk } = setup();
    const j = mk({ customerName: "Maria\tDe Luca" });
    addTask(db, { title: "A", jobId: j.id }, "u1", deps);
    addTask(db, { title: "B", jobId: j.id, assigneeId: "u2" }, "u1", deps);
    const r = getTodo(db, "u1", NOW);
    const row = r.todo.find((x) => x.id === j.id)!;
    expect(row).toMatchObject({
      kind: "job",
      code: j.code,
      customer: "Maria D.",
      title: "Progetto 1",
      status: "brief",
      next: "analisi",
      openTasks: 2,
    });
  });

  it("drops tasks of closed jobs (they are frozen, not completed)", () => {
    const { db, deps, mk, setStatus } = setup();
    const j = mk();
    const t = addTask(db, { title: "Ordinare testina", jobId: j.id }, "u1", deps);
    setStatus(j.id, "annullato");
    const r = getTodo(db, "u1", NOW);
    expect([...r.todo, ...r.pinned].find((x) => x.id === t.id)).toBeUndefined();
  });

  it("puts proposta inviata and in revisione in waiting", () => {
    const { db, mk, setStatus } = setup();
    const q = mk();
    const p = mk();
    setStatus(q.id, "proposta_inviata", new Date("2026-11-28T10:00:00Z"));
    setStatus(p.id, "in_revisione");
    const r = getTodo(db, "u1", NOW);
    expect(ids(r.waiting)).toEqual([q.id, p.id]);
    expect(r.waiting[0].reasons).toEqual(["Proposta inviata da 4 gg"]);
  });

  it("adds the WhatsApp reminder link to waiting jobs when a base url is given", () => {
    const { db, mk, setStatus } = setup();
    const q = mk();
    setStatus(q.id, "proposta_inviata");
    const p = mk();
    setStatus(p.id, "in_revisione");
    const r = getTodo(db, "u1", NOW, { baseUrl: "https://crm.example" });
    const url = (id: string) => {
      const row = r.waiting.find((x) => x.id === id)!;
      return row.kind === "job" ? row.whatsappUrl : undefined;
    };
    expect(url(q.id)).toMatch(/^https:\/\/wa\.me\/39333/);
    // batched, but the same links the job page builds one by one
    expect(url(q.id)).toBe(statusWhatsAppUrl(db, q.id, "proposta_inviata", "https://crm.example"));
    expect(url(p.id)).toBe(statusWhatsAppUrl(db, p.id, "in_revisione", "https://crm.example"));
    expect(url(q.id)).not.toBe(url(p.id));
  });

  it("uses the job's linked events as its due date", () => {
    const { db, deps, mk } = setup();
    const j = mk();
    createEvent(
      db,
      { title: "Scadenza", kind: "scadenza", allDay: true, date: "2026-12-01", jobId: j.id, assigneeIds: ["u2"] },
      "u2",
      deps,
    );
    const r = getTodo(db, "u1", NOW);
    expect(r.todo.find((x) => x.id === j.id)!.reasons).toEqual(["Scaduta da 1 giorno"]);
  });

  it("a past consegna or appuntamento is history, not an overdue deadline", () => {
    const { db, deps, mk } = setup();
    const j = mk();
    const base = { allDay: true, jobId: j.id, assigneeIds: ["u1"] };
    for (const kind of ["consegna", "appuntamento"] as const) {
      createEvent(db, { ...base, title: kind, kind, date: "2026-12-01" }, "u1", deps);
    }
    const r = getTodo(db, "u1", NOW);
    const row = r.todo.find((x) => x.id === j.id)!;
    expect(row.reasons).toEqual([]);
    expect(row.alert).toBe(false);
    expect(r.badgeCount).toBe(0);
    // an upcoming one of any kind is still the due date
    createEvent(db, { ...base, title: "Consegna", kind: "consegna", date: "2026-12-02" }, "u1", deps);
    expect(getTodo(db, "u1", NOW).todo.find((x) => x.id === j.id)!.reasons).toEqual(["Scade oggi"]);
  });

  it("the project's own deadline is its due date, the earlier of it and a linked event", () => {
    const { db, deps, mk } = setup();
    const late = mk({ deadline: "2026-12-01" });
    const today = mk({ deadline: "2026-12-02" });
    const far = mk({ deadline: "2027-02-01" });
    const r = getTodo(db, "u1", NOW);
    const reasons = (id: string) => r.todo.find((x) => x.id === id)!.reasons;
    expect(reasons(late.id)).toEqual(["Scaduta da 1 giorno"]);
    expect(reasons(today.id)).toEqual(["Scade oggi"]);
    expect(reasons(far.id)).toEqual([]);
    expect(r.badgeCount).toBe(2);
    // an earlier linked event wins over a later deadline
    createEvent(
      db,
      { title: "Scadenza", kind: "scadenza", allDay: true, date: "2026-12-03", jobId: far.id, assigneeIds: ["u1"] },
      "u1",
      deps,
    );
    expect(getTodo(db, "u1", NOW).todo.find((x) => x.id === far.id)!.reasons).toEqual(["Scade domani"]);
  });

  it("is not capped by the job list limit (more than 200 open jobs)", () => {
    const { db, deps, mk } = setup();
    const ids: string[] = [];
    for (let i = 0; i < LIST_LIMIT + 5; i++) ids.push(mk().id);
    // the newest standard job sorts last in listJobs: give it a deadline today
    const last = ids.at(-1)!;
    createEvent(db, { title: "Scadenza", kind: "scadenza", allDay: true, date: "2026-12-02", jobId: last, assigneeIds: ["u1"] }, "u1", deps);
    pinItem(db, "u1", "job", ids[ids.length - 2]);
    const r = getTodo(db, "u1", NOW);
    expect(r.pinned.length + r.todo.length).toBe(LIST_LIMIT + 5);
    expect(r.counts.siti_web).toBe(LIST_LIMIT + 5);
    expect(r.todo[0].id).toBe(last);
    expect(r.badgeCount).toBe(1);
  });

  it("returns my events of today (Rome) and the counts of my open jobs per category", () => {
    const { db, deps, mk, setStatus } = setup();
    mk();
    mk();
    mk({ ws: "mkt" });
    const q = mk({ ws: "mkt" });
    setStatus(q.id, "in_revisione");
    setStatus(mk({ ws: "mkt" }).id, "chiuso");
    mk({ assignees: ["u2"] });
    const base = { kind: "appuntamento" as const, allDay: false, jobId: null };
    createEvent(db, { ...base, title: "Oggi mio", date: "2026-12-02", startTime: "15:00", endTime: "16:00", assigneeIds: ["u1"] }, "u1", deps);
    createEvent(db, { ...base, title: "Domani", date: "2026-12-03", startTime: "09:00", endTime: "10:00", assigneeIds: ["u1"] }, "u1", deps);
    createEvent(db, { ...base, title: "Oggi di Bruno", date: "2026-12-02", startTime: "11:00", endTime: "12:00", assigneeIds: ["u2"] }, "u1", deps);
    const r = getTodo(db, "u1", NOW);
    expect(r.todayEvents.map((e) => e.title)).toEqual(["Oggi mio"]);
    expect(r.counts).toEqual({ siti_web: 2, marketing: 2 });
    expect(r.openJobs).toBe(4);
  });

  it("counts the badge: overdue, due today or emergency items in pinned + todo", () => {
    const { db, deps, mk, setStatus } = setup();
    const emg = mk({ urgency: "emergenza" });
    mk({ urgency: "priorita" });
    addTask(db, { title: "Oggi", dueDate: "2026-12-02" }, "u1", deps);
    addTask(db, { title: "Ieri", dueDate: "2026-12-01" }, "u1", deps);
    addTask(db, { title: "Domani", dueDate: "2026-12-03" }, "u1", deps);
    // waiting items never count, even emergencies
    const w = mk({ urgency: "emergenza" });
    setStatus(w.id, "in_revisione");
    pinItem(db, "u1", "job", emg.id);
    const r = getTodo(db, "u1", NOW);
    expect(ids(r.pinned)).toEqual([emg.id]);
    expect(r.badgeCount).toBe(3);
  });
});

describe("pins", () => {
  it("pinning appends at the end; pins survive in order; unpin removes", () => {
    const { db, deps, mk } = setup();
    const a = mk();
    const b = mk({ urgency: "emergenza" });
    const t = addTask(db, { title: "Ordinare testina" }, "u1", deps);
    pinItem(db, "u1", "job", a.id);
    pinItem(db, "u1", "task", t.id);
    pinItem(db, "u1", "job", b.id);
    pinItem(db, "u1", "job", a.id); // already pinned: no-op
    expect(ids(getTodo(db, "u1", NOW).pinned)).toEqual([a.id, t.id, b.id]);
    unpinItem(db, "u1", "task", t.id);
    const r = getTodo(db, "u1", NOW);
    expect(ids(r.pinned)).toEqual([a.id, b.id]);
    expect(ids(r.todo)).toEqual([t.id]);
  });

  it("only items in my list can be pinned", () => {
    const { db, deps, mk, setStatus } = setup();
    const theirs = mk({ assignees: ["u2"] });
    const closed = mk();
    setStatus(closed.id, "annullato");
    const t = addTask(db, { title: "Di Bruno", assigneeId: "u2" }, "u1", deps);
    expect(() => pinItem(db, "u1", "job", theirs.id)).toThrow(UserError);
    expect(() => pinItem(db, "u1", "job", closed.id)).toThrow(UserError);
    expect(() => pinItem(db, "u1", "task", t.id)).toThrow(UserError);
    expect(db.select().from(todoPin).all()).toHaveLength(0);
  });

  it("reorders the visible pins, leaving orphan pins and other users' pins alone", () => {
    const { db, deps, mk, setStatus } = setup();
    const a = mk({ assignees: ["u1", "u2"] });
    const gone = mk();
    const b = mk();
    const c = addTask(db, { title: "C" }, "u1", deps);
    for (const [k, id] of [["job", a.id], ["job", gone.id], ["job", b.id], ["task", c.id]] as const) pinItem(db, "u1", k, id);
    pinItem(db, "u2", "job", a.id);
    setStatus(gone.id, "chiuso"); // orphan between a and b
    const posOf = (userId: string, refId: string) =>
      db.select().from(todoPin).where(and(eq(todoPin.userId, userId), eq(todoPin.refId, refId))).get()!.position;
    const goneAt = posOf("u1", gone.id);
    const brunoAt = posOf("u2", a.id);

    reorderTodo(db, "u1", "pinned", [{ kind: "task", refId: c.id }, { kind: "job", refId: a.id }, { kind: "job", refId: b.id }], NOW);
    expect(ids(getTodo(db, "u1", NOW).pinned)).toEqual([c.id, a.id, b.id]);
    // a pin the page did not send (arrived meanwhile) stays after the reordered ones
    reorderTodo(db, "u1", "pinned", [{ kind: "job", refId: b.id }, { kind: "task", refId: c.id }], NOW);
    expect(ids(getTodo(db, "u1", NOW).pinned)).toEqual([b.id, c.id, a.id]);
    expect(posOf("u1", gone.id)).toBe(goneAt);
    expect(posOf("u2", a.id)).toBe(brunoAt);
  });
});

describe("reorderTodo (Da fare)", () => {
  const ref = (kind: "job" | "task", refId: string) => ({ kind, refId });

  it("saves the user's order over the priority one, until reset", () => {
    const { db, deps, mk } = setup();
    const emg = mk({ urgency: "emergenza", assignees: ["u1", "u2"] });
    const std = mk({ assignees: ["u1", "u2"] });
    const t = addTask(db, { title: "Chiamare" }, "u1", deps);
    const auto = ids(getTodo(db, "u1", NOW).todo);
    expect(auto[0]).toBe(emg.id);
    expect(getTodo(db, "u1", NOW).manualOrder).toBe(false);

    reorderTodo(db, "u1", "todo", [ref("task", t.id), ref("job", std.id), ref("job", emg.id)], NOW);
    expect(ids(getTodo(db, "u1", NOW).todo)).toEqual([t.id, std.id, emg.id]);
    expect(getTodo(db, "u1", NOW).manualOrder).toBe(true);
    // each user has their own order
    expect(ids(getTodo(db, "u2", NOW).todo)).toEqual([emg.id, std.id]);
    expect(getTodo(db, "u2", NOW).manualOrder).toBe(false);

    resetTodoOrder(db, "u1");
    expect(ids(getTodo(db, "u1", NOW).todo)).toEqual(auto);
    expect(getTodo(db, "u1", NOW).manualOrder).toBe(false);
  });

  it("drops entries that are not in the caller's list and counts a repeated one once", () => {
    const { db, deps, mk, setStatus } = setup();
    const a = mk();
    const b = mk();
    const theirs = mk({ assignees: ["u2"] });
    const closed = mk();
    setStatus(closed.id, "annullato");
    const pinned = addTask(db, { title: "In cima" }, "u1", deps);
    pinItem(db, "u1", "task", pinned.id);

    reorderTodo(
      db,
      "u1",
      "todo",
      [ref("job", theirs.id), ref("job", b.id), ref("job", closed.id), ref("task", pinned.id), ref("job", b.id), ref("job", a.id)],
      NOW,
    );
    expect(db.select().from(todoOrder).all().sort((x, y) => x.position - y.position).map((x) => x.refId)).toEqual([b.id, a.id]);
    // nothing valid: the saved order stays
    reorderTodo(db, "u1", "todo", [ref("job", theirs.id)], NOW);
    expect(ids(getTodo(db, "u1", NOW).todo)).toEqual([b.id, a.id]);
  });

  it("places a job arrived after the drag by priority, and forgets a deleted task", () => {
    const { db, deps, mk } = setup();
    const a = mk();
    const t = addTask(db, { title: "Da cancellare" }, "u1", deps);
    reorderTodo(db, "u1", "todo", [ref("task", t.id), ref("job", a.id)], NOW);
    const emg = mk({ urgency: "emergenza" });
    expect(ids(getTodo(db, "u1", NOW).todo)[0]).toBe(emg.id);
    deleteTask(db, t.id, "u1");
    expect(db.select().from(todoOrder).all().map((x) => x.refId)).toEqual([a.id]);
  });
});

describe("pins", () => {
  it("ignores orphan pins: closed or unassigned job, completed or deleted task", () => {
    const { db, deps, mk, setStatus } = setup();
    const closed = mk();
    const unassigned = mk({ assignees: ["u1", "u2"] });
    const done = addTask(db, { title: "Fatta" }, "u1", deps);
    const deleted = addTask(db, { title: "Cancellata" }, "u1", deps);
    const kept = mk();
    pinItem(db, "u1", "job", closed.id);
    pinItem(db, "u1", "job", unassigned.id);
    pinItem(db, "u1", "task", done.id);
    pinItem(db, "u1", "task", deleted.id);
    pinItem(db, "u1", "job", kept.id);
    setStatus(closed.id, "chiuso");
    db.delete(jobAssignee).where(and(eq(jobAssignee.jobId, unassigned.id), eq(jobAssignee.userId, "u1"))).run();
    completeTask(db, done.id, "u1", NOW);
    deleteTask(db, deleted.id, "u1");
    const r = getTodo(db, "u1", NOW);
    expect(ids(r.pinned)).toEqual([kept.id]);
    expect(r.todo).toEqual([]);
  });
});
