import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { event, eventAssignee, note, user } from "@/db/schema";
import { romeToUtc } from "@/domain/rome-time";
import { createCustomer } from "@/server/customers";
import { JOB_CLOSED } from "@/server/job-edit";
import { createJob, intakeInput } from "@/server/jobs";
import { projectInput } from "../helpers/project";
import { changeStatus } from "@/server/status";
import {
  calendarFeedResponse,
  createEvent,
  deleteEvent,
  ensureIcalToken,
  icsFeedUrl,
  jobDueByJob,
  listEvents,
  listJobEvents,
  nextEventByJob,
  regenerateIcalToken,
  updateEvent,
  type EventInput,
} from "@/server/events";

function setup() {
  const db = createTestDb();
  for (const [id, name] of [["u1", "Anna"], ["u2", "Bruno"], ["u3", "Carla"]] as const) {
    db.insert(user).values({ id, name, email: `${id}@x.it`, role: "user", banned: id === "u3" }).run();
  }
  const customer = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567", email: "mario@example.com" });
  const { deps } = testDeps();
  const mk = (workspace: "web" | "mkt", title: string, categoryIds = [workspace === "web" ? "siti_web" : "marketing"]) =>
    createJob(
      db,
      intakeInput.parse(projectInput(customer.id, { categoryIds, title, serviceIds: categoryIds.length > 1 ? [] : [workspace === "web" ? "sito_vetrina" : "seo"] })),
      "u1",
      deps,
    ).job;
  return { db, web: mk("web", "Sito vetrina"), mkt: mk("mkt", "Campagna SEO"), both: mk("web", "Sito e campagna", ["siti_web", "marketing"]) };
}

function input(o: Partial<EventInput> = {}): EventInput {
  return {
    title: "Appuntamento",
    kind: "appuntamento",
    allDay: false,
    date: "2026-12-02",
    startTime: "10:00",
    endTime: "11:00",
    jobId: null,
    assigneeIds: ["u1"],
    ...o,
  };
}

function zodMessage(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof ZodError) return e.issues[0].message;
    throw e;
  }
  throw new Error("no error");
}

