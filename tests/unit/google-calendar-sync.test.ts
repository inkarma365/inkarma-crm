import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { event, eventAssignee, googleCalendarLink, googleEventLink, user } from "@/db/schema";
import { googleIdFor } from "@/domain/google-event";
import { createCustomer } from "@/server/customers";
import { createEvent, deleteEvent, getEvent, listEvents, updateEvent, type EventInput } from "@/server/events";
import { createGoogleCalendarClient } from "@/server/google-calendar/api";
import { saveGoogleCalendarLink, updateGoogleReminders } from "@/server/google-calendar/links";
import { runGoogleCalendarSync, syncGoogleCalendarUser, syncUser } from "@/server/google-calendar/sync";
import { createJob, intakeInput } from "@/server/jobs";
import { changeStatus } from "@/server/status";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { createFakeGoogle } from "../helpers/fake-google-calendar";
import { projectInput } from "../helpers/project";

const KEY = Buffer.alloc(32, 9).toString("base64");

beforeEach(() => {
  process.env.SECRETS_KEY = KEY;
});

function input(o: Partial<EventInput> = {}): EventInput {
  return {
    title: "Sopralluogo",
    kind: "appuntamento",
    allDay: false,
    date: "2026-12-10",
    startTime: "10:00",
    endTime: "11:00",
    jobId: null,
    assigneeIds: ["u1"],
    ...o,
  };
}

function setup(o: { pageSize?: number } = {}) {
  const db = createTestDb();
  for (const [id, name] of [["u1", "Anna"], ["u2", "Bruno"], ["u3", "Carla"]] as const) {
    db.insert(user).values({ id, name, email: `${id}@x.it`, role: "user", banned: id === "u3" }).run();
  }
  const fake = createFakeGoogle({ pageSize: o.pageSize });
  const client = createGoogleCalendarClient({ clientId: "cid", clientSecret: "cs", fetch: fake.fetch });
  const { deps, notified } = testDeps();
  const connect = (uid: string) => saveGoogleCalendarLink(db, uid, { googleEmail: `${uid}@gmail.com`, refreshToken: `rt-${uid}` }, deps.now());
  connect("u1");
  const sync = (uid = "u1") => syncUser(db, uid, deps, client);
  const add = (o: Partial<EventInput> = {}, by = "u1") => createEvent(db, input(o), by, deps);
  const link = (uid = "u1") => db.select().from(googleCalendarLink).where(eq(googleCalendarLink.userId, uid)).get()!;
  const gid = (e: { id: string }) => googleIdFor(e.id);
  return { db, fake, client, deps, notified, connect, sync, add, link, gid };
}

describe("first connect", () => {
  it("creates the calendar and pushes the window (-30 days .. +365 days) for this user only", async () => {
    const { db, fake, add, sync, link, gid } = setup();
    const inside = add({ title: "Dentro" });
    add({ title: "Passato", date: "2026-10-01" }); // 62 days ago
    add({ title: "Lontano", date: "2028-01-10" });
    add({ title: "Di Bruno", assigneeIds: ["u2"] });
    const recent = add({ title: "Recente", date: "2026-11-10" });
    await sync();

    const cal = fake.calendars()[0];
    expect(cal.summary).toBe("inKarma CRM");
    expect(cal.timeZone).toBe("Europe/Rome");
    expect(fake.events().map((e) => e.summary).sort()).toEqual(["Dentro", "Recente"]);
    const g = fake.event(gid(inside))!;
    expect(g.start).toEqual({ dateTime: "2026-12-10T09:00:00.000Z", timeZone: "Europe/Rome" });
    expect(g.extendedProperties.private.crmEventId).toBe(inside.id);
    expect(g.reminders.overrides).toEqual([{ method: "popup", minutes: 30 }]);
    expect(fake.event(gid(recent))).toBeTruthy();
    expect(db.select().from(googleEventLink).all()).toHaveLength(2);
    expect(link()).toMatchObject({ status: "active", lastError: null, calendarId: cal.id });
    expect(link().lastSyncAt).toEqual(new Date("2026-12-02T09:00:00Z"));
    expect(link().syncToken).toBeTruthy();
  });

  it("does nothing for a revoked link or a missing one", async () => {
    const { db, fake, sync } = setup();
    db.update(googleCalendarLink).set({ status: "revoked" }).run();
    await sync();
    await sync("u2");
    expect(fake.calls).toHaveLength(0);
  });
});

