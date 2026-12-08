import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { event, eventAssignee, job, user } from "@/db/schema";
import { createServiceAccount } from "@/server/api/service-accounts";
import { createCustomer } from "@/server/customers";
import { createEvent } from "@/server/events";
import { createJob } from "@/server/jobs";
import { API_NOW, setupApi } from "../helpers/api";
import { expectNoDenylisted } from "../helpers/api-denylist";
import { projectInput } from "../helpers/project";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

function fixture(scopes: string[] = ["calendar:read", "calendar:write", "jobs:read", "customers:read"]) {
  const kicks: string[][] = [];
  const api = setupApi({ scopes });
  api.deps.calendarChanged = (ids) => void kicks.push([...ids].sort());
  const { db } = api;
  for (const [id, name] of [["u1", "Anna"], ["u2", "Bruno"]] as const) {
    db.insert(user).values({ id, name, email: `${id}@x.it`, role: "user", createdAt: API_NOW, updatedAt: API_NOW }).run();
  }
  db.insert(user).values({ id: "ban", name: "Ex", email: "ex@x.it", role: "user", banned: true, createdAt: API_NOW, updatedAt: API_NOW }).run();
  const c = createCustomer(db, { name: "Mario Rossi", phone: "3331112222" }, API_NOW);
  const { job: j } = createJob(db, projectInput(c.id, { assigneeIds: ["u1"] }), "u1", api.deps);
  return { api, db, j, kicks, me: api.account.id };
}

const timed = { title: "Sopralluogo", kind: "appuntamento", date: "2026-12-10", startTime: "10:00", endTime: "11:30" };

describe("events.create", () => {
  it("creates a timed event in Rome time for the service account, with the project, and tells the Google sync", async () => {
    const { api, j, me, kicks } = fixture();
    const r = await api.call("/events", { method: "POST", body: { ...timed, jobId: j.id } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      title: "Sopralluogo",
      kind: "appuntamento",
      allDay: false,
      date: "2026-12-10",
      startTime: "10:00",
      endTime: "11:30",
      startsAt: "2026-12-10T09:00:00.000Z", // CET: UTC+1
      endsAt: "2026-12-10T10:30:00.000Z",
      jobId: j.id,
      job: { code: j.code, customerName: "Mario Rossi" },
      assignees: [{ id: me, name: "Agente" }],
    });
    expect(r.headers.get("etag")).toBe(r.body.etag);
    expect(kicks).toEqual([[me]]);
    expectNoDenylisted(r.body);
  });

  it("an all-day event takes the whole Rome day; summer time is honoured", async () => {
    const { api } = fixture();
    const r = await api.call("/events", { method: "POST", body: { title: "Ferie", kind: "promemoria", allDay: true, date: "2027-07-15" } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ allDay: true, date: "2027-07-15", startTime: null, endTime: null, startsAt: "2027-07-14T22:00:00.000Z", endsAt: "2027-07-15T22:00:00.000Z" });
  });

  it("notifies the other attendees and kicks their calendars", async () => {
    const { api, me, kicks } = fixture();
    const r = await api.call("/events", { method: "POST", body: { ...timed, assigneeIds: [me, "u2"] } });
    expect(r.body.assignees.map((a: { id: string }) => a.id).sort()).toEqual([me, "u2"].sort());
    expect(api.notified.some((n) => n.userIds.join() === "u2" && n.title.startsWith("Nuovo appuntamento"))).toBe(true);
    expect(kicks[0]).toEqual([me, "u2"].sort());
  });

  it("without jobs:read or customers:read the project info shrinks", async () => {
    const { api, j } = fixture(["calendar:write", "jobs:read"]);
    const r = await api.call("/events", { method: "POST", body: { ...timed, jobId: j.id } });
    expect(r.body.job).toEqual({ code: j.code });
    const bare = api.addKey(["calendar:write"]);
    const r2 = await api.call("/events", { method: "POST", body: { ...timed, jobId: j.id }, key: bare.plaintext });
    expect(r2.body.jobId).toBe(j.id);
    expect(r2.body).not.toHaveProperty("job");
  });

  it("422: bad times, unknown project, banned or service attendee; 409 on a closed project", async () => {
    const { api, db, j } = fixture();
    const post = (body: object) => api.call("/events", { method: "POST", body: { ...timed, ...body } });
    expect((await post({ endTime: "09:00" })).status).toBe(422);
    expect((await post({ startTime: undefined })).body.error.fields.startTime).toBeTruthy();
    expect((await post({ date: "2026-13-01" })).status).toBe(422);
    expect((await post({ kind: "boh" })).status).toBe(422);
    expect((await post({ jobId: "nope" })).body.error.fields.jobId).toBeTruthy();
    expect((await post({ assigneeIds: ["ban"] })).body.error.fields.assigneeIds).toBeTruthy();
    const bot = createServiceAccount(db, { name: "Altro" }, "admin1");
    expect((await post({ assigneeIds: [bot.id] })).body.error.fields.assigneeIds).toBeTruthy();
    expect(db.select().from(event).all()).toHaveLength(0);
    db.update(job).set({ status: "chiuso" }).where(eq(job.id, j.id)).run();
    expect((await post({ jobId: j.id })).status).toBe(409);
  });
});