describe("createEvent", () => {
  it("stores UTC instants from Europe/Rome wall time", () => {
    const { db } = setup();
    const { deps } = testDeps();
    const e = createEvent(db, input(), "u1", deps);
    expect(e.startsAt.toISOString()).toBe("2026-12-02T09:00:00.000Z");
    expect(e.endsAt!.toISOString()).toBe("2026-12-02T10:00:00.000Z");
    const row = db.select().from(event).where(eq(event.id, e.id)).get()!;
    expect(row.startsAt.toISOString()).toBe("2026-12-02T09:00:00.000Z");
  });

  it("all-day events span Rome midnight to the next Rome midnight", () => {
    const { db } = setup();
    const { deps } = testDeps();
    const e = createEvent(db, input({ allDay: true, date: "2026-10-25", startTime: undefined, endTime: undefined }), "u1", deps);
    expect(e.allDay).toBe(true);
    expect(e.startsAt.toISOString()).toBe("2026-10-24T22:00:00.000Z");
    expect(e.endsAt!.toISOString()).toBe("2026-10-25T23:00:00.000Z");
  });

  it("validates with Italian messages", () => {
    const { db } = setup();
    const { deps } = testDeps();
    expect(zodMessage(() => createEvent(db, input({ title: "  " }), "u1", deps))).toBe("Scrivi un titolo");
    expect(zodMessage(() => createEvent(db, input({ endTime: "09:30" }), "u1", deps))).toBe(
      "L'ora di fine deve essere dopo l'inizio",
    );
    expect(zodMessage(() => createEvent(db, input({ endTime: "10:00" }), "u1", deps))).toBe(
      "L'ora di fine deve essere dopo l'inizio",
    );
    expect(zodMessage(() => createEvent(db, input({ assigneeIds: [] }), "u1", deps))).toBe("Scegli almeno una persona");
    expect(zodMessage(() => createEvent(db, input({ date: "2026-02-30" }), "u1", deps))).toBe("Data non valida");
    expect(zodMessage(() => createEvent(db, input({ startTime: "25:00" }), "u1", deps))).toBe("Ora non valida");
    expect(() => createEvent(db, input({ assigneeIds: ["u3"] }), "u1", deps)).toThrow("Persona non trovata o disattivata");
    expect(() => createEvent(db, input({ jobId: "nope" }), "u1", deps)).toThrow("Progetto non trovato");
    expect(db.select().from(event).all()).toHaveLength(0);
  });

  it("notifies the assignees except the creator", async () => {
    const { db } = setup();
    const { deps, notified } = testDeps();
    createEvent(db, input({ assigneeIds: ["u1"] }), "u1", deps);
    expect(notified).toHaveLength(0);
    createEvent(db, input({ title: "Riunione", assigneeIds: ["u1", "u2"] }), "u1", deps);
    await Promise.resolve();
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ userIds: ["u2"], title: "Nuovo appuntamento · Riunione", url: "/calendario?d=2026-12-02" });
    expect(notified[0].body).toContain("10:00");
  });

  it("a job event shows the job's categories and links to the job", () => {
    const { db, web } = setup();
    const { deps, notified } = testDeps();
    const e = createEvent(db, input({ kind: "consegna", title: "Consegna", jobId: web.id, assigneeIds: ["u2"] }), "u1", deps);
    expect(e.categories).toEqual([{ id: "siti_web", label: "Siti web", color: "blu" }]);
    expect(e.job).toMatchObject({ id: web.id, code: web.code, customer: "Mario Rossi" });
    expect(notified[0]).toMatchObject({ userIds: ["u2"], url: `/progetti/${web.id}` });
    expect(notified[0].body).toContain(web.code);
    expect(listJobEvents(db, web.id).map((x) => x.id)).toEqual([e.id]);
  });
});

describe("updateEvent / deleteEvent", () => {
  it("notifies new assignees and, on a time change, the others; never the editor", () => {
    const { db } = setup();
    const { deps, notified } = testDeps();
    const e = createEvent(db, input({ title: "Riunione", assigneeIds: ["u1"] }), "u1", deps);
    // title only: nobody
    updateEvent(db, e.id, input({ title: "Riunione team", assigneeIds: ["u1"] }), "u1", deps);
    expect(notified).toHaveLength(0);
    // add u2: only u2 gets "Nuovo appuntamento"
    updateEvent(db, e.id, input({ title: "Riunione team", assigneeIds: ["u1", "u2"] }), "u1", deps);
    expect(notified).toEqual([expect.objectContaining({ userIds: ["u2"], title: "Nuovo appuntamento · Riunione team" })]);
    // time change by u2: u1 is told it moved, u2 (the editor) is not
    updateEvent(db, e.id, input({ title: "Riunione team", startTime: "15:00", endTime: "16:00", assigneeIds: ["u1", "u2"] }), "u2", deps);
    expect(notified[1]).toMatchObject({ userIds: ["u1"], title: "Appuntamento spostato · Riunione team" });
    expect(notified[1].body).toContain("15:00");
    expect(notified).toHaveLength(2);
    const row = listEvents(db, { from: romeToUtc("2026-12-02", "00:00"), to: romeToUtc("2026-12-03", "00:00") })[0];
    expect(row.startsAt.toISOString()).toBe("2026-12-02T14:00:00.000Z");
    expect(row.assignees.map((a) => a.id)).toEqual(["u1", "u2"]);
  });

  it("keeps the job link; unknown ids throw", () => {
    const { db, web } = setup();
    const { deps } = testDeps();
    const e = createEvent(db, input({ jobId: web.id }), "u1", deps);
    const u = updateEvent(db, e.id, input({ jobId: null }), "u1", deps);
    expect(u.job?.id).toBe(web.id);
    expect(u.categories.map((c) => c.id)).toEqual(["siti_web"]);
    expect(() => updateEvent(db, "nope", input(), "u1", deps)).toThrow("Appuntamento non trovato");
    expect(() => deleteEvent(db, "nope", "u1", deps)).toThrow("Appuntamento non trovato");
  });

  it("deleteEvent removes the event and its assignees, and tells them (not the deleter)", () => {
    const { db, web } = setup();
    const { deps, notified } = testDeps();
    const e = createEvent(db, input({ title: "Consegna", jobId: web.id, assigneeIds: ["u1", "u2"] }), "u1", deps);
    notified.length = 0;
    expect(deleteEvent(db, e.id, "u2", deps)).toEqual({ jobId: web.id, date: "2026-12-02" });
    expect(db.select().from(event).all()).toHaveLength(0);
    expect(db.select().from(eventAssignee).all()).toHaveLength(0);
    expect(notified).toEqual([
      expect.objectContaining({ userIds: ["u1"], title: "Appuntamento annullato · Consegna", url: `/progetti/${web.id}` }),
    ]);
    expect(notified[0].body).toContain("10:00");
  });

  it("deleting your own event notifies nobody", () => {
    const { db } = setup();
    const { deps, notified } = testDeps();
    const e = createEvent(db, input({ assigneeIds: ["u1"] }), "u1", deps);
    deleteEvent(db, e.id, "u1", deps);
    expect(notified).toHaveLength(0);
  });
});