describe("push", () => {
  it("an edit in the CRM leads to a patch", async () => {
    const { db, fake, deps, add, sync, gid } = setup();
    const e = add();
    await sync();
    fake.resetCalls();
    updateEvent(db, e.id, input({ title: "Nuovo titolo", startTime: "15:00", endTime: "16:00" }), "u1", deps);
    await sync();
    const w = fake.writes();
    expect(w.map((c) => `${c.method} ${c.path.split("/events")[1]}`)).toEqual([`PATCH /${gid(e)}`]);
    expect(fake.event(gid(e))).toMatchObject({ summary: "Nuovo titolo", start: { dateTime: "2026-12-10T14:00:00.000Z" } });
  });

  it("removing an assignee deletes the event for that user only", async () => {
    const { db, fake, deps, add, connect, sync, gid } = setup();
    connect("u2");
    const e = add({ assigneeIds: ["u1", "u2"] });
    await sync("u1");
    await sync("u2");
    const [c1, c2] = fake.calendars();
    expect(c1.events.size + c2.events.size).toBe(2);
    updateEvent(db, e.id, input({ assigneeIds: ["u2"] }), "u1", deps);
    await sync("u1");
    expect(fake.events(c1.id)).toHaveLength(0);
    expect(fake.event(gid(e), c1.id)!.status).toBe("cancelled");
    expect(fake.events(c2.id)).toHaveLength(1);
    expect(db.select().from(googleEventLink).where(eq(googleEventLink.userId, "u1")).all()).toHaveLength(0);
  });

  it("deleting in the CRM deletes on Google", async () => {
    const { db, fake, deps, add, sync, gid } = setup();
    const e = add();
    await sync();
    deleteEvent(db, e.id, "u1", deps);
    await sync();
    expect(fake.event(gid(e))!.status).toBe("cancelled");
    expect(fake.events()).toHaveLength(0);
    expect(db.select().from(googleEventLink).all()).toHaveLength(0);
  });

  it("echo: a second sync right after the first makes zero write calls", async () => {
    const { fake, add, sync } = setup();
    add();
    add({ title: "Giornata", allDay: true, startTime: undefined, endTime: undefined, kind: "scadenza" });
    await sync();
    expect(fake.writes().length).toBeGreaterThan(0);
    fake.resetCalls();
    await sync();
    await sync();
    expect(fake.writes()).toHaveLength(0);
  });

  it("changing the reminder preferences re-pushes every event", async () => {
    const { db, fake, add, sync, gid } = setup();
    const a = add();
    add({ title: "Altro", date: "2026-12-11" });
    await sync();
    updateGoogleReminders(db, "u1", { timedReminderMin: 60, allDayReminderMin: 900 });
    fake.resetCalls();
    await sync();
    expect(fake.writes().map((c) => c.method)).toEqual(["PATCH", "PATCH"]);
    expect(fake.event(gid(a))!.reminders.overrides).toEqual([{ method: "popup", minutes: 60 }]);
    fake.resetCalls();
    await sync();
    expect(fake.writes()).toHaveLength(0);
  });

  it("switches an event from timed to all-day with a clean patch", async () => {
    const { db, fake, deps, add, sync, gid } = setup();
    const e = add({ kind: "scadenza" });
    await sync();
    updateEvent(db, e.id, input({ kind: "scadenza", allDay: true, startTime: undefined, endTime: undefined }), "u1", deps);
    await sync();
    expect(fake.event(gid(e))).toMatchObject({ start: { date: "2026-12-10" }, end: { date: "2026-12-11" } });
    expect(fake.event(gid(e))!.start.dateTime).toBeUndefined();
  });

  it("insert answering 409 (lost reply) falls back to patch; patch answering 404 falls back to insert", async () => {
    const { db, fake, add, sync, gid } = setup();
    const a = add({ title: "A" });
    await sync();
    await sync(); // the sync token is now past our own insert
    // lost link rows: the Google event exists with the deterministic id
    db.delete(googleEventLink).run();
    const b = add({ title: "B", date: "2026-12-11" });
    fake.resetCalls();
    await sync();
    const methods = fake.writes().map((c) => c.method);
    expect(methods.filter((m) => m === "POST")).toHaveLength(2); // A and B inserts
    expect(methods.filter((m) => m === "PATCH")).toHaveLength(1); // A: 409 → patch
    expect(fake.events()).toHaveLength(2);
    expect(db.select().from(googleEventLink).all().map((l) => l.googleEventId).sort()).toEqual([gid(a), gid(b)].sort());

    // the Google event vanished entirely (tombstone purged): patch 404 → insert
    fake.calendars()[0].events.delete(gid(b));
    db.update(googleEventLink).set({ hash: null }).run();
    await sync();
    expect(fake.event(gid(b))!.status).toBe("confirmed");
  });

  it("pushes more events than one page of the listing and keeps paging consistent", async () => {
    const { fake, add, sync } = setup({ pageSize: 2 });
    for (let i = 0; i < 5; i++) add({ title: `E${i}`, date: `2026-12-${String(10 + i)}` });
    await sync();
    expect(fake.events()).toHaveLength(5);
    fake.phoneCreate({ summary: "A", start: { dateTime: "2026-12-20T10:00:00+01:00" }, end: { dateTime: "2026-12-20T11:00:00+01:00" } });
    fake.phoneCreate({ summary: "B", start: { dateTime: "2026-12-21T10:00:00+01:00" }, end: { dateTime: "2026-12-21T11:00:00+01:00" } });
    fake.phoneCreate({ summary: "C", start: { dateTime: "2026-12-22T10:00:00+01:00" }, end: { dateTime: "2026-12-22T11:00:00+01:00" } });
    fake.resetCalls();
    await sync();
    expect(fake.calls.filter((c) => c.method === "GET").length).toBeGreaterThanOrEqual(2);
  });
});