describe("events.list", () => {
  function seed(f: ReturnType<typeof fixture>) {
    const mk = (title: string, date: string) =>
      createEvent(f.db, { title, kind: "appuntamento", allDay: false, date, startTime: "10:00", endTime: "11:00", jobId: null, assigneeIds: ["u1"] }, "u1", f.api.deps);
    return [mk("A", "2026-12-01"), mk("B", "2026-12-15"), mk("C", "2027-01-20")];
  }

  it("returns the events of the days from..to inclusive, by start, of every person", async () => {
    const f = fixture();
    const [a, b] = seed(f);
    const r = await f.api.call("/events", { query: { from: "2026-12-01", to: "2026-12-15" } });
    expect(r.status).toBe(200);
    expect(r.body.items.map((e: { id: string }) => e.id)).toEqual([a.id, b.id]);
    expect(r.body.items[0]).toMatchObject({ date: "2026-12-01", startTime: "10:00", etag: expect.any(String) });
    expect((await f.api.call("/events", { query: { from: "2026-12-02", to: "2026-12-14" } })).body.items).toEqual([]);
    expectNoDenylisted(r.body);
  });

  it("the Rome day boundary: an event at 23:30 local belongs to its Rome day", async () => {
    const f = fixture();
    createEvent(f.db, { title: "Tardi", kind: "promemoria", allDay: false, date: "2026-12-05", startTime: "23:00", endTime: "23:30", jobId: null, assigneeIds: ["u1"] }, "u1", f.api.deps);
    expect((await f.api.call("/events", { query: { from: "2026-12-05", to: "2026-12-05" } })).body.items).toHaveLength(1);
    expect((await f.api.call("/events", { query: { from: "2026-12-06", to: "2026-12-06" } })).body.items).toHaveLength(0);
  });

  it("92 days are the longest range (both days counted); beyond, or reversed, is 422", async () => {
    const { api } = fixture();
    expect((await api.call("/events", { query: { from: "2026-12-01", to: "2027-03-02" } })).status).toBe(200); // 92 days
    const long = await api.call("/events", { query: { from: "2026-12-01", to: "2027-03-03" } }); // 93 days
    expect(long.status).toBe(422);
    expect(long.body.error.fields.to).toMatch(/92/);
    expect((await api.call("/events", { query: { from: "2026-12-10", to: "2026-12-09" } })).status).toBe(422);
    expect((await api.call("/events", { query: { from: "2026-12-01" } })).status).toBe(422);
    expect((await api.call("/events", { query: { from: "1/12/2026", to: "2026-12-09" } })).status).toBe(422);
  });

  it("cursor pages through the range", async () => {
    const f = fixture();
    const [a, b, c] = seed(f);
    const q = { from: "2026-12-01", to: "2027-01-31", limit: "2" };
    const p1 = await f.api.call("/events", { query: q });
    expect(p1.body.items.map((e: { id: string }) => e.id)).toEqual([a.id, b.id]);
    const p2 = await f.api.call("/events", { query: { ...q, cursor: p1.body.nextCursor } });
    expect(p2.body.items.map((e: { id: string }) => e.id)).toEqual([c.id]);
    expect(p2.body.nextCursor).toBeNull();
  });

  it("403 without calendar:read", async () => {
    const { api } = fixture(["calendar:write"]);
    expect((await api.call("/events", { query: { from: "2026-12-01", to: "2026-12-02" } })).status).toBe(403);
  });
});