describe("closed jobs", () => {
  const close = (db: ReturnType<typeof setup>["db"], jobId: string, to: "annullato" | "chiuso" = "annullato") =>
    changeStatus(db, { jobId, to, byUserId: "u2", sendEmail: false }, testDeps().deps);

  it("entering a terminal state removes the future events (start >= now) and notes it", async () => {
    const { db, web, mkt } = setup();
    const { deps } = testDeps(); // now = 2026-12-02 10:00 Rome
    const mk = (title: string, o: Partial<EventInput>) => createEvent(db, input({ title, jobId: web.id, ...o }), "u1", deps);
    mk("ieri", { date: "2026-12-01" });
    mk("stamattina", { startTime: "08:00", endTime: "09:00" });
    mk("adesso", {}); // 10:00 = now: counts as future
    mk("venerdì", { kind: "consegna", date: "2026-12-04" });
    mk("other job", { jobId: mkt.id, date: "2026-12-04" });
    await close(db, web.id);
    expect(listJobEvents(db, web.id).map((e) => e.title)).toEqual(["ieri", "stamattina"]);
    expect(listJobEvents(db, mkt.id)).toHaveLength(1);
    expect(db.select().from(eventAssignee).all()).toHaveLength(3); // no orphan assignees
    const notes = db.select().from(note).where(eq(note.jobId, web.id)).all();
    expect(notes.map((n) => n.body)).toEqual(["2 appuntamenti futuri rimossi"]);
    expect(notes[0].authorId).toBe("u2");
  });

  it("one future event: singular note; none: no note", async () => {
    const { db, web, mkt } = setup();
    const { deps } = testDeps();
    createEvent(db, input({ jobId: web.id, date: "2026-12-04" }), "u1", deps);
    createEvent(db, input({ jobId: mkt.id, date: "2026-12-01" }), "u1", deps);
    await close(db, web.id, "chiuso");
    await close(db, mkt.id);
    expect(db.select().from(note).where(eq(note.jobId, web.id)).all().map((n) => n.body)).toEqual(["1 appuntamento futuro rimosso"]);
    expect(db.select().from(note).where(eq(note.jobId, mkt.id)).all()).toHaveLength(0);
  });

  it("non-terminal changes keep the events", async () => {
    const { db, web } = setup();
    const { deps } = testDeps();
    createEvent(db, input({ jobId: web.id, date: "2026-12-04" }), "u1", deps);
    await changeStatus(db, { jobId: web.id, to: "in_sviluppo", byUserId: "u1", sendEmail: false }, deps);
    expect(listJobEvents(db, web.id)).toHaveLength(1);
  });

  it("refuses new events and moves on a closed job; title edits and deletes stay allowed", async () => {
    const { db, web } = setup();
    const { deps } = testDeps();
    const past = createEvent(db, input({ title: "Diagnosi", jobId: web.id, date: "2026-12-01" }), "u1", deps);
    await close(db, web.id);
    expect(() => createEvent(db, input({ jobId: web.id, date: "2026-12-05" }), "u1", deps)).toThrow(JOB_CLOSED);
    expect(() => updateEvent(db, past.id, input({ date: "2026-12-05" }), "u1", deps)).toThrow(JOB_CLOSED);
    expect(() => updateEvent(db, past.id, input({ date: "2026-12-01", allDay: true }), "u1", deps)).toThrow(JOB_CLOSED);
    const u = updateEvent(db, past.id, input({ title: "Diagnosi fatta", date: "2026-12-01", assigneeIds: ["u1", "u2"] }), "u1", deps);
    expect(u.title).toBe("Diagnosi fatta");
    deleteEvent(db, past.id, "u1", deps);
    expect(listJobEvents(db, web.id)).toHaveLength(0);
  });
});