describe("pull", () => {
  it("a phone edit updates the CRM and notifies the other assignees; the pulled user is not re-pushed", async () => {
    const { db, fake, notified, deps, connect, add, sync, gid } = setup();
    connect("u2");
    const kicked: string[][] = [];
    const kickDeps = { ...deps, calendarChanged: (ids: string[]) => void kicked.push(ids) };
    const e = add({ assigneeIds: ["u1", "u2"] });
    await sync("u1");
    notified.length = 0;
    fake.phoneEdit(gid(e), { summary: "Spostato", start: { dateTime: "2026-12-11T15:00:00+01:00" }, end: { dateTime: "2026-12-11T16:00:00+01:00" } });
    fake.resetCalls();
    await syncUser(db, "u1", kickDeps, createGoogleCalendarClient({ clientId: "a", clientSecret: "b", fetch: fake.fetch }));
    const now = getEvent(db, e.id)!;
    expect(now.title).toBe("Spostato");
    expect(now.startsAt.toISOString()).toBe("2026-12-11T14:00:00.000Z");
    expect(now.endsAt!.toISOString()).toBe("2026-12-11T15:00:00.000Z");
    expect(notified.map((n) => [n.userIds, n.title])).toEqual([[["u2"], "Appuntamento spostato · Spostato"]]);
    expect(fake.writes()).toHaveLength(0); // u1's Google already has it
    expect(kicked).toEqual([["u2"]]); // others are kicked, the user in progress is not
    fake.resetCalls();
    await sync("u1");
    expect(fake.writes()).toHaveLength(0);
    // u2 gets the new version on their own calendar
    await sync("u2");
    const c2 = fake.calendars()[1];
    expect(fake.events(c2.id)[0].summary).toBe("Spostato");
  });

  it("a phone delete removes me from the event, or deletes it when I am the only assignee", async () => {
    const { db, fake, connect, add, sync, gid } = setup();
    connect("u2");
    const shared = add({ title: "Condiviso", assigneeIds: ["u1", "u2"] });
    const solo = add({ title: "Solo mio", date: "2026-12-11" });
    await sync();
    fake.phoneDelete(gid(shared));
    fake.phoneDelete(gid(solo));
    fake.resetCalls();
    await sync();
    expect(getEvent(db, shared.id)!.assignees.map((a) => a.id)).toEqual(["u2"]);
    expect(getEvent(db, solo.id)).toBeNull();
    expect(db.select().from(googleEventLink).all()).toHaveLength(0);
    expect(fake.writes()).toHaveLength(0); // nothing re-created on Google
  });

  it("a phone-created event is imported as an appointment, then patched with crmEventId", async () => {
    const { db, fake, sync, link } = setup();
    await sync();
    const g = fake.phoneCreate({
      summary: "Dal telefono",
      start: { dateTime: "2026-12-12T09:30:00+01:00" },
      end: { dateTime: "2026-12-12T10:30:00+01:00" },
    });
    fake.resetCalls();
    await sync();
    const [created] = listEvents(db, { from: new Date("2026-12-12T00:00:00Z"), to: new Date("2026-12-13T00:00:00Z") });
    expect(created).toMatchObject({ title: "Dal telefono", kind: "appuntamento", job: null });
    expect(created.assignees.map((a) => a.id)).toEqual(["u1"]);
    expect(created.startsAt.toISOString()).toBe("2026-12-12T08:30:00.000Z");
    const link1 = db.select().from(googleEventLink).get()!;
    expect(link1).toMatchObject({ eventId: created.id, googleEventId: g.id });
    expect(fake.event(g.id)!.extendedProperties.private.crmEventId).toBe(created.id);
    expect(fake.event(g.id)!.reminders.overrides).toEqual([{ method: "popup", minutes: 30 }]);
    expect(fake.writes().map((c) => c.method)).toEqual(["PATCH"]);
    fake.resetCalls();
    await sync();
    expect(fake.writes()).toHaveLength(0);
    expect(link().status).toBe("active");
  });

  it("imports an all-day phone event, truncates a long title and ignores recurring or multi-day events", async () => {
    const { db, fake, sync } = setup();
    await sync();
    fake.phoneCreate({ summary: "x".repeat(200), start: { date: "2026-12-15" }, end: { date: "2026-12-16" } });
    fake.phoneCreate({ summary: "Settimanale", start: { dateTime: "2026-12-14T10:00:00+01:00" }, end: { dateTime: "2026-12-14T11:00:00+01:00" }, recurrence: ["RRULE:FREQ=WEEKLY"] });
    fake.phoneCreate({ summary: "Ferie", start: { date: "2026-12-20" }, end: { date: "2026-12-23" } });
    fake.phoneCreate({ summary: "Notte", start: { dateTime: "2026-12-14T22:00:00+01:00" }, end: { dateTime: "2026-12-15T02:00:00+01:00" } });
    await sync();
    const all = db.select().from(event).all();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ allDay: true });
    expect(all[0].title).toHaveLength(120);
  });

  it("a conflict ends with the CRM winning", async () => {
    const { db, fake, deps, add, sync, gid } = setup();
    const e = add({ title: "Originale" });
    await sync();
    updateEvent(db, e.id, input({ title: "Dal CRM" }), "u1", deps); // not sent yet
    fake.phoneEdit(gid(e), { summary: "Dal telefono" });
    await sync();
    expect(getEvent(db, e.id)!.title).toBe("Dal CRM");
    expect(fake.event(gid(e))!.summary).toBe("Dal CRM");
    fake.resetCalls();
    await sync();
    expect(fake.writes()).toHaveLength(0);
  });

  it("a pulled move on a closed job is refused, then the CRM version is re-pushed", async () => {
    const { db, fake, deps, sync, gid } = setup();
    const customer = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567", email: "mario@example.com" });
    const { job } = createJob(db, intakeInput.parse(projectInput(customer.id, { title: "Sito" })), "u1", deps);
    const e = createEvent(db, input({ title: "Diagnosi", jobId: job.id, date: "2026-12-01" }), "u1", deps);
    await sync();
    await changeStatus(db, { jobId: job.id, to: "annullato", byUserId: "u2", sendEmail: false }, deps);
    expect(getEvent(db, e.id)).toBeTruthy(); // past: kept
    fake.phoneEdit(gid(e), { start: { dateTime: "2026-12-05T10:00:00+01:00" }, end: { dateTime: "2026-12-05T11:00:00+01:00" } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await sync();
    warn.mockRestore();
    expect(getEvent(db, e.id)!.startsAt.toISOString()).toBe("2026-12-01T09:00:00.000Z");
    expect(fake.event(gid(e))!.start.dateTime).toBe("2026-12-01T09:00:00.000Z");
  });

  it("a multi-day change on the phone is overwritten by the CRM version", async () => {
    const { fake, add, sync, gid } = setup();
    const e = add();
    await sync();
    fake.phoneEdit(gid(e), { end: { dateTime: "2026-12-12T11:00:00+01:00", timeZone: "Europe/Rome" } });
    await sync();
    expect(fake.event(gid(e))!.end.dateTime).toBe("2026-12-10T10:00:00.000Z");
  });

  it("ignores changes to events of other users or events no longer mine", async () => {
    const { db, fake, deps, add, sync, gid } = setup();
    const e = add();
    await sync();
    // moved away in the CRM, then edited on the phone before the sync: the push deletes it
    updateEvent(db, e.id, input({ assigneeIds: ["u2"] }), "u2", deps);
    fake.phoneEdit(gid(e), { summary: "Tardi" });
    await sync();
    expect(getEvent(db, e.id)!.title).toBe("Sopralluogo");
    expect(fake.events()).toHaveLength(0);
  });

  it("410 on a stale sync token leads to a full resync", async () => {
    const { db, fake, add, sync, gid } = setup();
    const e = add();
    await sync();
    fake.phoneEdit(gid(e), { summary: "Cambiato" });
    fake.expireSyncTokens();
    fake.resetCalls();
    await sync();
    expect(getEvent(db, e.id)!.title).toBe("Cambiato");
    const gets = fake.calls.filter((c) => c.method === "GET");
    expect(gets).toHaveLength(2); // stale token, then the full list
    await sync();
    expect(fake.writes()).toHaveLength(0);
  });

  it("a deleted calendar is recreated and everything is pushed again", async () => {
    const { db, fake, add, sync, link } = setup();
    add();
    add({ title: "Due", date: "2026-12-11" });
    await sync();
    const first = link().calendarId;
    fake.phoneDeleteCalendar();
    await sync();
    expect(link().status).toBe("active");
    expect(link().calendarId).not.toBe(first);
    expect(fake.calendars()).toHaveLength(1);
    expect(fake.events()).toHaveLength(2);
    expect(db.select().from(googleEventLink).all()).toHaveLength(2);
  });
});

