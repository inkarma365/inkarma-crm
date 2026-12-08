import { describe, expect, it } from "vitest";
import { badgeCount, rankTodo, type Pin, type TodoJob, type TodoTask } from "@/domain/priority";

const NOW = new Date("2026-12-02T09:00:00Z"); // Wed 2 Dec 2026, 10:00 in Rome

let seq = 0;
function job(o: Partial<TodoJob> = {}): TodoJob {
  seq++;
  return {
    kind: "job",
    id: `j${seq}`,
    code: `WEB-2026-${String(seq).padStart(4, "0")}`,
    categories: [{ id: "siti_web", label: "Siti web", color: "blu" }],
    status: "in_sviluppo",
    urgency: "standard",
    statusChangedAt: NOW,
    dueDay: null,
    customer: "Mario R.",
    title: "Sito vetrina",
    next: "proposta_inviata",
    openTasks: 0,
    ...o,
  };
}

function task(o: Partial<TodoTask> = {}): TodoTask {
  seq++;
  return {
    kind: "task",
    id: `t${seq}`,
    title: `Attività ${seq}`,
    dueDate: null,
    createdAt: NOW,
    createdById: "u1",
    assigneeId: "u1",
    assignedBy: null,
    job: null,
    ...o,
  };
}

const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describe("rankTodo", () => {
  it("puts an emergency before a standard job", () => {
    const std = job({ statusChangedAt: daysAgo(10) });
    const emg = job({ urgency: "emergenza" });
    const r = rankTodo([std, emg], [], NOW);
    expect(ids(r.todo)).toEqual([emg.id, std.id]);
    expect(r.todo[0].score).toBe(100);
    expect(r.todo[0].reasons).toEqual(["Urgente"]);
  });

  it("scores priorità +50", () => {
    const r = rankTodo([job({ urgency: "priorita" })], [], NOW);
    expect(r.todo[0].score).toBe(50);
    expect(r.todo[0].reasons).toEqual(["Alta"]);
  });

  it("puts an overdue item before one due today, and today before tomorrow", () => {
    const tomorrow = task({ dueDate: "2026-12-03" });
    const today = task({ dueDate: "2026-12-02" });
    const overdue = task({ dueDate: "2026-11-30" });
    const none = task();
    const r = rankTodo([none, tomorrow, today, overdue], [], NOW);
    expect(ids(r.todo)).toEqual([overdue.id, today.id, tomorrow.id, none.id]);
    expect(r.todo.map((x) => x.score)).toEqual([80, 60, 30, 0]);
    expect(r.todo.map((x) => x.reasons)).toEqual([["Scaduta da 2 gg"], ["Scade oggi"], ["Scade domani"], []]);
  });

  it("uses the job due day (its linked event) the same way", () => {
    const j = job({ dueDay: "2026-12-01" });
    const r = rankTodo([j], [], NOW);
    expect(r.todo[0].score).toBe(80);
    expect(r.todo[0].reasons).toEqual(["Scaduta da 1 giorno"]);
  });

  it("adds +2 per Rome calendar day since the last status change, at most +30", () => {
    // 2026-11-27T23:30Z is 28 Nov in Rome: 4 calendar days before 2 Dec, not 4.4 × 24h
    const four = job({ statusChangedAt: new Date("2026-11-27T23:30:00Z") });
    const old = job({ statusChangedAt: daysAgo(40) });
    const r = rankTodo([four, old], [], NOW);
    expect(r.todo.find((x) => x.id === four.id)!.score).toBe(8);
    expect(r.todo.find((x) => x.id === four.id)!.reasons).toEqual(["Ferma da 4 gg"]);
    expect(r.todo.find((x) => x.id === old.id)!.score).toBe(30);
    expect(r.todo.find((x) => x.id === old.id)!.reasons).toEqual(["Ferma da 40 gg"]);
  });

  it("ages tasks from their creation", () => {
    const t = task({ createdAt: daysAgo(3) });
    const r = rankTodo([t], [], NOW);
    expect(r.todo[0].score).toBe(6);
    expect(r.todo[0].reasons).toEqual(["Aperta da 3 gg"]);
  });

  it("breaks ties with the item waiting longest", () => {
    // same score: both emergencies, no due date, age capped at +30
    const newer = job({ urgency: "emergenza", statusChangedAt: daysAgo(20) });
    const older = job({ urgency: "emergenza", statusChangedAt: daysAgo(25) });
    const r = rankTodo([newer, older], [], NOW);
    expect(r.todo[0].score).toBe(r.todo[1].score);
    expect(ids(r.todo)).toEqual([older.id, newer.id]);
  });

  it("keeps pinned items on top in the order of position, ignoring pins without an item", () => {
    const a = job({ urgency: "emergenza" });
    const b = job();
    const c = task();
    const pins: Pin[] = [
      { id: "p1", kind: "task", refId: c.id, position: 2 },
      { id: "p2", kind: "job", refId: b.id, position: 1 },
      { id: "p3", kind: "job", refId: "gone", position: 0 },
      // same id, other kind: not a match
      { id: "p4", kind: "task", refId: a.id, position: 3 },
    ];
    const r = rankTodo([a, b, c], pins, NOW);
    expect(ids(r.pinned)).toEqual([b.id, c.id]);
    expect(r.pinned.map((x) => x.pinId)).toEqual(["p2", "p1"]);
    expect(ids(r.todo)).toEqual([a.id]);
    expect(r.todo[0].pinId).toBeNull();
  });

  it("sends proposta_inviata and in_revisione jobs to waiting, longest wait first", () => {
    const quote = job({ status: "proposta_inviata", statusChangedAt: daysAgo(2) });
    const ready = job({ status: "in_revisione", statusChangedAt: daysAgo(6), urgency: "emergenza" });
    const work = job({ status: "in_sviluppo" });
    const r = rankTodo([quote, work, ready], [], NOW);
    expect(ids(r.todo)).toEqual([work.id]);
    expect(ids(r.waiting)).toEqual([ready.id, quote.id]);
    expect(r.waiting.map((x) => x.reasons)).toEqual([["In revisione da 6 gg"], ["Proposta inviata da 2 gg"]]);
  });

  it("a pinned waiting job stays pinned", () => {
    const quote = job({ status: "proposta_inviata" });
    const r = rankTodo([quote], [{ id: "p", kind: "job", refId: quote.id, position: 0 }], NOW);
    expect(ids(r.pinned)).toEqual([quote.id]);
    expect(r.waiting).toEqual([]);
  });

  it("counts calendar days in Europe/Rome: 2026-12-02T23:30Z is 3 December", () => {
    const late = new Date("2026-12-02T23:30:00Z");
    const t = task({ dueDate: "2026-12-03", createdAt: late });
    const r = rankTodo([t], [], late);
    expect(r.todo[0].reasons).toEqual(["Scade oggi"]);
    expect(r.todo[0].score).toBe(60);
    const before = rankTodo([t], [], new Date("2026-12-02T22:30:00Z")); // 23:30 on 2 Dec in Rome
    expect(before.todo[0].reasons).toEqual(["Scade domani"]);
  });

  it("a task linked to an emergency job inherits +100", () => {
    const t = task({ job: { id: "jx", code: "WEB-2026-0099", categories: [], urgency: "emergenza" }, dueDate: "2026-12-02" });
    const std = job({ dueDay: "2026-12-01", statusChangedAt: daysAgo(3) });
    const r = rankTodo([std, t], [], NOW);
    expect(ids(r.todo)).toEqual([t.id, std.id]);
    expect(r.todo[0].score).toBe(160);
    expect(r.todo[0].reasons).toEqual(["Urgente", "Scade oggi"]);
    expect(r.todo[0].urgency).toBe("emergenza");
  });

  it("writes the reasons in Italian, urgency first, then due date, then age", () => {
    const j = job({ urgency: "emergenza", dueDay: "2026-11-30", statusChangedAt: daysAgo(5) });
    const r = rankTodo([j], [], NOW);
    expect(r.todo[0].reasons).toEqual(["Urgente", "Scaduta da 2 gg", "Ferma da 5 gg"]);
    expect(r.todo[0].score).toBe(100 + 80 + 10);
  });

  it("a task alerts only for its own due date, never for its job's emergency (one count per row)", () => {
    const emgJob = { id: "jx", code: "WEB-2026-0099", categories: [] as never[], urgency: "emergenza" as const };
    const r = rankTodo(
      [
        job({ id: "jx", urgency: "emergenza" }),
        task({ id: "plain", job: emgJob }),
        task({ id: "later", job: emgJob, dueDate: "2026-12-05" }),
        task({ id: "today", job: emgJob, dueDate: "2026-12-02" }),
      ],
      [],
      NOW,
    );
    // the order still uses the inherited urgency (+100); only the badge ignores it
    expect(r.todo.find((x) => x.id === "today")).toMatchObject({ score: 160, alert: true });
    expect(r.todo.find((x) => x.id === "jx")).toMatchObject({ score: 100, alert: true });
    expect(r.todo.find((x) => x.id === "plain")).toMatchObject({ score: 100, alert: false, reasons: ["Urgente"] });
    expect(r.todo.find((x) => x.id === "later")).toMatchObject({ score: 100, alert: false });
    expect(badgeCount(r)).toBe(2);
  });

  it("shows the date of tasks due 2+ days away: weekday in the current year, the year otherwise", () => {
    const r = rankTodo(
      [task({ id: "a", dueDate: "2026-12-11" }), task({ id: "b", dueDate: "2027-01-12" }), task({ id: "c", dueDate: "2026-12-03" })],
      [],
      NOW,
    );
    const by = (id: string) => r.todo.find((x) => x.id === id)!;
    expect(by("a")).toMatchObject({ dueLabel: "ven 11 dic", reasons: [] });
    expect(by("b")).toMatchObject({ dueLabel: "12 gen 2027", reasons: [] });
    // a due reason already says it
    expect(by("c")).toMatchObject({ dueLabel: null, reasons: ["Scade domani"] });
  });

  it("waiting rows keep their due reason after the waiting one, with no score effect on the badge", () => {
    const ready = job({ status: "in_revisione", dueDay: "2026-12-02", urgency: "emergenza" });
    const r = rankTodo([ready], [], NOW);
    expect(r.waiting[0].reasons).toEqual(["In revisione da oggi", "Scade oggi"]);
    expect(r.waiting[0].alert).toBe(false);
    expect(badgeCount(r)).toBe(0);
  });

  it("flags overdue, due today and emergency items as alerts (app badge)", () => {
    const r = rankTodo(
      [
        job({ urgency: "emergenza" }),
        task({ dueDate: "2026-12-02" }),
        task({ dueDate: "2026-11-01" }),
        task({ dueDate: "2026-12-03" }),
        job({ urgency: "priorita", statusChangedAt: daysAgo(30) }),
      ],
      [],
      NOW,
    );
    expect(r.todo.filter((x) => x.alert)).toHaveLength(3);
  });
});