describe("listEvents", () => {
  function seed() {
    const s = setup();
    const { deps } = testDeps();
    const mk = (title: string, o: Partial<EventInput>) => createEvent(s.db, input({ title, ...o }), "u1", deps);
    mk("web", { jobId: s.web.id, assigneeIds: ["u1"] });
    mk("mkt", { jobId: s.mkt.id, assigneeIds: ["u2"] });
    mk("both", { jobId: null, assigneeIds: ["u1", "u2"] });
    mk("before", { date: "2026-11-30" });
    mk("after", { date: "2026-12-09" });
    mk("evening before", { date: "2026-12-01", startTime: "23:00", endTime: "23:59" });
    mk("spans", { allDay: true, date: "2026-12-01", startTime: undefined, endTime: undefined });
    return s;
  }
  const range = { from: romeToUtc("2026-12-02", "00:00"), to: romeToUtc("2026-12-09", "00:00") };
  const titles = (r: { title: string }[]) => r.map((e) => e.title).sort();

  it("a range excludes events outside it", () => {
    const { db } = seed();
    expect(titles(listEvents(db, range))).toEqual(["both", "mkt", "web"]);
    const wide = { from: romeToUtc("2026-12-01", "00:00"), to: romeToUtc("2026-12-10", "00:00") };
    expect(titles(listEvents(db, wide))).toEqual(["after", "both", "evening before", "mkt", "spans", "web"]);
  });

  it("filters by category (events without a project are always shown; several categories are OR)", () => {
    const { db } = seed();
    expect(titles(listEvents(db, { ...range, categoryIds: ["siti_web"] }))).toEqual(["both", "web"]);
    expect(titles(listEvents(db, { ...range, categoryIds: ["marketing"] }))).toEqual(["both", "mkt"]);
    expect(titles(listEvents(db, { ...range, categoryIds: ["marketing", "siti_web"] }))).toEqual(["both", "mkt", "web"]);
    expect(titles(listEvents(db, { ...range, categoryIds: ["ai"] }))).toEqual(["both"]);
    expect(titles(listEvents(db, { ...range, categoryIds: [] }))).toEqual(["both", "mkt", "web"]);
  });

  it("an event of a multi-category project shows under each of its categories", () => {
    const s = seed();
    const { deps } = testDeps();
    createEvent(s.db, input({ title: "multi", jobId: s.both.id }), "u1", deps);
    expect(titles(listEvents(s.db, { ...range, categoryIds: ["siti_web"] }))).toContain("multi");
    expect(titles(listEvents(s.db, { ...range, categoryIds: ["marketing"] }))).toContain("multi");
    expect(titles(listEvents(s.db, { ...range, categoryIds: ["ai"] }))).not.toContain("multi");
    expect(listEvents(s.db, range).find((e) => e.title === "multi")!.categories.map((c) => c.id)).toEqual(["siti_web", "marketing"]);
  });

  it("filters by assigned user", () => {
    const { db } = seed();
    expect(titles(listEvents(db, { ...range, userId: "u2" }))).toEqual(["both", "mkt"]);
    expect(titles(listEvents(db, { ...range, userId: "u1", categoryIds: ["marketing"] }))).toEqual(["both"]);
  });

  it("returns events ordered by start, with assignees and job", () => {
    const { db, web } = setup();
    const { deps } = testDeps();
    createEvent(db, input({ title: "b", startTime: "15:00", endTime: "16:00", assigneeIds: ["u2", "u1"] }), "u1", deps);
    createEvent(db, input({ title: "a", jobId: web.id }), "u1", deps);
    const r = listEvents(db, range);
    expect(r.map((e) => e.title)).toEqual(["a", "b"]);
    expect(r[1].assignees).toEqual([{ id: "u1", name: "Anna" }, { id: "u2", name: "Bruno" }]);
    expect(r[0].job).toEqual({ id: web.id, code: web.code, customer: "Mario Rossi" });
  });
});