describe("outcome and errors", () => {
  it("invalid_grant revokes the link and notifies exactly once", async () => {
    const { fake, notified, sync, link, add } = setup();
    add();
    await sync();
    notified.length = 0;
    fake.setInvalidGrant();
    fake.expireAccessTokens();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await sync();
    expect(link()).toMatchObject({ status: "revoked", lastError: "Google Calendar scollegato: ricollegalo dal Profilo" });
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ userIds: ["u1"], url: "/profilo#profilo-google" });
    const callsBefore = fake.calls.length;
    await sync();
    expect(fake.calls).toHaveLength(callsBefore);
    expect(notified).toHaveLength(1);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("a server error marks the link as error with an Italian message, and recovers", async () => {
    const { fake, sync, link, add } = setup();
    add();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fake.fail("GET", 503, "backendError");
    await sync();
    expect(link().status).toBe("error");
    expect(link().lastError).toBe("Google Calendar non risponde: riprovo a breve");
    expect(log.mock.calls.flat().join(" ")).not.toContain("rt-u1");
    log.mockRestore();
    await sync();
    expect(link()).toMatchObject({ status: "active", lastError: null });
    expect(fake.events()).toHaveLength(1);
  });

  it("rate limits stop the round quietly and resume on the next one", async () => {
    const { fake, sync, link, add } = setup();
    add();
    add({ title: "Due", date: "2026-12-11" });
    await sync();
    const synced = link().lastSyncAt;
    add({ title: "Tre", date: "2026-12-12" });
    fake.fail("POST /calendars/", 403, "userRateLimitExceeded");
    await sync();
    expect(link()).toMatchObject({ status: "active", lastError: null, lastSyncAt: synced });
    expect(fake.events()).toHaveLength(2);
    fake.fail("GET", 429, "rateLimitExceeded");
    await sync();
    expect(link().status).toBe("active");
    await sync();
    expect(fake.events()).toHaveLength(3);
  });

  it("an undecryptable refresh token is an error, not a crash", async () => {
    const { db, fake, sync, link } = setup();
    db.update(googleCalendarLink).set({ refreshTokenEnc: "garbage" }).run();
    await sync();
    expect(link().status).toBe("error");
    expect(link().lastError).toContain("ricollega");
    expect(fake.calls).toHaveLength(0);
  });
});

