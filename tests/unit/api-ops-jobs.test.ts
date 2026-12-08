import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { apiIdempotency, apiQuota, attachment, event, job, jobAssignee, note, statusEvent, user } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import { createEvent } from "@/server/events";
import { createJob } from "@/server/jobs";
import { addNote } from "@/server/notes";
import { addTask } from "@/server/tasks";
import { changeStatusManually } from "@/server/quote";
import { API_NOW, setupApi } from "../helpers/api";
import { denylistViolations, expectNoDenylisted } from "../helpers/api-denylist";
import { makePng } from "../helpers/images";
import { projectInput } from "../helpers/project";

let dataDir = "";
beforeAll(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-api-jobs-"));
  process.env.DATA_DIR = dataDir;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const ALL = ["jobs:read", "jobs:write", "customers:read", "tasks:read"];

function fixture(scopes: string[] = ALL) {
  const api = setupApi({ scopes });
  const { db } = api;
  for (const [id, name] of [["u1", "Anna"], ["u2", "Bruno"]] as const) {
    db.insert(user).values({ id, name, email: `${id}@x.it`, role: "user", createdAt: API_NOW, updatedAt: API_NOW }).run();
  }
  db.insert(user).values({ id: "ban", name: "Ex", email: "ex@x.it", role: "user", banned: true, createdAt: API_NOW, updatedAt: API_NOW }).run();
  const c = createCustomer(db, { name: "Mario Rossi", email: "mario@rossi.it", phone: "3331112222" }, API_NOW);
  const { job: j } = createJob(db, projectInput(c.id, { assigneeIds: ["u1"] }), "u1", api.deps);
  return { api, db, c, j };
}

const etagOf = async (api: ReturnType<typeof fixture>["api"], id: string) => (await api.call(`/jobs/${id}`)).headers.get("etag")!;

function multipart(parts: { name: string; filename?: string; type?: string; content: Buffer | string }[]) {
  const boundary = "----inkarmaTest123";
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const head =
      `--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"` +
      (p.filename ? `; filename="${p.filename}"` : "") +
      `\r\n${p.type ? `Content-Type: ${p.type}\r\n` : ""}\r\n`;
    chunks.push(Buffer.from(head), Buffer.isBuffer(p.content) ? p.content : Buffer.from(p.content), Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { content: new Uint8Array(Buffer.concat(chunks)), contentType: `multipart/form-data; boundary=${boundary}` };
}

describe("jobs.create", () => {
  it("creates a project, notifies the assignees, never contacts the customer and never shows the public token", async () => {
    const { api, db, c } = fixture();
    const r = await api.call("/jobs", {
      method: "POST",
      idempotencyKey: "create-job-0001",
      body: { customerId: c.id, title: "Nuovo sito", categoryIds: ["siti_web"], serviceIds: ["sito_vetrina"], description: "Un sito nuovo", deadline: "2027-01-31", assigneeIds: ["u2"] },
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      customerId: c.id,
      customerName: "Mario Rossi",
      title: "Nuovo sito",
      status: "brief",
      urgency: "standard",
      deadline: "2027-01-31",
      assignees: [{ id: "u2", name: "Bruno" }],
      categories: [{ id: "siti_web" }],
      statusHistory: [{ from: null, to: "brief" }],
    });
    expect(r.headers.get("etag")).toMatch(/^"/);
    const stored = db.select().from(job).where(eq(job.id, r.body.id)).get()!;
    expect(stored.publicToken.length).toBeGreaterThan(20); // created, as ever
    expect(JSON.stringify(r.body)).not.toContain(stored.publicToken);
    const idem = db.select().from(apiIdempotency).all();
    expect(JSON.stringify(idem)).not.toContain(stored.publicToken);
    expectNoDenylisted(r.body);
    expect(api.sent).toHaveLength(0);
    expect(api.notified.some((n) => n.userIds.includes("u2") && n.title.startsWith("Nuovo progetto"))).toBe(true);
    // replay: the same answer and no second project
    const again = await api.call("/jobs", {
      method: "POST",
      idempotencyKey: "create-job-0001",
      body: { customerId: c.id, title: "Nuovo sito", categoryIds: ["siti_web"], serviceIds: ["sito_vetrina"], description: "Un sito nuovo", deadline: "2027-01-31", assigneeIds: ["u2"] },
    });
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(again.body.id).toBe(r.body.id);
    expect(db.select().from(job).all()).toHaveLength(2);
  });

  it("422 for an unknown customer, a bad category, a service account or a banned person as assignee", async () => {
    const { api, c } = fixture();
    const base = { customerId: c.id, title: "X", categoryIds: ["siti_web"], description: "Descrizione" };
    const post = (body: object) => api.call("/jobs", { method: "POST", body: { ...base, ...body } });
    const noCustomer = await post({ customerId: "nope" });
    expect(noCustomer.status).toBe(422);
    expect(noCustomer.body.error.fields.customerId).toBeTruthy();
    expect((await post({ categoryIds: ["nope"] })).body.error.fields.categoryIds).toBeTruthy();
    expect((await post({ assigneeIds: [api.account.id] })).body.error.fields.assigneeIds).toBeTruthy();
    expect((await post({ assigneeIds: ["ban"] })).body.error.fields.assigneeIds).toBeTruthy();
    expect((await post({ title: "" })).status).toBe(422);
    expect((await post({ publicToken: "x" })).status).toBe(422); // strict body
  });

  it("403 without jobs:write", async () => {
    const { api, c } = fixture(["jobs:read"]);
    const r = await api.call("/jobs", { method: "POST", body: { customerId: c.id, title: "X", categoryIds: ["siti_web"], description: "Descrizione" } });
    expect(r.status).toBe(403);
  });
});

describe("jobs.get / jobs.list", () => {
  it("the detail has notes, history, photos and (with the scopes) tasks and the customer name; no leak", async () => {
    const { api, db, j } = fixture();
    addNote(db, { jobId: j.id, authorId: "u1", body: "Telefonato a mario@rossi.it" }, API_NOW);
    addNote(
      db,
      { jobId: j.id, authorId: "u1", body: "Risposta al preventivo v1 archiviata: approvato da Mario, via link, IP 203.0.113.9, il 01/12/2026." },
      API_NOW,
    );
    addTask(db, { title: "Chiamare", jobId: j.id, assigneeId: "u1" }, "u1", api.deps);
    db.insert(attachment).values({ id: "a1", jobId: j.id, kind: "foto", path: `${j.id}/a1.png`, mime: "image/png", size: 10, createdById: "u1", createdAt: API_NOW }).run();
    db.insert(attachment).values({ id: "a2", jobId: j.id, kind: "firma", path: `${j.id}/a2.png`, mime: "image/png", size: 10, createdById: "u1", createdAt: API_NOW }).run();
    const r = await api.call(`/jobs/${j.id}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("etag")).toMatch(/^"/);
    expect(r.body).toMatchObject({ id: j.id, code: j.code, customerName: "Mario Rossi", description: "Sito di cinque pagine con modulo contatti" });
    expect(r.body.notes.map((n: { untrusted: { body: string } }) => n.untrusted.body)).toContain("Telefonato a mario@rossi.it");
    const archived = r.body.notes.find((n: { untrusted: { body: string } }) => n.untrusted.body.startsWith("Risposta al preventivo"));
    expect(archived.untrusted.body).not.toContain("203.0.113.9");
    expect(r.body.statusHistory).toHaveLength(1);
    expect(r.body.statusHistory[0]).not.toHaveProperty("emailStatus");
    expect(r.body.tasks.map((t: { title: string }) => t.title)).toEqual(["Chiamare"]);
    expect(r.body.attachments).toEqual([{ id: "a1", jobId: j.id, kind: "foto", mime: "image/png", size: 10, createdAt: API_NOW.toISOString() }]);
    expect(denylistViolations(r.body)).toEqual([]);
  });

  it("no customers:read: no customer name and addresses in notes are hidden; no tasks:read: no tasks", async () => {
    const { api, db, j } = fixture(["jobs:read"]);
    addNote(db, { jobId: j.id, authorId: "u1", body: "Scheda inviata via email a mario@rossi.it" }, API_NOW);
    addTask(db, { title: "Chiamare", jobId: j.id, assigneeId: "u1" }, "u1", api.deps);
    const r = await api.call(`/jobs/${j.id}`);
    expect(r.body).not.toHaveProperty("customerName");
    expect(r.body).not.toHaveProperty("tasks");
    expect(r.body.customerId).toBeTruthy();
    expect(JSON.stringify(r.body)).not.toContain("mario@rossi.it");
  });

  it("404 for an unknown project", async () => {
    const { api } = fixture();
    expect((await api.call("/jobs/nope")).status).toBe(404);
  });

  it("lists with filters and a cursor, newest update first", async () => {
    const { api, db, c, j } = fixture();
    const other = createCustomer(db, { name: "Luisa Bianchi", phone: "3330000000" }, API_NOW);
    const { job: j2 } = createJob(db, projectInput(other.id, { assigneeIds: ["u2"], title: "Secondo" }), "u1", api.deps);
    const { job: j3 } = createJob(db, projectInput(c.id, { assigneeIds: ["u1"], title: "Terzo" }), "u1", api.deps);
    db.update(job).set({ updatedAt: new Date("2026-12-01T10:00:00Z") }).where(eq(job.id, j.id)).run();
    db.update(job).set({ updatedAt: new Date("2026-12-03T10:00:00Z") }).where(eq(job.id, j2.id)).run();
    db.update(job).set({ updatedAt: new Date("2026-12-02T10:00:00Z"), status: "chiuso" }).where(eq(job.id, j3.id)).run();
    const ids = (r: { body: { items: { id: string }[] } }) => r.body.items.map((i) => i.id);
    expect(ids(await api.call("/jobs"))).toEqual([j2.id, j3.id, j.id]);
    expect(ids(await api.call("/jobs", { query: { status: "aperte" } }))).toEqual([j2.id, j.id]);
    expect(ids(await api.call("/jobs", { query: { status: "chiuso" } }))).toEqual([j3.id]);
    expect(ids(await api.call("/jobs", { query: { customerId: other.id } }))).toEqual([j2.id]);
    expect(ids(await api.call("/jobs", { query: { assigneeId: "u1" } }))).toEqual([j3.id, j.id]);
    expect(ids(await api.call("/jobs", { query: { updatedSince: "2026-12-02T00:00:00Z" } }))).toEqual([j2.id, j3.id]);
    const p1 = await api.call("/jobs", { query: { limit: "2" } });
    expect(ids(p1)).toEqual([j2.id, j3.id]);
    expect(p1.body.nextCursor).toBeTruthy();
    const p2 = await api.call("/jobs", { query: { limit: "2", cursor: p1.body.nextCursor } });
    expect(ids(p2)).toEqual([j.id]);
    expect(p2.body.nextCursor).toBeNull();
    expect((await api.call("/jobs", { query: { cursor: "garbage" } })).body.error.code).toBe("invalid_cursor");
    expect((await api.call("/jobs", { query: { status: "boh" } })).status).toBe(422);
    expectNoDenylisted(p1.body);
  });
});

describe("jobs.update", () => {
  it("428 without If-Match, 412 with a stale one (nothing written), 200 with the current ETag", async () => {
    const { api, db, j } = fixture();
    expect((await api.call(`/jobs/${j.id}`, { method: "PATCH", body: { title: "Nuovo" } })).status).toBe(428);
    const etag = await etagOf(api, j.id);
    const stale = await api.call(`/jobs/${j.id}`, { method: "PATCH", body: { title: "Nuovo" }, ifMatch: '"stale"' });
    expect(stale.status).toBe(412);
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.title).toBe("Sito vetrina");
    const ok = await api.call(`/jobs/${j.id}`, { method: "PATCH", body: { title: "Nuovo", deadline: "2027-02-01" }, ifMatch: etag });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ title: "Nuovo", deadline: "2027-02-01" });
    expect(ok.headers.get("etag")).not.toBe(etag);
    // the old ETag is now stale
    expect((await api.call(`/jobs/${j.id}`, { method: "PATCH", body: { title: "Ancora" }, ifMatch: etag })).status).toBe(412);
    // the change is in the timeline
    expect(db.select().from(note).where(eq(note.jobId, j.id)).all().some((n) => n.body.includes("Nuovo"))).toBe(true);
  });

  it("a note added by the agent does not invalidate its ETag", async () => {
    const { api, j } = fixture();
    const etag = await etagOf(api, j.id);
    expect((await api.call(`/jobs/${j.id}/notes`, { method: "POST", body: { body: "ciao" } })).status).toBe(201);
    expect((await api.call(`/jobs/${j.id}`, { method: "PATCH", body: { title: "Dopo la nota" }, ifMatch: etag })).status).toBe(200);
  });

  it("null clears the deadline; a closed project is 409; unknown 404; empty body 422", async () => {
    const { api, db, j } = fixture();
    db.update(job).set({ deadline: "2027-01-01" }).where(eq(job.id, j.id)).run();
    const r = await api.call(`/jobs/${j.id}`, { method: "PATCH", body: { deadline: null }, ifMatch: await etagOf(api, j.id) });
    expect(r.body.deadline).toBeNull();
    expect((await api.call(`/jobs/${j.id}`, { method: "PATCH", body: {}, ifMatch: await etagOf(api, j.id) })).status).toBe(422);
    expect((await api.call("/jobs/nope", { method: "PATCH", body: { title: "x" }, ifMatch: '"x"' })).status).toBe(404);
    db.update(job).set({ status: "chiuso" }).where(eq(job.id, j.id)).run();
    const closed = await api.call(`/jobs/${j.id}`, { method: "PATCH", body: { title: "x" }, ifMatch: await etagOf(api, j.id) });
    expect(closed.status).toBe(409);
  });
});

describe("jobs.notes.create", () => {
  it("adds an internal note by the service account", async () => {
    const { api, db, j } = fixture();
    const r = await api.call(`/jobs/${j.id}/notes`, { method: "POST", body: { body: "  Richiamare lunedì  " } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ authorId: api.account.id, authorName: "Agente", untrusted: { body: "Richiamare lunedì" } });
    expect(db.select().from(note).where(eq(note.id, r.body.id)).get()!.authorId).toBe(api.account.id);
    expect((await api.call(`/jobs/${j.id}/notes`, { method: "POST", body: { body: "   " } })).status).toBe(422);
    expect((await api.call("/jobs/nope/notes", { method: "POST", body: { body: "x" } })).status).toBe(404);
  });
});

describe("jobs.status.change", () => {
  it("never notifies the customer and never returns links, (the in_sviluppo email template is on by default)", async () => {
    const { api, db, j } = fixture();
    const etag = await etagOf(api, j.id);
    const r = await api.call(`/jobs/${j.id}/status`, { method: "POST", body: { to: "in_sviluppo" }, ifMatch: etag });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("in_sviluppo");
    expect(r.body.statusHistory.find((e: { to: string }) => e.to === "in_sviluppo")).toMatchObject({ from: "brief", byUserId: api.account.id, byCustomer: false });
    expect(api.sent).toHaveLength(0);
    expect(denylistViolations(r.body)).toEqual([]);
    expect(JSON.stringify(r.body)).not.toMatch(/whatsapp|wa\.me/i);
    const ev = db.select().from(statusEvent).where(eq(statusEvent.jobId, j.id)).all().find((e) => e.to === "in_sviluppo")!;
    expect(ev.emailStatus).not.toBe("inviata");
  });

  it("428 without If-Match, 412 stale (status unchanged), 409 for the same status, 404 unknown", async () => {
    const { api, db, j } = fixture();
    const body = { to: "analisi" };
    expect((await api.call(`/jobs/${j.id}/status`, { method: "POST", body })).status).toBe(428);
    const etag = await etagOf(api, j.id);
    expect((await api.call(`/jobs/${j.id}/status`, { method: "POST", body, ifMatch: '"x"' })).status).toBe(412);
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.status).toBe("brief");
    expect((await api.call(`/jobs/${j.id}/status`, { method: "POST", body, ifMatch: etag })).status).toBe(200);
    // double submit with the old ETag: the second one is refused, one event only
    expect((await api.call(`/jobs/${j.id}/status`, { method: "POST", body: { to: "in_sviluppo" }, ifMatch: etag })).status).toBe(412);
    expect((await api.call(`/jobs/${j.id}/status`, { method: "POST", body, ifMatch: await etagOf(api, j.id) })).status).toBe(409);
    expect((await api.call("/jobs/nope/status", { method: "POST", body, ifMatch: '"x"' })).status).toBe(404);
  });

  it("terminal statuses need jobs:close and then remove the future events", async () => {
    const { api, db, j } = fixture();
    createEvent(
      db,
      { title: "Consegna", kind: "consegna", allDay: true, date: "2026-12-20", jobId: j.id, assigneeIds: ["u1"] },
      "u1",
      api.deps,
    );
    for (const to of ["chiuso", "annullato"]) {
      const r = await api.call(`/jobs/${j.id}/status`, { method: "POST", body: { to }, ifMatch: await etagOf(api, j.id) });
      expect(r.status).toBe(403);
      expect(r.body.error.missingScopes).toEqual(["jobs:close"]);
    }
    expect(db.select().from(event).all()).toHaveLength(1);
    const closer = api.addKey([...ALL, "jobs:close"]);
    const ok = await api.call(`/jobs/${j.id}/status`, { method: "POST", body: { to: "chiuso" }, ifMatch: await etagOf(api, j.id), key: closer.plaintext });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("chiuso");
    expect(db.select().from(event).all()).toHaveLength(0);
    // reopening is not a terminal status
    const reopen = await api.call(`/jobs/${j.id}/status`, { method: "POST", body: { to: "in_sviluppo" }, ifMatch: await etagOf(api, j.id) });
    expect(reopen.status).toBe(200);
  });

  it("the quote flow is not reachable by a status change", async () => {
    const { api, db, j } = fixture();
    const to = await api.call(`/jobs/${j.id}/status`, { method: "POST", body: { to: "proposta_inviata" }, ifMatch: await etagOf(api, j.id) });
    expect(to.status).toBe(422);
    db.update(job).set({ status: "proposta_inviata" }).where(eq(job.id, j.id)).run();
    for (const s of ["approvato", "rifiutato"]) {
      expect((await api.call(`/jobs/${j.id}/status`, { method: "POST", body: { to: s }, ifMatch: await etagOf(api, j.id) })).status).toBe(409);
    }
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.status).toBe("proposta_inviata");
    // cancelling a pending quote is a plain terminal change
    const closer = api.addKey([...ALL, "jobs:close"]);
    expect((await api.call(`/jobs/${j.id}/status`, { method: "POST", body: { to: "annullato" }, ifMatch: await etagOf(api, j.id), key: closer.plaintext })).status).toBe(200);
  });

  it("changeStatusManually (the service the UI action uses) refuses the quote shortcuts", async () => {
    const { api, db, j } = fixture();
    await expect(changeStatusManually(db, { jobId: j.id, to: "proposta_inviata", byUserId: "u1", sendEmail: false }, api.deps)).rejects.toThrow(/Invia preventivo/);
    db.update(job).set({ status: "proposta_inviata" }).where(eq(job.id, j.id)).run();
    await expect(changeStatusManually(db, { jobId: j.id, to: "approvato", byUserId: "u1", sendEmail: false }, api.deps)).rejects.toThrow(/Registra risposta/);
    expect((await changeStatusManually(db, { jobId: j.id, to: "annullato", byUserId: "u1", sendEmail: false }, api.deps)).event.to).toBe("annullato");
  });
});

describe("jobs assignees", () => {
  it("adds and removes an active person; notifies; keeps the last assignee", async () => {
    const { api, db, j } = fixture();
    const add = await api.call(`/jobs/${j.id}/assignees/u2`, { method: "PUT" });
    expect(add.status).toBe(200);
    expect(add.body.assignees).toEqual([{ id: "u1", name: "Anna" }, { id: "u2", name: "Bruno" }]);
    expect(api.notified.some((n) => n.userIds.join() === "u2" && n.title.startsWith("Assegnato progetto"))).toBe(true);
    expect((await api.call(`/jobs/${j.id}/assignees/u2`, { method: "PUT" })).status).toBe(200); // already there
    const rm = await api.call(`/jobs/${j.id}/assignees/u1`, { method: "DELETE" });
    expect(rm.status).toBe(200);
    expect(rm.body.assignees).toEqual([{ id: "u2", name: "Bruno" }]);
    expect((await api.call(`/jobs/${j.id}/assignees/u2`, { method: "DELETE" })).status).toBe(409); // the last one
    expect(db.select().from(jobAssignee).where(eq(jobAssignee.jobId, j.id)).all()).toHaveLength(1);
    expect((await api.call(`/jobs/${j.id}/assignees/u1`, { method: "DELETE" })).status).toBe(200); // not assigned: no-op
  });

  it("422 for a banned person or a service account; 404 for an unknown project; 409 when closed", async () => {
    const { api, db, j } = fixture();
    for (const u of ["ban", api.account.id, "nobody"]) {
      const r = await api.call(`/jobs/${j.id}/assignees/${u}`, { method: "PUT" });
      expect(r.status).toBe(422);
      expect(r.body.error.fields.userId).toBeTruthy();
    }
    expect((await api.call("/jobs/nope/assignees/u2", { method: "PUT" })).status).toBe(404);
    db.update(job).set({ status: "annullato" }).where(eq(job.id, j.id)).run();
    expect((await api.call(`/jobs/${j.id}/assignees/u2`, { method: "PUT" })).status).toBe(409);
  });
});

describe("jobs.attachments.create", () => {
  const png = () => makePng(4, 4);
  const upload = (api: ReturnType<typeof fixture>["api"], id: string, parts: Parameters<typeof multipart>[0], key?: string) =>
    api.call(`/jobs/${id}/attachments`, { method: "POST", rawBody: multipart(parts), key });

  it("stores a photo, counts its bytes against upload_bytes and lists it in the detail", async () => {
    const { api, db, j } = fixture();
    const buf = png();
    const r = await upload(api, j.id, [{ name: "file", filename: "foto.png", type: "image/png", content: buf }]);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ jobId: j.id, kind: "foto", mime: "image/png", size: buf.length });
    expect(r.body).not.toHaveProperty("path");
    expect(readdirSync(path.join(dataDir, "uploads", j.id)).length).toBe(1);
    expect(db.select().from(apiQuota).where(eq(apiQuota.bucket, "upload_bytes")).get()!.count).toBe(buf.length);
    expect(db.select().from(attachment).where(eq(attachment.jobId, j.id)).get()!.createdById).toBe(api.account.id);
    expect((await api.call(`/jobs/${j.id}`)).body.attachments.map((a: { id: string }) => a.id)).toEqual([r.body.id]);
    expectNoDenylisted(r.body);
  });

  it("rejects what is not a photo: wrong magic bytes, a PDF, no file, empty file", async () => {
    const { api, j } = fixture();
    expect((await upload(api, j.id, [{ name: "file", filename: "x.png", type: "image/png", content: "non sono un png" }])).body.error.code).toBe("unsupported_file");
    expect((await upload(api, j.id, [{ name: "file", filename: "x.pdf", type: "application/pdf", content: "%PDF-1.4 abc" }])).body.error.code).toBe("unsupported_file");
    expect((await upload(api, j.id, [{ name: "other", content: "x" }])).body.error.fields.file).toBeTruthy();
    expect((await upload(api, j.id, [{ name: "file", filename: "x.png", type: "image/png", content: "" }])).status).toBe(422);
  });

  it("413 above 8 MB before any quota or write", async () => {
    const { api, db, j } = fixture();
    const big = Buffer.concat([png(), Buffer.alloc(8 * 1024 * 1024)]);
    const r = await upload(api, j.id, [{ name: "file", filename: "big.png", type: "image/png", content: big }]);
    expect(r.status).toBe(413);
    expect(db.select().from(apiQuota).all()).toHaveLength(0);
    expect(db.select().from(attachment).all()).toHaveLength(0);
  });

  it("429 when the daily upload quota is used up: nothing is written", async () => {
    const { api, db, j } = fixture();
    const small = api.addKey(ALL, { quotas: { upload_bytes: 10 } });
    const r = await upload(api, j.id, [{ name: "file", filename: "foto.png", type: "image/png", content: png() }], small.plaintext);
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("quota_exceeded");
    expect(db.select().from(attachment).all()).toHaveLength(0);
  });

  it("404 for an unknown project; 403 without jobs:write", async () => {
    const { api, j } = fixture(["jobs:read"]);
    expect((await upload(api, j.id, [{ name: "file", filename: "x.png", type: "image/png", content: png() }])).status).toBe(403);
    const w = api.addKey(["jobs:write"]);
    expect((await upload(api, "nope", [{ name: "file", filename: "x.png", type: "image/png", content: png() }], w.plaintext)).status).toBe(404);
  });
});