describe("events.update", () => {
  it("428 without If-Match, 412 stale (nothing written), 200 with the ETag; moves are notified and synced", async () => {
    const { api, db, me, kicks } = fixture();
    const created = await api.call("/events", { method: "POST", body: { ...timed, assigneeIds: [me, "u2"] } });
    const id = created.body.id;
    const etag = created.body.etag;
    kicks.length = 0;
    api.notified.length = 0;
    expect((await api.call(`/events/${id}`, { method: "PATCH", body: { startTime: "14:00", endTime: "15:00" } })).status).toBe(428);
    const stale = await api.call(`/events/${id}`, { method: "PATCH", body: { startTime: "14:00", endTime: "15:00" }, ifMatch: '"stale"' });
    expect(stale.status).toBe(412);
    expect(db.select().from(event).where(eq(event.id, id)).get()!.startsAt.toISOString()).toBe("2026-12-10T09:00:00.000Z");
    expect(kicks).toEqual([]);
    const ok = await api.call(`/events/${id}`, { method: "PATCH", body: { startTime: "14:00", endTime: "15:00" }, ifMatch: etag });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ startTime: "14:00", endTime: "15:00", title: "Sopralluogo", date: "2026-12-10" });
    expect(ok.body.etag).not.toBe(etag);
    expect(kicks[0]).toEqual([me, "u2"].sort());
    expect(api.notified.some((n) => n.userIds.join() === "u2" && n.title.startsWith("Appuntamento spostato"))).toBe(true);
    expect((await api.call(`/events/${id}`, { method: "PATCH", body: { title: "x" }, ifMatch: etag })).status).toBe(412);
  });

  it("a partial change keeps the rest; the project link stays; attendees can be replaced; all-day toggles", async () => {
    const { api, db, j } = fixture();
    const created = await api.call("/events", { method: "POST", body: { ...timed, jobId: j.id } });
    const id = created.body.id;
    const r = await api.call(`/events/${id}`, { method: "PATCH", body: { title: "Rinominato", assigneeIds: ["u2"] }, ifMatch: created.body.etag });
    let tag = r.body.etag;
    expect(r.body).toMatchObject({ title: "Rinominato", jobId: j.id, startTime: "10:00", endTime: "11:30", assignees: [{ id: "u2" }] });
    expect(db.select().from(eventAssignee).where(eq(eventAssignee.eventId, id)).all().map((a) => a.userId)).toEqual(["u2"]);
    const allDay = await api.call(`/events/${id}`, { method: "PATCH", body: { allDay: true }, ifMatch: tag });
    tag = allDay.body.etag;
    expect(allDay.body).toMatchObject({ allDay: true, startTime: null, date: "2026-12-10" });
    const back = await api.call(`/events/${id}`, { method: "PATCH", body: { allDay: false }, ifMatch: tag });
    expect(back.status).toBe(422); // times are missing
    expect((await api.call(`/events/${id}`, { method: "PATCH", body: { allDay: false, startTime: "09:00", endTime: "10:00" }, ifMatch: tag })).status).toBe(200);
  });

  it("404 unknown; 422 empty or with jobId; moving an event of a closed project is 409", async () => {
    const { api, db, j } = fixture();
    expect((await api.call("/events/nope", { method: "PATCH", body: { title: "x" }, ifMatch: '"x"' })).status).toBe(404);
    const created = await api.call("/events", { method: "POST", body: { ...timed, jobId: j.id } });
    const id = created.body.id;
    const tag = created.body.etag;
    expect((await api.call(`/events/${id}`, { method: "PATCH", body: {}, ifMatch: tag })).status).toBe(422);
    expect((await api.call(`/events/${id}`, { method: "PATCH", body: { jobId: null }, ifMatch: tag })).status).toBe(422);
    db.update(job).set({ status: "chiuso" }).where(eq(job.id, j.id)).run();
    expect((await api.call(`/events/${id}`, { method: "PATCH", body: { date: "2026-12-11" }, ifMatch: tag })).status).toBe(409);
    expect((await api.call(`/events/${id}`, { method: "PATCH", body: { title: "Solo titolo" }, ifMatch: tag })).status).toBe(200);
  });
});