describe("scheduling", () => {
  it("runs for the same user never overlap: a call during a run reruns once and shares the promise", async () => {
    const { db, fake, deps, client, add } = setup();
    add();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = vi.fn(async (...a: Parameters<typeof fake.fetch>) => {
      if (String(a[0]).includes("/events") && (a[1]?.method ?? "GET") === "GET") await gate;
      return fake.fetch(...a);
    });
    const c = createGoogleCalendarClient({ clientId: "a", clientSecret: "b", fetch: slow as typeof fetch });
    const p1 = syncGoogleCalendarUser(db, "u1", deps, c);
    await new Promise((r) => setTimeout(r, 5));
    const p2 = syncGoogleCalendarUser(db, "u1", deps, c);
    const p3 = syncGoogleCalendarUser(db, "u1", deps, c);
    expect(p2).toBe(p1);
    expect(p3).toBe(p1);
    release();
    await p1;
    // one run + one rerun = two listings, not three
    expect(fake.calls.filter((x) => x.method === "GET" && x.path.endsWith("/events"))).toHaveLength(2);
    expect(client).toBeTruthy();
  });

  it("runGoogleCalendarSync syncs active and errored links of active users, skips revoked and banned ones", async () => {
    const { db, fake, deps, client, connect, add } = setup();
    connect("u2");
    connect("u3");
    db.insert(user).values({ id: "u4", name: "Dario", email: "u4@x.it", role: "user" }).run();
    connect("u4");
    db.update(googleCalendarLink).set({ status: "revoked" }).where(eq(googleCalendarLink.userId, "u4")).run();
    db.update(googleCalendarLink).set({ status: "error", lastError: "x" }).where(eq(googleCalendarLink.userId, "u2")).run();
    add({ assigneeIds: ["u1", "u2"] });
    await runGoogleCalendarSync(db, deps, client);
    expect(fake.calendars()).toHaveLength(2); // u1 and u2
    expect(db.select().from(googleCalendarLink).where(eq(googleCalendarLink.userId, "u2")).get()).toMatchObject({ status: "active", lastError: null });
    await runGoogleCalendarSync(db, deps, null); // no OAuth client configured: nothing
    expect(db.select().from(eventAssignee).all().length).toBe(2);
  });
});

describe("lost link rows", () => {
  it("adopts an event found on Google under its deterministic id instead of inserting again", async () => {
    const { db, fake, add, sync, gid } = setup();
    const e = add();
    await sync();
    db.delete(googleEventLink).run();
    fake.expireSyncTokens(); // a full list brings our own event back
    fake.resetCalls();
    await sync();
    expect(fake.writes().map((c) => c.method)).toEqual(["PATCH"]); // CRM wins, no duplicate
    expect(fake.events()).toHaveLength(1);
    expect(db.select().from(googleEventLink).get()!.googleEventId).toBe(gid(e));
  });
});