describe("nextEventByJob", () => {
  it("returns the next consegna / ritiro / scadenza per job, today included", () => {
    const { db, web, mkt } = setup();
    const { deps } = testDeps(); // now = 2026-12-02T09:00Z (10:00 Rome)
    const mk = (o: Partial<EventInput>) => createEvent(db, input(o), "u1", deps);
    mk({ jobId: web.id, kind: "consegna", date: "2026-12-01" }); // past
    mk({ jobId: web.id, kind: "appuntamento", date: "2026-12-03" }); // other kind
    const ritiro = mk({ jobId: web.id, kind: "consegna", date: "2026-12-05" });
    mk({ jobId: web.id, kind: "scadenza", date: "2026-12-07" });
    // earlier today, already over: still "today"
    const early = mk({ jobId: mkt.id, kind: "scadenza", date: "2026-12-02", startTime: "08:00", endTime: "08:30" });
    const m = nextEventByJob(db, [web.id, mkt.id, "none"], deps.now());
    expect(m.get(web.id)).toEqual({ id: ritiro.id, kind: "consegna", startsAt: ritiro.startsAt, allDay: false });
    expect(m.get(mkt.id)?.id).toBe(early.id);
    expect(m.has("none")).toBe(false);
    expect(nextEventByJob(db, [], deps.now()).size).toBe(0);
  });

  it("an all-day deadline today counts", () => {
    const { db, web } = setup();
    const { deps } = testDeps();
    const e = createEvent(db, input({ jobId: web.id, kind: "scadenza", allDay: true, startTime: undefined, endTime: undefined }), "u1", deps);
    expect(nextEventByJob(db, [web.id], deps.now()).get(web.id)).toMatchObject({ id: e.id, allDay: true });
  });
});

