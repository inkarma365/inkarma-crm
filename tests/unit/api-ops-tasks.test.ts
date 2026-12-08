import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { job, note, task, user } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import { createJob } from "@/server/jobs";
import { createServiceAccount } from "@/server/api/service-accounts";
import { addTask } from "@/server/tasks";
import { API_NOW, setupApi } from "../helpers/api";
import { expectNoDenylisted } from "../helpers/api-denylist";
import { projectInput } from "../helpers/project";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

function fixture(scopes: string[] = ["tasks:read", "tasks:write", "jobs:read"]) {
  const api = setupApi({ scopes });
  const { db } = api;
  for (const [id, name] of [["u1", "Anna"], ["u2", "Bruno"]] as const) {
    db.insert(user).values({ id, name, email: `${id}@x.it`, role: "user", createdAt: API_NOW, updatedAt: API_NOW }).run();
  }
  db.insert(user).values({ id: "ban", name: "Ex", email: "ex@x.it", role: "user", banned: true, createdAt: API_NOW, updatedAt: API_NOW }).run();
  const c = createCustomer(db, { name: "Mario Rossi", phone: "3331112222" }, API_NOW);
  const { job: j } = createJob(db, projectInput(c.id, { assigneeIds: ["u1"] }), "u1", api.deps);
  const me = api.account.id;
  // a task of a person for another person: the service account has no access to it
  const foreign = addTask(db, { title: "Di Anna per Bruno", assigneeId: "u2", jobId: j.id }, "u1", api.deps);
  return { api, db, j, me, foreign };
}

describe("tasks.create", () => {
  it("creates a reminder for the service account, with its ETag", async () => {
    const { api, me } = fixture();
    const r = await api.call("/tasks", { method: "POST", body: { title: "Richiamare", dueDate: "2026-12-15" } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ title: "Richiamare", jobId: null, assigneeId: me, createdById: me, dueDate: "2026-12-15", doneAt: null });
    expect(r.headers.get("etag")).toBe(r.body.etag);
    expectNoDenylisted(r.body);
  });

  it("a task of a project for another person: project info with jobs:read, the person is notified", async () => {
    const { api, j } = fixture();
    const r = await api.call("/tasks", { method: "POST", body: { title: "Preparare il layout", jobId: j.id, assigneeId: "u2" } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ jobId: j.id, assigneeId: "u2", job: { code: j.code, title: "Sito vetrina", status: "brief" } });
    expect(api.notified.some((n) => n.userIds.join() === "u2" && n.title.startsWith("Nuova attività"))).toBe(true);
    expectNoDenylisted(r.body);
  });

  it("without jobs:read the project id stays but no project info", async () => {
    const { api, j } = fixture(["tasks:write"]);
    const r = await api.call("/tasks", { method: "POST", body: { title: "Uno", jobId: j.id } });
    expect(r.status).toBe(201);
    expect(r.body.jobId).toBe(j.id);
    expect(r.body).not.toHaveProperty("job");
  });

  it("422 for an unknown project, a banned or service assignee, a bad date; 409 on a closed project", async () => {
    const { api, db, j } = fixture();
    const post = (body: object) => api.call("/tasks", { method: "POST", body: { title: "T", ...body } });
    expect((await post({ jobId: "nope" })).body.error.fields.jobId).toBeTruthy();
    expect((await post({ assigneeId: "ban" })).body.error.fields.assigneeId).toBeTruthy();
    const otherBot = createServiceAccount(db, { name: "Altro agente" }, "admin1");
    expect((await post({ assigneeId: otherBot.id })).body.error.fields.assigneeId).toBeTruthy();
    expect((await post({ assigneeId: "nobody" })).status).toBe(422);
    expect((await post({ dueDate: "2026-02-30" })).status).toBe(422);
    db.update(job).set({ status: "chiuso" }).where(eq(job.id, j.id)).run();
    expect((await post({ jobId: j.id })).status).toBe(409);
  });
});

describe("tasks.list", () => {
  it("shows only the tasks the service account created or holds; mine=true only the assigned ones", async () => {
    const { api, db, me } = fixture();
    const mine = addTask(db, { title: "Mia", assigneeId: me }, "u1", api.deps);
    const made = addTask(db, { title: "Creata da me per Bruno", assigneeId: "u2" }, me, api.deps);
    const all = await api.call("/tasks");
    expect(all.status).toBe(200);
    expect(all.body.items.map((t: { id: string }) => t.id).sort()).toEqual([mine.id, made.id].sort());
    const assigned = await api.call("/tasks", { query: { mine: "true" } });
    expect(assigned.body.items.map((t: { id: string }) => t.id)).toEqual([mine.id]);
    expectNoDenylisted(all.body);
  });

  it("status filter and cursor", async () => {
    const { api, db, me } = fixture();
    const t1 = addTask(db, { title: "Uno", assigneeId: me }, "u1", { ...api.deps, now: () => new Date("2026-12-01T10:00:00Z") });
    const t2 = addTask(db, { title: "Due", assigneeId: me }, "u1", { ...api.deps, now: () => new Date("2026-12-02T10:00:00Z") });
    db.update(task).set({ doneAt: API_NOW, doneById: me }).where(eq(task.id, t1.id)).run();
    const ids = (r: { body: { items: { id: string }[] } }) => r.body.items.map((t) => t.id);
    expect(ids(await api.call("/tasks"))).toEqual([t2.id]);
    expect(ids(await api.call("/tasks", { query: { status: "done" } }))).toEqual([t1.id]);
    const p1 = await api.call("/tasks", { query: { status: "all", limit: "1" } });
    expect(ids(p1)).toEqual([t2.id]);
    const p2 = await api.call("/tasks", { query: { status: "all", limit: "1", cursor: p1.body.nextCursor } });
    expect(ids(p2)).toEqual([t1.id]);
    expect(p2.body.nextCursor).toBeNull();
  });

  it("jobId lists every task of the project and needs jobs:read as well", async () => {
    const { api, j, foreign } = fixture();
    const r = await api.call("/tasks", { query: { jobId: j.id } });
    expect(r.body.items.map((t: { id: string }) => t.id)).toEqual([foreign.id]);
    expect(r.body.items[0].job.code).toBe(j.code);
    const noJobs = api.addKey(["tasks:read"]);
    const denied = await api.call("/tasks", { query: { jobId: j.id }, key: noJobs.plaintext });
    expect(denied.status).toBe(403);
    expect(denied.body.error.missingScopes).toEqual(["jobs:read"]);
  });
});