describe("rankTodo with the user's own order", () => {
  const order = (...items: { kind: "job" | "task"; id: string }[]) => items.map((x, position) => ({ kind: x.kind, refId: x.id, position }));

  it("follows the saved order, whatever the priority says", () => {
    const emg = job({ urgency: "emergenza" });
    const std = job();
    const t = task();
    expect(ids(rankTodo([emg, std, t], [], NOW, order(t, std, emg)).todo)).toEqual([t.id, std.id, emg.id]);
  });

  it("slots a new item just above the first one it outranks", () => {
    const low = task();
    const high = job({ urgency: "emergenza" });
    const mid = job({ urgency: "priorita" });
    // the user put `low` first: a more urgent new item goes above it, a less urgent one goes last
    expect(ids(rankTodo([low, high, mid], [], NOW, order(high, low)).todo)).toEqual([high.id, mid.id, low.id]);
    const newer = task({ createdAt: NOW });
    const old = task({ createdAt: daysAgo(1) });
    expect(ids(rankTodo([mid, old, newer], [], NOW, order(old, mid)).todo)).toEqual([old.id, mid.id, newer.id]);
  });

  it("ignores saved places of items no longer in the list, and leaves pins and waiting jobs alone", () => {
    const a = job({ urgency: "emergenza" });
    const b = job();
    const w = job({ status: "in_revisione" });
    const gone = task();
    const r = rankTodo([a, b, w], [], NOW, order(gone, w));
    expect(ids(r.todo)).toEqual([a.id, b.id]);
    expect(ids(r.waiting)).toEqual([w.id]);
    const pinned = rankTodo([a, b], [{ id: "p", kind: "job", refId: a.id, position: 0 }], NOW, order(b, a));
    expect(ids(pinned.pinned)).toEqual([a.id]);
    expect(ids(pinned.todo)).toEqual([b.id]);
  });
});