describe("jobDueByJob", () => {
  // 2026-12-03 00:30 Rome: just after Rome midnight, still 2 Dec in UTC
  const now = new Date("2026-12-02T23:30:00Z");

  it("earliest event from today's Rome day, any kind, else the latest past one as overdue", () => {
    const { db, web, mkt } = setup();
    const { deps } = testDeps();
    const mk = (o: Partial<EventInput>) => createEvent(db, input(o), "u1", deps);
    mk({ jobId: web.id, kind: "consegna", date: "2026-12-01" });
    const lateYesterday = mk({ jobId: mkt.id, kind: "scadenza", date: "2026-12-02", startTime: "23:00", endTime: "23:30" });
    mk({ jobId: mkt.id, kind: "consegna", date: "2026-11-20" });
    const afterMidnight = mk({ jobId: web.id, kind: "promemoria", date: "2026-12-03", startTime: "00:15", endTime: "00:20" }); // already over
    mk({ jobId: web.id, kind: "consegna", date: "2026-12-05" });
    const m = jobDueByJob(db, [web.id, mkt.id, "none"], now);
    expect(m.get(web.id)).toEqual({ jobId: web.id, kind: "promemoria", startsAt: afterMidnight.startsAt, allDay: false, overdue: false });
    expect(m.get(mkt.id)).toEqual({ jobId: mkt.id, kind: "scadenza", startsAt: lateYesterday.startsAt, allDay: false, overdue: true });
    expect(m.has("none")).toBe(false);
    expect(jobDueByJob(db, [], now).size).toBe(0);
  });

  it("overdueKinds: only past events of those kinds make a job overdue", () => {
    const { db, web, mkt } = setup();
    const { deps } = testDeps();
    const mk = (o: Partial<EventInput>) => createEvent(db, input(o), "u1", deps);
    mk({ jobId: web.id, kind: "consegna", date: "2026-12-01" });
    mk({ jobId: web.id, kind: "consegna", date: "2026-11-30" });
    mk({ jobId: mkt.id, kind: "consegna", date: "2026-12-01" });
    const deadline = mk({ jobId: mkt.id, kind: "scadenza", date: "2026-11-28" });
    const only = { overdueKinds: ["scadenza"] as const };
    const m = jobDueByJob(db, [web.id, mkt.id], now, only);
    // past ritiro / consegna only: no due date at all
    expect(m.has(web.id)).toBe(false);
    // the later past ritiro is skipped, the earlier missed deadline counts
    expect(m.get(mkt.id)).toMatchObject({ kind: "scadenza", startsAt: deadline.startsAt, overdue: true });
    // an upcoming event of any kind still wins
    const next = mk({ jobId: web.id, kind: "appuntamento", date: "2026-12-04" });
    expect(jobDueByJob(db, [web.id], now, only).get(web.id)).toMatchObject({ kind: "appuntamento", startsAt: next.startsAt, overdue: false });
  });

  it("an all-day event today is due, not overdue; yesterday's is overdue", () => {
    const { db, web, mkt } = setup();
    const { deps } = testDeps();
    const allDay = { allDay: true, startTime: undefined, endTime: undefined };
    createEvent(db, input({ jobId: web.id, kind: "scadenza", date: "2026-12-03", ...allDay }), "u1", deps);
    createEvent(db, input({ jobId: mkt.id, kind: "scadenza", date: "2026-12-02", ...allDay }), "u1", deps);
    expect(jobDueByJob(db, [web.id], now).get(web.id)).toMatchObject({ allDay: true, overdue: false });
    expect(jobDueByJob(db, [mkt.id], now).get(mkt.id)).toMatchObject({ allDay: true, overdue: true });
    // one minute before Rome midnight, yesterday's all-day deadline is still today
    expect(jobDueByJob(db, [mkt.id], new Date("2026-12-02T22:59:00Z")).get(mkt.id)).toMatchObject({ overdue: false });
  });
});