describe("tasks.update", () => {
  it("428 without If-Match, 412 stale, 200 with the ETag of the list", async () => {
    const { api, db, me } = fixture();
    const t = addTask(db, { title: "Vecchio", assigneeId: me }, "u1", api.deps);
    expect((await api.call(`/tasks/${t.id}`, { method: "PATCH", body: { title: "Nuovo" } })).status).toBe(428);
    expect((await api.call(`/tasks/${t.id}`, { method: "PATCH", body: { title: "Nuovo" }, ifMatch: '"stale"' })).status).toBe(412);
    expect(db.select().from(task).where(eq(task.id, t.id)).get()!.title).toBe("Vecchio");
    const etag = (await api.call("/tasks")).body.items[0].etag;
    const ok = await api.call(`/tasks/${t.id}`, { method: "PATCH", body: { title: "Nuovo", dueDate: "2026-12-20" }, ifMatch: etag });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ title: "Nuovo", dueDate: "2026-12-20" });
    expect(ok.headers.get("etag")).toBe(ok.body.etag);
    expect((await api.call(`/tasks/${t.id}`, { method: "PATCH", body: { dueDate: null }, ifMatch: ok.body.etag })).body.dueDate).toBeNull();
    // the first ETag is stale now
    expect((await api.call(`/tasks/${t.id}`, { method: "PATCH", body: { title: "Ancora" }, ifMatch: etag })).status).toBe(412);
  });

  it("a task the service account cannot access is 404 for every operation, whatever the ETag; nothing changes", async () => {
    const { api, db, foreign } = fixture();
    const patch = await api.call(`/tasks/${foreign.id}`, { method: "PATCH", body: { title: "Mio" }, ifMatch: '"x"' });
    expect(patch.status).toBe(404);
    expect(patch.body.error.code).toBe("not_found");
    expect((await api.call(`/tasks/${foreign.id}/complete`, { method: "POST" })).status).toBe(404);
    expect((await api.call(`/tasks/${foreign.id}/reopen`, { method: "POST" })).status).toBe(404);
    expect((await api.call("/tasks/nope/complete", { method: "POST" })).status).toBe(404);
    const stored = db.select().from(task).where(eq(task.id, foreign.id)).get()!;
    expect(stored.title).toBe("Di Anna per Bruno");
    expect(stored.doneAt).toBeNull();
  });

  it("reassigns to an active person only; 409 when the project is closed", async () => {
    const { api, db, j, me } = fixture();
    const t = addTask(db, { title: "Con progetto", assigneeId: me, jobId: j.id }, "u1", api.deps);
    const etagNow = async () => (await api.call("/tasks")).body.items.find((i: { id: string }) => i.id === t.id).etag;
    const bad = await api.call(`/tasks/${t.id}`, { method: "PATCH", body: { assigneeId: "ban" }, ifMatch: await etagNow() });
    expect(bad.status).toBe(422);
    const ok = await api.call(`/tasks/${t.id}`, { method: "PATCH", body: { assigneeId: "u2" }, ifMatch: await etagNow() });
    expect(ok.body.assigneeId).toBe("u2");
    expect(api.notified.some((n) => n.userIds.join() === "u2")).toBe(true);
    db.update(job).set({ status: "annullato" }).where(eq(job.id, j.id)).run();
    // the task now belongs to Bruno: back it to the service account to test the project rule
    db.update(task).set({ assigneeId: me }).where(eq(task.id, t.id)).run();
    expect((await api.call(`/tasks/${t.id}`, { method: "PATCH", body: { title: "x" }, ifMatch: await etagNow() })).status).toBe(409);
  });
});

describe("tasks.complete / tasks.reopen", () => {
  it("completes and reopens; a project task writes the timeline notes", async () => {
    const { api, db, j, me } = fixture();
    const t = addTask(db, { title: "Fare", assigneeId: me, jobId: j.id }, "u1", api.deps);
    const done = await api.call(`/tasks/${t.id}/complete`, { method: "POST" });
    expect(done.status).toBe(200);
    expect(done.body.doneAt).toBe(API_NOW.toISOString());
    expect(done.body.doneById).toBe(me);
    expect(db.select().from(note).where(eq(note.jobId, j.id)).all().some((n) => n.body.startsWith("Attività completata: Fare"))).toBe(true);
    expect((await api.call(`/tasks/${t.id}/complete`, { method: "POST" })).status).toBe(200); // idempotent
    const open = await api.call(`/tasks/${t.id}/reopen`, { method: "POST" });
    expect(open.body.doneAt).toBeNull();
    expect(open.body.etag).not.toBe(done.body.etag);
  });

  it("403 without tasks:write", async () => {
    const { api, me, db } = fixture(["tasks:read"]);
    const t = addTask(db, { title: "Fare", assigneeId: me }, "u1", api.deps);
    expect((await api.call(`/tasks/${t.id}/complete`, { method: "POST" })).status).toBe(403);
  });
});