describe("ICS token and feed", () => {
  const SECRET = "test-secret-test-secret-test-secret-00";

  it("ensureIcalToken is stable, regenerate replaces it", () => {
    const { db } = setup();
    const t = ensureIcalToken(db, "u1", SECRET);
    expect(t).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(ensureIcalToken(db, "u1", SECRET)).toBe(t);
    const t2 = regenerateIcalToken(db, "u1", SECRET);
    expect(t2).not.toBe(t);
    expect(ensureIcalToken(db, "u1", SECRET)).toBe(t2);
    expect(ensureIcalToken(db, "u2", SECRET)).not.toBe(t2);
    expect(() => ensureIcalToken(db, "nope", SECRET)).toThrow("Utente non trovato");
  });

  it("the database holds only a nonce: without the server secret it yields no working link", () => {
    const { db } = setup();
    const { deps } = testDeps();
    const t = ensureIcalToken(db, "u1", SECRET);
    const stored = db.select({ v: user.icalToken }).from(user).where(eq(user.id, "u1")).get()!.v!;
    expect(Buffer.from(stored, "base64url")).toHaveLength(16); // the nonce alone, no MAC
    expect(calendarFeedResponse(db, stored, deps, SECRET).status).toBe(404);
    // someone with a copy of the DB but another secret builds a well-formed link: 404
    const forged = ensureIcalToken(db, "u1", "another-secret-another-secret-0000");
    expect(forged).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(calendarFeedResponse(db, forged, deps, SECRET).status).toBe(404);
    expect(calendarFeedResponse(db, t, deps, SECRET).status).toBe(200);
  });

  it("after Rigenera the old link is 404; a tampered MAC is 404", () => {
    const { db } = setup();
    const { deps } = testDeps();
    const old = ensureIcalToken(db, "u1", SECRET);
    const fresh = regenerateIcalToken(db, "u1", SECRET);
    expect(calendarFeedResponse(db, old, deps, SECRET).status).toBe(404);
    expect(calendarFeedResponse(db, fresh, deps, SECRET).status).toBe(200);
    const last = fresh.at(-1) === "A" ? "B" : "A";
    expect(calendarFeedResponse(db, fresh.slice(0, -1) + last, deps, SECRET).status).toBe(404);
    const mid = fresh[30] === "A" ? "B" : "A";
    expect(calendarFeedResponse(db, fresh.slice(0, 30) + mid + fresh.slice(31), deps, SECRET).status).toBe(404);
  });

  it("the feed URL ends in .ics", () => {
    expect(icsFeedUrl("https://crm.example.it/", "abc")).toBe("https://crm.example.it/api/calendar/abc.ics");
  });

  it("serves the user's events from -30 to +180 days, without customer contacts", async () => {
    const { db, web } = setup();
    const { deps } = testDeps({ baseUrl: "https://crm.example.it" });
    const mk = (title: string, o: Partial<EventInput>) => createEvent(db, input({ title, ...o }), "u1", deps);
    mk("Consegna", { jobId: web.id, kind: "consegna", assigneeIds: ["u1"] });
    mk("Di Bruno", { assigneeIds: ["u2"] });
    mk("Vecchio", { date: "2026-10-01" });
    mk("Lontano", { date: "2027-07-01" });
    mk("Recente", { date: "2026-11-05" });
    const token = ensureIcalToken(db, "u1", SECRET);
    const res = calendarFeedResponse(db, token, deps, SECRET);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toMatch(/no-store/);
    const body = await res.text();
    expect(body.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(body).toContain(`SUMMARY:Consegna · ${web.code}`);
    expect(body).toContain(`URL:https://crm.example.it/progetti/${web.id}`);
    expect(body).toContain("Recente");
    expect(body).not.toContain("Di Bruno");
    expect(body).not.toContain("Vecchio");
    expect(body).not.toContain("Lontano");
    // not "333" alone: random UUIDs in the URLs can contain it
    for (const secret of ["1234567", "mario@example.com", "Mario Rossi"]) expect(body).not.toContain(secret);
  });

  it("unknown, malformed or banned tokens are 404", async () => {
    const { db } = setup();
    const { deps } = testDeps();
    expect(calendarFeedResponse(db, "x".repeat(64), deps, SECRET).status).toBe(404);
    expect(calendarFeedResponse(db, "", deps, SECRET).status).toBe(404);
    expect(calendarFeedResponse(db, "%", deps, SECRET).status).toBe(404);
    const t = ensureIcalToken(db, "u3", SECRET); // u3 is banned
    expect(calendarFeedResponse(db, t, deps, SECRET).status).toBe(404);
    const ok = ensureIcalToken(db, "u1", SECRET);
    expect(calendarFeedResponse(db, `${ok}.ics`, deps, SECRET).status).toBe(200);
    expect(calendarFeedResponse(db, ok, deps, SECRET).status).toBe(200);
    expect(calendarFeedResponse(db, ok.slice(0, 60), deps, SECRET).status).toBe(404);
  });
});
