import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { customer, job, mailDraft, ticket, ticketBlock, ticketEvent, ticketMessage } from "@/db/schema";
import type { TicketEventType } from "@/domain/tickets/types";
import { updateSettings } from "@/server/settings";
import { addCustomerMessage, assignTicket, createTicket, setStatus, type TicketRow } from "@/server/tickets/core";
import * as files from "@/server/tickets/files";
import { ticketUploadPath } from "@/server/tickets/files";
import {
  addBlock,
  addNote,
  badgeCount,
  bulkUpdate,
  changeTicketStatus,
  createCanned,
  customerTickets,
  deleteCanned,
  findTicketUpload,
  getTicketDetail,
  listBlocks,
  listCanned,
  listTickets,
  markSpam,
  mergePreview,
  mergeTickets,
  notSpam,
  parseTicketView,
  removeBlock,
  reorderCanned,
  searchMatch,
  searchTickets,
  ticketAssignees,
  todayTickets,
  updateCanned,
  updateTicketFields,
} from "@/server/tickets/staff";
import { admin, emailInput, NOW, op1, op2, outsider, ticketDb } from "./tickets-kit";

vi.mock("@/server/tickets/files", async (orig) => {
  const m = await orig<typeof import("@/server/tickets/files")>();
  return { ...m, moveTicketUploads: vi.fn(m.moveTicketUploads) };
});

const root = mkdtempSync(path.join(os.tmpdir(), "crm-ticket-staff-"));
const saved = process.env.DATA_DIR;
beforeEach(() => {
  process.env.DATA_DIR = root;
});
afterEach(() => {
  if (saved === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = saved;
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const H = 3_600_000;
const later = (ms: number) => new Date(NOW.getTime() + ms);
const get = (db: Db, id: string) => db.select().from(ticket).where(eq(ticket.id, id)).get()!;
const events = (db: Db, id: string): TicketEventType[] =>
  db.select().from(ticketEvent).where(eq(ticketEvent.ticketId, id)).all().sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((e) => e.type);
const make = (db: Db, over: Partial<Parameters<typeof createTicket>[1]> = {}, now = NOW): TicketRow =>
  createTicket(db, { ...emailInput, ...over }, { now }).ticket;
const filter = (view: Parameters<typeof listTickets>[2]["view"], rest: Partial<Parameters<typeof listTickets>[2]> = {}) => ({ view, ...rest });
const codes = (db: Db, f: Parameters<typeof listTickets>[2], user = admin) => listTickets(db, user, f, 1, { now: NOW }).rows.map((r) => r.code);

describe("access", () => {
  it("refuses every function to an operator without access to the support mailbox", async () => {
    const db = ticketDb();
    const t = make(db);
    const calls: (() => unknown)[] = [
      () => listTickets(db, outsider, filter("tutti")),
      () => getTicketDetail(db, outsider, t.id),
      () => updateTicketFields(db, outsider, t.id, { priority: 2 }),
      () => changeTicketStatus(db, outsider, t.id, "risolto"),
      () => addNote(db, outsider, t.id, "x"),
      () => markSpam(db, outsider, t.id),
      () => notSpam(db, outsider, t.id),
      () => bulkUpdate(db, outsider, [t.id], { kind: "spam" }),
      () => badgeCount(db, outsider),
      () => todayTickets(db, outsider),
      () => customerTickets(db, outsider, "c1"),
      () => searchTickets(db, outsider, "sito"),
      () => listCanned(db, outsider),
      () => ticketAssignees(db, outsider),
      () => findTicketUpload(db, outsider, randomUUID(), randomUUID()),
    ];
    for (const call of calls) expect(call).toThrow("Non hai accesso all'assistenza");
    await expect(mergeTickets(db, outsider, t.id, make(db).id)).rejects.toThrow("Non hai accesso all'assistenza");
    expect(get(db, t.id).status).toBe("nuovo");
  });
  it("lets operators with access in, and nobody without a configured mailbox but administrators", () => {
    const db = ticketDb();
    expect(listTickets(db, op1, filter("tutti")).total).toBe(0);
    updateSettings(db, { tickets: { accountId: null } });
    expect(() => listTickets(db, op1, filter("tutti"))).toThrow("Non hai accesso");
    expect(listTickets(db, admin, filter("tutti")).total).toBe(0);
  });
  it("keeps «Da confermare» for administrators", () => {
    const db = ticketDb();
    make(db, { status: "da_confermare", channel: "web" });
    expect(parseTicketView("da_confermare", op1)).toBe("da_gestire");
    expect(parseTicketView("da_confermare", admin)).toBe("da_confermare");
    expect(parseTicketView("boh", admin)).toBe("da_gestire");
    expect(() => listTickets(db, op1, filter("da_confermare"))).toThrow("riservata agli amministratori");
    expect(listTickets(db, admin, filter("da_confermare")).total).toBe(1);
    expect(listTickets(db, op1, filter("tutti")).total).toBe(0);
    expect(listTickets(db, op1, filter("da_gestire")).counts.da_confermare).toBe(0);
  });
});

describe("list", () => {
  it("builds the views and their counters", () => {
    const db = ticketDb();
    const fresh = make(db, { subject: "Nuova di zecca" });
    const mine = make(db, { subject: "Mia" });
    assignTicket(db, mine.id, "op1", { kind: "staff", userId: "admin" }, { now: NOW });
    const waiting = make(db, { subject: "Attesa" });
    setStatus(db, waiting.id, "in_attesa_cliente", { kind: "staff", userId: "op1" }, { now: NOW });
    db.update(ticket).set({ lastStaffAt: later(H) }).where(eq(ticket.id, waiting.id)).run(); // answered
    const done = make(db, { subject: "Fatta" });
    setStatus(db, done.id, "risolto", { kind: "staff", userId: "op1" }, { now: NOW });
    const spam = make(db, { subject: "Offerta imperdibile" });
    setStatus(db, spam.id, "spam", { kind: "staff", userId: "op1" }, { now: NOW });

    const res = listTickets(db, op1, filter("da_gestire"), 1, { now: NOW });
    expect(res.rows.map((r) => r.subject).sort()).toEqual(["Mia", "Nuova di zecca"]);
    expect(res.counts).toMatchObject({ da_gestire: 2, miei: 1, non_assegnati: 2, in_attesa: 1, risolti: 1, tutti: 4, spam: 1 });
    expect(codes(db, filter("miei"), op1)).toEqual([`T-${mine.number}`]);
    expect(codes(db, filter("non_assegnati"), op1).sort()).toEqual([`T-${fresh.number}`, `T-${waiting.number}`].sort());
    expect(codes(db, filter("in_attesa"))).toEqual([`T-${waiting.number}`]);
    expect(codes(db, filter("risolti"))).toEqual([`T-${done.number}`]);
    expect(codes(db, filter("spam"))).toEqual([`T-${spam.number}`]);
    expect(res.rows.find((r) => r.id === mine.id)?.assignee).toEqual({ id: "op1", name: "op1" });
  });
  it("puts a working ticket back in «Da gestire» when the customer wrote last", () => {
    const db = ticketDb();
    const t = make(db);
    assignTicket(db, t.id, "op1", { kind: "staff", userId: "op1" }, { now: NOW });
    expect(codes(db, filter("da_gestire"))).toEqual([`T-${t.number}`]); // nobody answered yet
    expect(badgeCount(db, op1)).toBe(1);
    db.update(ticket).set({ lastStaffAt: later(H) }).where(eq(ticket.id, t.id)).run();
    expect(codes(db, filter("da_gestire"))).toEqual([]);
    expect(badgeCount(db, op1)).toBe(0);
    addCustomerMessage(db, t.id, { body: "Ancora niente", source: "email" }, { now: later(2 * H) });
    expect(codes(db, filter("da_gestire"))).toEqual([`T-${t.number}`]);
    expect(listTickets(db, admin, filter("da_gestire")).rows[0].needsReply).toBe(true);
  });
  it("sorts by the nearest SLA deadline, then priority, then last update", () => {
    const db = ticketDb();
    const low = make(db, { subject: "Bassa", priority: 0 }, NOW);
    const urgent = make(db, { subject: "Urgente", priority: 3 }, NOW);
    const normal = make(db, { subject: "Normale" }, NOW);
    expect(codes(db, filter("tutti"))).toEqual([`T-${urgent.number}`, `T-${normal.number}`, `T-${low.number}`]);
  });
  it("filters by category, priority, assignee and SLA", () => {
    const db = ticketDb();
    const a = make(db, { category: "sito", priority: 3 }, NOW);
    const b = make(db, { category: "email", priority: 1 }, later(-72 * H));
    assignTicket(db, b.id, "op2", { kind: "staff", userId: "op1" }, { now: NOW });
    expect(codes(db, filter("tutti", { category: "sito" }))).toEqual([`T-${a.number}`]);
    expect(codes(db, filter("tutti", { priority: 1 }))).toEqual([`T-${b.number}`]);
    expect(codes(db, filter("tutti", { assignee: "op2" }))).toEqual([`T-${b.number}`]);
    expect(codes(db, filter("tutti", { assignee: "nessuno" }))).toEqual([`T-${a.number}`]);
    // b was created three days earlier: its first reply is overdue
    expect(codes(db, filter("tutti", { sla: "ritardo" }))).toEqual([`T-${b.number}`]);
    expect(listTickets(db, admin, filter("tutti", { sla: "ritardo" }), 1, { now: NOW }).total).toBe(1);
    expect(codes(db, filter("tutti", { sla: "rischio" }))).toEqual([]);
  });
  it("searches by code, subject, requester and the words of the messages", () => {
    const db = ticketDb();
    const a = make(db, { subject: "Certificato scaduto", body: "Il lucchetto del browser è rosso" });
    const b = make(db, { subject: "Fattura", requesterName: "Anna Bianchi", requesterEmail: "anna@example.org", body: "Mi serve un duplicato" });
    addNote(db, op1, a.id, "Controllare il rinnovo wildcard", { now: NOW });
    expect(codes(db, filter("tutti", { q: `T-${a.number}` }))).toEqual([`T-${a.number}`]);
    expect(codes(db, filter("tutti", { q: String(b.number) }))).toEqual([`T-${b.number}`]);
    expect(codes(db, filter("tutti", { q: "certificato" }))).toEqual([`T-${a.number}`]);
    expect(codes(db, filter("tutti", { q: "bianchi" }))).toEqual([`T-${b.number}`]);
    expect(codes(db, filter("tutti", { q: "anna@example" }))).toEqual([`T-${b.number}`]);
    expect(codes(db, filter("tutti", { q: "lucche" }))).toEqual([`T-${a.number}`]); // prefix, in the message text
    expect(codes(db, filter("tutti", { q: "wildcard" }))).toEqual([`T-${a.number}`]); // notes are searched too
    expect(codes(db, filter("tutti", { q: "lucchetto rosso" }))).toEqual([`T-${a.number}`]);
    expect(codes(db, filter("tutti", { q: "lucchetto verde" }))).toEqual([]);
  });
  it("is safe with hostile search text", () => {
    const db = ticketDb();
    make(db);
    for (const q of ['"', "'; DROP TABLE ticket; --", "% _ \\", "a AND OR NOT (", "* *", "NEAR(", "{x}"]) {
      expect(() => listTickets(db, admin, filter("tutti", { q }))).not.toThrow();
    }
    expect(searchMatch("ciao mondo!")).toBe('"ciao"* AND "mondo"*');
    expect(searchMatch("! ?")).toBeNull();
    expect(listTickets(db, admin, filter("tutti"))).toBeTruthy();
    expect(db.select().from(ticket).all()).toHaveLength(1);
  });
  it("paginates 50 at a time", () => {
    const db = ticketDb();
    for (let i = 0; i < 53; i++) make(db, { subject: `Richiesta numero ${i}` }, later(i * 1000));
    const p1 = listTickets(db, admin, filter("tutti"), 1, { now: NOW });
    const p2 = listTickets(db, admin, filter("tutti"), 2, { now: NOW });
    expect([p1.rows.length, p2.rows.length, p1.total]).toEqual([50, 3, 53]);
    expect(new Set([...p1.rows, ...p2.rows].map((r) => r.id)).size).toBe(53);
  });
});

describe("detail", () => {
  it("collects the conversation, notes, events and the context of the customer", () => {
    const db = ticketDb();
    db.insert(customer).values({ id: "c1", kind: "azienda", name: "Mario", companyName: "Rossi Srl", email: "cliente@example.com", createdAt: NOW }).run();
    const t = make(db);
    const other = make(db, { subject: "Un'altra cosa" });
    addNote(db, op1, t.id, "Chiamare il cliente", { now: later(1000) });
    const d = getTicketDetail(db, op1, `T-${t.number}`, { now: NOW });
    expect(d.code).toBe(`T-${t.number}`);
    expect(d.messages.map((m) => [m.kind, m.body])).toEqual([
      ["cliente", emailInput.body],
      ["nota", "Chiamare il cliente"],
    ]);
    expect(d.messages[1].authorName).toBe("op1");
    expect(d.customer).toEqual({ id: "c1", name: "Rossi Srl", email: "cliente@example.com" });
    expect(d.others.map((o) => o.id)).toEqual([other.id]);
    expect(d.events.map((e) => e.type)).toEqual(expect.arrayContaining(["creato", "confermato"]));
    expect(d.assignees.map((a) => a.id).sort()).toEqual(["admin", "op1", "op2"]);
    expect(getTicketDetail(db, op1, t.id).ticket.id).toBe(t.id);
    expect(() => getTicketDetail(db, op1, "T-9999")).toThrow("Richiesta non trovata");
    expect(() => getTicketDetail(db, op1, "nope")).toThrow("Richiesta non trovata");
  });
  it("shows staff replies with the state of their draft and hides the ones back in editing", () => {
    const db = ticketDb();
    const t = make(db);
    const addReply = (draftStatus: "bozza" | "programmata" | "inviata" | "errore" | "scartata", n: number) => {
      const id = randomUUID();
      db.insert(mailDraft).values({ id, accountId: "sup", kind: "nuova", status: draftStatus, ticketId: t.id, sendAt: later(n * 1000), error: draftStatus === "errore" ? "SMTP giù" : null, createdAt: NOW, updatedAt: NOW } as typeof mailDraft.$inferInsert).run();
      db.insert(ticketMessage).values({ id: randomUUID(), ticketId: t.id, kind: "staff", source: "crm", authorName: "op1", body: `risposta ${draftStatus}`, mailDraftId: id, createdAt: later(n * 1000) }).run();
    };
    // only one open draft per ticket exists (unique index): the same draft goes through its states
    addReply("inviata", 1);
    addReply("scartata", 2);
    addReply("bozza", 3);
    const open = db.select().from(mailDraft).where(eq(mailDraft.status, "bozza")).get()!;
    const shown = () => getTicketDetail(db, op1, t.id).messages.filter((m) => m.kind === "staff");
    expect(shown().map((m) => [m.body, m.reply?.status])).toEqual([["risposta inviata", "inviata"]]);
    db.update(mailDraft).set({ status: "errore", error: "SMTP giù" }).where(eq(mailDraft.id, open.id)).run();
    expect(shown().map((m) => m.reply?.status)).toEqual(["inviata", "errore"]);
    expect(shown()[1].reply?.error).toBe("SMTP giù");
    db.update(mailDraft).set({ status: "programmata" }).where(eq(mailDraft.id, open.id)).run();
    expect(shown().map((m) => m.reply?.status)).toEqual(["inviata", "programmata"]);
    expect(shown()[0].reply?.draftId).toBeTruthy();
  });
});

describe("field changes", () => {
  it("changes status, priority, category and assignee through the core and locks the AI fields", () => {
    const db = ticketDb();
    const t = make(db);
    const r = updateTicketFields(db, op1, t.id, { priority: 3, category: "dominio_hosting", assigneeId: "op2", status: "in_attesa_cliente" }, { now: later(H) });
    expect(r.ticket).toMatchObject({ priority: 3, priorityLocked: true, category: "dominio_hosting", categoryLocked: true, assigneeId: "op2", status: "in_attesa_cliente" });
    expect(events(db, t.id)).toEqual(expect.arrayContaining(["priorita", "categoria", "assegnato", "stato"]));
    expect(r.notices).toEqual([{ kind: "assegnato", ticketId: t.id, byUserId: "op1" }]);
    // assigning to myself does not notify me
    expect(updateTicketFields(db, op2, t.id, { assigneeId: "op2" }).notices).toEqual([]);
    expect(updateTicketFields(db, op2, t.id, { assigneeId: "op1" }).notices).toHaveLength(1);
  });
  it("refuses an assignee without access and unknown or invalid values", () => {
    const db = ticketDb();
    const t = make(db);
    expect(() => updateTicketFields(db, op1, t.id, { assigneeId: "outsider" })).toThrow("non ha accesso all'assistenza");
    expect(() => updateTicketFields(db, op1, t.id, { assigneeId: "gone" })).toThrow("non ha accesso");
    expect(() => updateTicketFields(db, op1, t.id, { priority: 9 as never })).toThrow();
    expect(() => updateTicketFields(db, op1, t.id, { category: "boh" as never })).toThrow();
    expect(() => updateTicketFields(db, op1, t.id, { status: "volato" as never })).toThrow();
    expect(() => updateTicketFields(db, op1, t.id, { evil: 1 } as never)).toThrow();
    expect(get(db, t.id).assigneeId).toBeNull();
    // the admin is always allowed
    expect(updateTicketFields(db, op1, t.id, { assigneeId: "admin" }).ticket.assigneeId).toBe("admin");
    expect(ticketAssignees(db, op1).map((a) => a.id)).not.toContain("outsider");
  });
  it("edits subject, tags, domain and requester data, with events", () => {
    const db = ticketDb();
    const t = make(db);
    const r = updateTicketFields(db, op1, t.id, { subject: "  Nuovo   oggetto ", tags: ["Urgente", "urgente", "dns"], domain: "https://www.Esempio.IT/pagina", requesterPhone: "0123 456", requesterCompany: "Rossi Srl" });
    expect(r.ticket).toMatchObject({ subject: "Nuovo oggetto", tags: ["urgente", "dns"], domain: "esempio.it", requesterPhone: "0123 456", requesterCompany: "Rossi Srl" });
    expect(events(db, t.id)).toEqual(expect.arrayContaining(["oggetto", "tag"]));
    expect(() => updateTicketFields(db, op1, t.id, { domain: "non un dominio" })).toThrow();
    expect(() => updateTicketFields(db, op1, t.id, { subject: "   " })).toThrow();
    expect(updateTicketFields(db, op1, t.id, { domain: "" }).ticket.domain).toBeNull();
  });
  it("links a customer and a project of that customer, nobody else's", () => {
    const db = ticketDb();
    db.insert(customer).values({ id: "c1", kind: "azienda", name: "Rossi Srl", createdAt: NOW }).run();
    db.insert(customer).values({ id: "c2", kind: "azienda", name: "Verdi Srl", createdAt: NOW }).run();
    const mkJob = (id: string, customerId: string) =>
      db.insert(job).values({ id, code: `P-${id}`, customerId, status: "brief", urgency: "standard", title: `Sito ${id}`, description: "x", publicToken: `tok-${id}`, createdById: "admin", createdAt: NOW, updatedAt: NOW, statusChangedAt: NOW }).run();
    mkJob("j1", "c1");
    mkJob("j2", "c2");
    const t = make(db);
    expect(() => updateTicketFields(db, op1, t.id, { jobId: "j1" })).toThrow("Il progetto non è di questo cliente"); // no customer yet
    expect(() => updateTicketFields(db, op1, t.id, { customerId: "nope" })).toThrow("Cliente non trovato");
    expect(get(db, t.id).customerId).toBeNull();
    const r = updateTicketFields(db, op1, t.id, { customerId: "c1", jobId: "j1" });
    expect(r.ticket).toMatchObject({ customerId: "c1", customerMatch: "staff", jobId: "j1" });
    expect(() => updateTicketFields(db, op1, t.id, { jobId: "j2" })).toThrow("Il progetto non è di questo cliente");
    expect(() => updateTicketFields(db, op1, t.id, { jobId: "nope" })).toThrow("Progetto non trovato");
    expect(get(db, t.id).jobId).toBe("j1");
    // changing the customer drops a project that is not theirs
    expect(updateTicketFields(db, op1, t.id, { customerId: "c2" }).ticket).toMatchObject({ customerId: "c2", jobId: null });
    expect(updateTicketFields(db, op1, t.id, { customerId: "c2", jobId: "j2" }).ticket.jobId).toBe("j2");
    expect(updateTicketFields(db, op1, t.id, { customerId: null }).ticket).toMatchObject({ customerId: null, customerMatch: null, jobId: null });
    expect(events(db, t.id).filter((e) => e === "cliente")).toHaveLength(3);
    expect(events(db, t.id).filter((e) => e === "progetto")).toHaveLength(4);
    expect(getTicketDetail(db, op1, t.id).customerJobs).toEqual([]);
    updateTicketFields(db, op1, t.id, { customerId: "c1" });
    expect(getTicketDetail(db, op1, t.id).customerJobs.map((j) => j.id)).toEqual(["j1"]);
    expect(customerTickets(db, op1, "c1").map((x) => x.id)).toEqual([t.id]);
  });
  it("does not edit a merged ticket", async () => {
    const db = ticketDb();
    const a = make(db);
    const b = make(db);
    await mergeTickets(db, op1, a.id, b.id, { now: NOW });
    expect(() => updateTicketFields(db, op1, a.id, { priority: 0 })).toThrow("unita");
    expect(() => addNote(db, op1, a.id, "ciao")).toThrow("unita");
  });
});

describe("notes", () => {
  it("stores an internal note, trimmed, with the author", () => {
    const db = ticketDb();
    const t = make(db);
    const n = addNote(db, op1, t.id, "  Da verificare con il fornitore \r\n", { now: later(H) });
    expect(n).toMatchObject({ kind: "nota", source: "crm", authorUserId: "op1", authorName: "op1", body: "Da verificare con il fornitore", mailDraftId: null });
    expect(get(db, t.id).updatedAt).toEqual(later(H));
    expect(get(db, t.id).lastStaffAt).toBeNull(); // a note is not an answer
    expect(() => addNote(db, op1, t.id, "   ")).toThrow("Scrivi la nota");
    expect(() => addNote(db, op1, t.id, "x".repeat(5001))).toThrow();
    expect(() => addNote(db, op1, "T-9999", "x")).toThrow("Richiesta non trovata");
  });
});

describe("merge", () => {
  const uploadOf = (id: string) => ({ id, filename: "foto.png", mime: "image/png", size: 3 });

  it("moves messages and files, closes the source and logs both sides", async () => {
    const db = ticketDb();
    const fileId = randomUUID();
    const source = make(db, { attachments: [uploadOf(fileId)] });
    const target = make(db, { subject: "Il sito non si apre ancora" }, later(H));
    await mkdir(path.dirname(ticketUploadPath(source.id, fileId)), { recursive: true });
    await writeFile(ticketUploadPath(source.id, fileId), "abc");
    addNote(db, op1, source.id, "nota sorgente", { now: later(2 * H) });
    const draft = randomUUID();
    db.insert(mailDraft).values({ id: draft, accountId: "sup", kind: "nuova", status: "inviata", ticketId: source.id, createdAt: NOW, updatedAt: NOW } as typeof mailDraft.$inferInsert).run();
    const open = randomUUID();
    db.insert(mailDraft).values({ id: open, accountId: "sup", kind: "nuova", status: "bozza", ticketId: source.id, createdAt: NOW, updatedAt: NOW } as typeof mailDraft.$inferInsert).run();

    const { target: merged } = await mergeTickets(db, op1, source.id, target.id, { now: later(3 * H) });
    expect(merged.id).toBe(target.id);
    expect(db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, source.id)).all()).toHaveLength(0);
    expect(db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, target.id)).all()).toHaveLength(3);
    expect(existsSync(ticketUploadPath(target.id, fileId))).toBe(true);
    expect(existsSync(ticketUploadPath(source.id, fileId))).toBe(false);
    expect(findTicketUpload(db, op1, target.id, fileId)).toMatchObject({ filename: "foto.png" });
    expect(findTicketUpload(db, op1, source.id, fileId)).toBeNull();
    expect(get(db, source.id)).toMatchObject({ status: "chiuso", mergedIntoId: target.id });
    expect(events(db, source.id)).toContain("unito");
    expect(events(db, target.id)).toContain("unito");
    expect(db.select().from(mailDraft).where(eq(mailDraft.id, draft)).get()!.ticketId).toBe(target.id);
    expect(db.select().from(mailDraft).where(eq(mailDraft.id, open)).get()!.status).toBe("scartata");
    expect(getTicketDetail(db, op1, source.id).mergedInto?.id).toBe(target.id);
    expect(codes(db, filter("tutti"))).toContain(`T-${source.number}`);
    expect(codes(db, filter("da_gestire"))).not.toContain(`T-${source.number}`);
    // a customer writing to the merged ticket lands on the target
    const r = addCustomerMessage(db, source.id, { body: "ancora io", source: "email" }, { now: later(4 * H) });
    expect(r.ticket.id).toBe(target.id);
  });
  it("refuses to merge tickets of different requesters, whatever the case of the address (K1)", async () => {
    const db = ticketDb();
    const alice = make(db, { requesterEmail: "alice@example.com" });
    const bob = make(db, { requesterEmail: "bob@example.com" });
    await expect(mergeTickets(db, op1, alice.id, bob.id, { now: NOW })).rejects.toThrow("solo richieste dello stesso cliente");
    await expect(mergeTickets(db, op1, bob.id, alice.id, { now: NOW })).rejects.toThrow("stesso indirizzo email");
    expect(get(db, alice.id)).toMatchObject({ status: "nuovo", mergedIntoId: null });
    expect(db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, bob.id)).all()).toHaveLength(1);
    expect(mergePreview(db, op1, alice.id, bob.id)).toMatchObject({ code: `T-${bob.number}`, requesterEmail: "bob@example.com", messageCount: 1, sameRequester: false });
    // same address in another case still merges, and the preview says so
    db.update(ticket).set({ requesterEmail: "Alice@Example.com" }).where(eq(ticket.id, bob.id)).run();
    expect(mergePreview(db, op1, alice.id, bob.id).sameRequester).toBe(true);
    await mergeTickets(db, op1, alice.id, bob.id, { now: NOW });
    expect(get(db, alice.id).mergedIntoId).toBe(bob.id);
  });
  it("puts the files back and keeps the drafts when the merge fails (K9)", async () => {
    const db = ticketDb();
    const fileId = randomUUID();
    const source = make(db, { attachments: [uploadOf(fileId)] });
    const target = make(db);
    const open = randomUUID();
    db.insert(mailDraft).values({ id: open, accountId: "sup", kind: "nuova", status: "bozza", ticketId: source.id, createdAt: NOW, updatedAt: NOW } as typeof mailDraft.$inferInsert).run();
    const move = vi.mocked(files.moveTicketUploads);
    // the move itself fails: nothing is merged, the draft stays
    move.mockRejectedValueOnce(new Error("EACCES"));
    await expect(mergeTickets(db, op1, source.id, target.id, { now: NOW })).rejects.toThrow("allegati");
    expect(get(db, source.id).mergedIntoId).toBeNull();
    expect(db.select().from(mailDraft).where(eq(mailDraft.id, open)).get()!.status).toBe("bozza");
    // the move works but the transaction then fails: the files go back
    move.mockClear();
    move.mockImplementationOnce(async () => {
      db.update(ticket).set({ requesterEmail: "cambiato@example.com" }).where(eq(ticket.id, source.id)).run(); // the check inside the transaction fails
      return [fileId];
    });
    move.mockResolvedValueOnce([fileId]);
    await expect(mergeTickets(db, op1, source.id, target.id, { now: NOW })).rejects.toThrow("stesso indirizzo email");
    expect(move.mock.calls[1]).toEqual([target.id, source.id, [fileId]]);
    expect(get(db, source.id).mergedIntoId).toBeNull();
    expect(db.select().from(mailDraft).where(eq(mailDraft.id, open)).get()!.status).toBe("bozza");
  });
  it("refuses itself, chains, merged sources and unsuitable tickets", async () => {
    const db = ticketDb();
    const a = make(db);
    const b = make(db);
    const c = make(db);
    await expect(mergeTickets(db, op1, a.id, a.id)).rejects.toThrow("a se stessa");
    await expect(mergeTickets(db, op1, a.id, "T-9999")).rejects.toThrow("Richiesta non trovata");
    await mergeTickets(db, op1, a.id, b.id, { now: NOW });
    await expect(mergeTickets(db, op1, c.id, a.id)).rejects.toThrow("unita a un'altra"); // a was merged into b
    await expect(mergeTickets(db, op1, a.id, c.id)).rejects.toThrow("già stata unita");
    const closed = make(db);
    setStatus(db, closed.id, "chiuso", { kind: "staff", userId: "op1" }, { now: NOW });
    await expect(mergeTickets(db, op1, c.id, closed.id)).rejects.toThrow("ancora aperta");
    const spam = make(db);
    markSpam(db, op1, spam.id, {}, { now: NOW });
    await expect(mergeTickets(db, op1, c.id, spam.id)).rejects.toThrow("spam");
    await expect(mergeTickets(db, op1, spam.id, c.id)).rejects.toThrow("spam");
    expect(get(db, c.id).mergedIntoId).toBeNull();
  });
  it("flattens earlier merges and keeps the latest times", async () => {
    const db = ticketDb();
    const a = make(db);
    const b = make(db);
    const c = make(db);
    await mergeTickets(db, op1, a.id, b.id, { now: NOW });
    db.update(ticket).set({ lastCustomerAt: later(5 * H), firstResponseAt: later(H) }).where(eq(ticket.id, b.id)).run();
    await mergeTickets(db, op1, b.id, c.id, { now: later(6 * H) });
    expect(get(db, a.id).mergedIntoId).toBe(c.id);
    expect(get(db, b.id).mergedIntoId).toBe(c.id);
    expect(get(db, c.id).lastCustomerAt).toEqual(later(5 * H));
    expect(get(db, c.id).firstResponseAt).toEqual(later(H));
  });
  it("points the duplicate warning at the target", async () => {
    const db = ticketDb();
    const first = make(db);
    const second = make(db); // flagged as a duplicate of `first`
    expect(second.possibleDuplicateOfId).toBe(first.id);
    await mergeTickets(db, op1, first.id, second.id, { now: NOW });
    expect(get(db, second.id).possibleDuplicateOfId).toBeNull();
  });
});

describe("unconfirmed tickets (double opt-in, K2)", () => {
  it("are not openable nor changeable by staff", async () => {
    const db = ticketDb();
    const t = make(db, { channel: "web", status: "da_confermare" });
    const other = make(db);
    expect(() => getTicketDetail(db, op1, t.id)).toThrow("Richiesta non trovata");
    expect(() => getTicketDetail(db, admin, t.id)).toThrow("Richiesta non trovata");
    expect(() => updateTicketFields(db, op1, t.id, { priority: 3 })).toThrow("Richiesta non trovata");
    expect(() => updateTicketFields(db, admin, t.id, { status: "nuovo" })).toThrow("conferma del cliente");
    expect(() => changeTicketStatus(db, op1, t.id, "nuovo")).toThrow("Richiesta non trovata");
    expect(() => addNote(db, op1, t.id, "ciao")).toThrow("Richiesta non trovata");
    expect(() => markSpam(db, op1, t.id)).toThrow("Richiesta non trovata");
    await expect(mergeTickets(db, op1, t.id, other.id)).rejects.toThrow("Richiesta non trovata");
    await expect(mergeTickets(db, op1, other.id, t.id)).rejects.toThrow("Richiesta non trovata");
    expect(() => mergePreview(db, op1, other.id, t.id)).toThrow("Richiesta non trovata");
    expect(bulkUpdate(db, op1, [t.id], { kind: "stato", status: "nuovo" }).failed).toHaveLength(1);
    expect(get(db, t.id)).toMatchObject({ status: "da_confermare", priority: 1, confirmedAt: null });
    expect(db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, t.id)).all()).toHaveLength(1);
  });
  it("cannot be activated through spam and «non spam»", () => {
    const db = ticketDb();
    const t = make(db, { channel: "web", status: "da_confermare" });
    expect(markSpam(db, admin, t.id).status).toBe("spam");
    expect(notSpam(db, admin, t.id, { now: later(H) }).status).toBe("da_confermare");
  });
});

describe("spam", () => {
  it("refuses spam and «non spam» on a merged ticket, in bulk too (K12)", async () => {
    const db = ticketDb();
    const a = make(db);
    const b = make(db);
    await mergeTickets(db, op1, a.id, b.id, { now: NOW });
    expect(() => markSpam(db, op1, a.id)).toThrow(`Richiesta unita a T-${b.number}`);
    expect(() => notSpam(db, op1, a.id)).toThrow(`Richiesta unita a T-${b.number}`);
    const r = bulkUpdate(db, op1, [a.id], { kind: "spam" });
    expect(r.done).toEqual([]);
    expect(r.failed).toEqual([{ id: a.id, error: `Richiesta unita a T-${b.number}: lavora su quella` }]);
    expect(get(db, a.id).status).toBe("chiuso");
  });
  it("marks and unmarks spam", () => {
    const db = ticketDb();
    const t = make(db);
    expect(markSpam(db, op1, t.id, {}, { now: NOW }).status).toBe("spam");
    expect(markSpam(db, op1, t.id).status).toBe("spam"); // again: nothing happens
    expect(events(db, t.id)).toContain("spam");
    expect(db.select().from(ticketBlock).all()).toHaveLength(0);
    expect(notSpam(db, op1, t.id, { now: later(H) }).status).toBe("nuovo");
    expect(events(db, t.id)).toContain("non_spam");
    expect(() => notSpam(db, op1, t.id)).toThrow("non è spam");
  });
  it("blocks the sender: the address for staff, the domain for administrators only", () => {
    const db = ticketDb();
    const t = make(db, { requesterEmail: "venditore@truffa.example.net" });
    markSpam(db, op1, t.id, { block: "email" }, { now: NOW });
    expect(db.select().from(ticketBlock).all()).toMatchObject([{ kind: "email", value: "venditore@truffa.example.net", createdById: "op1" }]);
    const u = make(db, { requesterEmail: "altro@truffa.example.net" });
    expect(() => markSpam(db, op1, u.id, { block: "dominio" })).toThrow("amministratore");
    expect(get(db, u.id).status).toBe("nuovo");
    markSpam(db, admin, u.id, { block: "dominio" }, { now: NOW });
    expect(db.select().from(ticketBlock).all().map((b) => [b.kind, b.value])).toEqual([["email", "venditore@truffa.example.net"], ["dominio", "truffa.example.net"]]);
    // again: the unique index keeps one row
    markSpam(db, admin, u.id, { block: "dominio" });
    expect(db.select().from(ticketBlock).all()).toHaveLength(2);
  });
  it("never blocks a public mail provider's domain nor a mailbox of the CRM", () => {
    const db = ticketDb();
    const g = make(db, { requesterEmail: "tizio@gmail.com" });
    expect(() => markSpam(db, admin, g.id, { block: "dominio" })).toThrow("non si può bloccare");
    expect(get(db, g.id).status).toBe("nuovo");
    expect(markSpam(db, admin, g.id, { block: "email" }).status).toBe("spam");
    const own = make(db, { requesterEmail: "supporto@example.com" });
    expect(() => markSpam(db, admin, own.id, { block: "dominio" })).toThrow("non si può bloccare");
    expect(() => markSpam(db, admin, own.id, { block: "email" })).toThrow("casella del CRM");
    expect(() => markSpam(db, admin, own.id, { block: "boh" as never })).toThrow("non valido");
  });
});

describe("bulk", () => {
  it("applies an action to each ticket on its own and reports the failures", () => {
    const db = ticketDb();
    const a = make(db);
    const b = make(db);
    const done = make(db);
    setStatus(db, done.id, "spam", { kind: "staff", userId: "op1" }, { now: NOW });
    const res = bulkUpdate(db, op1, [a.id, b.id, "nope", done.id, a.id], { kind: "assegna", userId: "op2" }, { now: NOW });
    expect(res.done).toEqual([a.id, b.id, done.id]);
    expect(res.failed).toEqual([{ id: "nope", error: "Richiesta non trovata" }]);
    expect(res.notices).toHaveLength(3);
    expect(get(db, a.id)).toMatchObject({ assigneeId: "op2", status: "in_lavorazione" });

    expect(bulkUpdate(db, op1, [a.id, b.id], { kind: "stato", status: "risolto" }, { now: NOW }).done).toHaveLength(2);
    // a resolved ticket cannot go back to «in attesa del cliente»; spam can only go to «nuovo»
    const bad = bulkUpdate(db, op1, [b.id, done.id], { kind: "stato", status: "in_attesa_cliente" }, { now: NOW });
    expect(bad.failed.map((f) => f.id)).toEqual([b.id, done.id]);
    expect(bad.failed[0].error).toBe("Questo cambio di stato non è consentito");
    expect(get(db, b.id).status).toBe("risolto");

    expect(bulkUpdate(db, op1, [a.id], { kind: "spam" }, { now: NOW }).done).toEqual([a.id]);
    expect(get(db, a.id).status).toBe("spam");
    expect(bulkUpdate(db, op1, [b.id], { kind: "assegna", userId: "outsider" }).failed[0].error).toMatch(/non ha accesso/);
    expect(() => bulkUpdate(db, op1, [], { kind: "spam" })).toThrow("almeno una");
    expect(() => bulkUpdate(db, op1, Array.from({ length: 201 }, (_, i) => `x${i}`), { kind: "spam" })).toThrow("Al massimo 200");
    expect(() => bulkUpdate(db, outsider, [b.id], { kind: "spam" })).toThrow("Non hai accesso");
  });
});

describe("badge, today, search", () => {
  it("counts new unassigned tickets and my tickets waiting for a reply", () => {
    const db = ticketDb();
    const a = make(db);
    make(db);
    expect(badgeCount(db, op1)).toBe(2);
    assignTicket(db, a.id, "op2", { kind: "staff", userId: "op2" }, { now: NOW });
    expect(badgeCount(db, op1)).toBe(1);
    expect(badgeCount(db, op2)).toBe(2);
    setStatus(db, a.id, "spam", { kind: "staff", userId: "op2" }, { now: NOW });
    expect(badgeCount(db, op2)).toBe(1);
  });
  it("builds the cards of Oggi", () => {
    const db = ticketDb();
    const mine = make(db, { subject: "Mia" });
    assignTicket(db, mine.id, "op1", { kind: "staff", userId: "op1" }, { now: NOW });
    make(db, { subject: "Libera" });
    make(db, { subject: "In ritardo" }, later(-96 * H));
    const t = todayTickets(db, op1, { now: NOW });
    expect(t.mine.map((r) => r.subject)).toEqual(["Mia"]);
    expect(t.unassigned.map((r) => r.subject).sort()).toEqual(["In ritardo", "Libera"]);
    expect(t.atRisk.map((r) => r.subject)).toContain("In ritardo");
    expect(t.counts).toMatchObject({ mine: 1, unassigned: 2 });
    expect(todayTickets(db, op2, { now: NOW }).mine).toEqual([]);
  });
  it("finds tickets for the global search and leaves out spam, unconfirmed and merged", async () => {
    const db = ticketDb();
    const a = make(db, { subject: "Backup del sito" });
    make(db, { subject: "Backup spam" });
    const spam = make(db, { subject: "Backup offerta" });
    markSpam(db, op1, spam.id, {}, { now: NOW });
    make(db, { subject: "Backup in attesa", channel: "web", status: "da_confermare" });
    const dup = make(db, { subject: "Backup duplicato" });
    await mergeTickets(db, op1, dup.id, a.id, { now: NOW });
    expect(searchTickets(db, op1, "backup").map((h) => h.subject).sort()).toEqual(["Backup del sito", "Backup spam"]);
    expect(searchTickets(db, op1, `T-${a.number}`)).toMatchObject([{ id: a.id, code: `T-${a.number}`, subject: "Backup del sito" }]);
    expect(searchTickets(db, op1, "b")).toEqual([]);
    expect(searchTickets(db, op1, "%")).toEqual([]);
  });
});

describe("canned responses and blocks (administrators)", () => {
  it("lets every staff member read the canned responses but only administrators change them", () => {
    const db = ticketDb();
    const a = createCanned(db, admin, { title: "Saluto", body: "Buongiorno {{nome}}", category: null }, { now: NOW });
    const b = createCanned(db, admin, { title: "Dominio", body: "Il dominio {{oggetto}}", category: "dominio_hosting" }, { now: NOW });
    expect(listCanned(db, op1).map((c) => c.title)).toEqual(["Saluto", "Dominio"]);
    expect(() => listCanned(db, outsider)).toThrow("Non hai accesso");
    for (const call of [
      () => createCanned(db, op1, { title: "x", body: "y" }),
      () => updateCanned(db, op1, a.id, { title: "x", body: "y" }),
      () => deleteCanned(db, op1, a.id),
      () => reorderCanned(db, op1, [b.id, a.id]),
      () => listBlocks(db, op1),
      () => addBlock(db, op1, { kind: "email", value: "x@example.com" }),
      () => removeBlock(db, op1, "x"),
    ]) {
      expect(call).toThrow("riservata agli amministratori");
    }
    reorderCanned(db, admin, [b.id, a.id]);
    expect(listCanned(db, op1).map((c) => c.title)).toEqual(["Dominio", "Saluto"]);
    expect(updateCanned(db, admin, a.id, { title: "Saluto 2", body: "Ciao", category: "sito" }, { now: later(H) })).toMatchObject({ title: "Saluto 2", category: "sito" });
    expect(() => updateCanned(db, admin, "nope", { title: "x", body: "y" })).toThrow("non trovata");
    expect(() => reorderCanned(db, admin, [a.id, "nope"])).toThrow("Elenco non valido");
    expect(() => createCanned(db, admin, { title: "", body: "y" })).toThrow();
    expect(() => createCanned(db, admin, { title: "x", body: "y".repeat(5001) })).toThrow();
    deleteCanned(db, admin, b.id);
    expect(listCanned(db, admin).map((c) => c.title)).toEqual(["Saluto 2"]);
  });
  it("adds and removes blocked senders, normalized, without duplicates", () => {
    const db = ticketDb();
    const e = addBlock(db, admin, { kind: "email", value: " Spam@Truffa.Example.NET ", note: "  insistente " }, { now: NOW });
    expect(e).toMatchObject({ kind: "email", value: "spam@truffa.example.net", note: "insistente", createdById: "admin" });
    expect(addBlock(db, admin, { kind: "dominio", value: "https://www.Truffa.example.net/x" }).value).toBe("truffa.example.net");
    expect(() => addBlock(db, admin, { kind: "email", value: "spam@truffa.example.net" })).toThrow("Già bloccato");
    expect(() => addBlock(db, admin, { kind: "email", value: "non-un-indirizzo" })).toThrow();
    expect(() => addBlock(db, admin, { kind: "dominio", value: "gmail.com" })).toThrow("non si può bloccare");
    expect(listBlocks(db, admin)).toHaveLength(2);
    removeBlock(db, admin, e.id);
    expect(listBlocks(db, admin).map((b) => b.kind)).toEqual(["dominio"]);
  });
});

describe("uploads lookup", () => {
  it("serves only files listed in a message of that ticket", () => {
    const db = ticketDb();
    const file = randomUUID();
    const t = make(db, { attachments: [{ id: file, filename: "a.pdf", mime: "application/pdf", size: 10 }] });
    const other = make(db);
    expect(findTicketUpload(db, op1, t.id, file)).toMatchObject({ id: file, filename: "a.pdf" });
    expect(findTicketUpload(db, op1, t.id, file.toUpperCase())).toMatchObject({ id: file });
    expect(findTicketUpload(db, op1, other.id, file)).toBeNull();
    expect(findTicketUpload(db, op1, t.id, randomUUID())).toBeNull();
    expect(findTicketUpload(db, op1, t.id, "../etc/passwd")).toBeNull();
    expect(findTicketUpload(db, op1, "T-1000", file)).toBeNull();
  });
});

describe("never-confirmed web requests marked as spam (G2 #5, #8, M6)", () => {
  const spamWeb = (db: Db, createdAt = NOW) => {
    const t = make(db, { channel: "web", status: "da_confermare" }, createdAt);
    markSpam(db, admin, t.id, {}, { now: createdAt });
    return t;
  };
  it("is hidden from operators and shown to administrators without the portal token", () => {
    const db = ticketDb();
    const t = spamWeb(db);
    expect(() => getTicketDetail(db, op1, t.id)).toThrow("Richiesta non trovata");
    const d = getTicketDetail(db, admin, t.id);
    expect(d.restricted).toBe(true);
    expect(d.ticket.publicToken).toBe("");
    expect(getTicketDetail(db, admin, make(db).id).restricted).toBe(false);
  });
  it("is left out of the spam view and its counter for operators", () => {
    const db = ticketDb();
    const t = spamWeb(db);
    const normal = make(db);
    markSpam(db, op1, normal.id);
    expect(codes(db, filter("spam"), admin)).toHaveLength(2);
    expect(codes(db, filter("spam"), op1)).toEqual([`T-${normal.number}`]);
    expect(listTickets(db, op1, filter("spam"), 1, { now: NOW }).counts.spam).toBe(1);
    expect(listTickets(db, admin, filter("spam"), 1, { now: NOW }).counts.spam).toBe(2);
    expect(t.id).toBeTruthy();
  });
  it("cannot be edited nor activated by operators with «non spam»", () => {
    const db = ticketDb();
    const t = spamWeb(db);
    expect(() => notSpam(db, op1, t.id)).toThrow("Richiesta non trovata");
    expect(() => updateTicketFields(db, admin, t.id, { priority: 3 })).toThrow("conferma del cliente");
    expect(get(db, t.id).status).toBe("spam");
    expect(notSpam(db, admin, t.id, { now: later(H) }).status).toBe("da_confermare");
  });
  it("refuses «non spam» once the cleanup would delete it (older than 48 hours)", () => {
    const db = ticketDb();
    const t = spamWeb(db);
    expect(() => notSpam(db, admin, t.id, { now: later(49 * H) })).toThrow("Richiesta mai confermata dal cliente e scaduta: non si può ripristinare");
    expect(get(db, t.id).status).toBe("spam");
    expect(notSpam(db, admin, t.id, { now: later(47 * H) }).status).toBe("da_confermare");
  });
  it("does not affect an old confirmed ticket or an email one", () => {
    const db = ticketDb();
    const t = make(db);
    markSpam(db, op1, t.id);
    expect(notSpam(db, op1, t.id, { now: later(100 * H) }).status).toBe("nuovo");
  });
});

describe("merge: drafts, preview and rechecks (G2 #6 #7 #9)", () => {
  const draft = (db: Db, ticketId: string, status: string) => {
    const id = randomUUID();
    db.insert(mailDraft).values({ id, accountId: "sup", kind: "nuova", status, ticketId, createdAt: NOW, updatedAt: NOW } as typeof mailDraft.$inferInsert).run();
    return id;
  };
  it("asks to wait when the source has a reply being sent or scheduled, even if the target has an open draft", async () => {
    for (const status of ["programmata", "in_invio"]) {
      const db = ticketDb();
      const source = make(db);
      const target = make(db);
      draft(db, target.id, "da_approvare"); // the automatic AI draft
      draft(db, source.id, status);
      await expect(mergeTickets(db, op1, source.id, target.id, { now: NOW })).rejects.toThrow("Attendi l'invio della risposta in corso prima di unire");
      expect(get(db, source.id).mergedIntoId).toBeNull();
      expect(db.select().from(mailDraft).where(eq(mailDraft.ticketId, source.id)).all()).toHaveLength(1);
    }
  });
  it("merges when the source only has a sent reply and an editable draft, with an open draft on the target", async () => {
    const db = ticketDb();
    const source = make(db);
    const target = make(db);
    const open = draft(db, target.id, "da_approvare");
    draft(db, source.id, "inviata");
    await mergeTickets(db, op1, source.id, target.id, { now: NOW });
    expect(db.select().from(mailDraft).where(eq(mailDraft.id, open)).get()?.ticketId).toBe(target.id);
  });
  it("turns a violation of the open-draft index inside the transaction into a clear error and restores the files", async () => {
    const db = ticketDb();
    const source = make(db);
    const target = make(db);
    draft(db, target.id, "da_approvare");
    // a reply starts being sent right after the first check, before the transaction
    const moveSpy = vi.mocked(files.moveTicketUploads);
    moveSpy.mockImplementationOnce(async () => {
      draft(db, source.id, "in_invio");
      return [];
    });
    await expect(mergeTickets(db, op1, source.id, target.id, { now: NOW })).rejects.toThrow("Attendi l'invio della risposta");
    expect(get(db, source.id).mergedIntoId).toBeNull();
  });
  it("rechecks every condition inside the transaction and puts the files back", async () => {
    const db = ticketDb();
    const fileId = randomUUID();
    const source = make(db, { attachments: [{ id: fileId, filename: "a.png", mime: "image/png", size: 3 }] });
    const target = make(db);
    const other = make(db);
    await mkdir(path.dirname(ticketUploadPath(source.id, fileId)), { recursive: true });
    await writeFile(ticketUploadPath(source.id, fileId), "abc");
    // while the files move, another merge sends the source elsewhere and the target becomes spam
    vi.mocked(files.moveTicketUploads).mockImplementationOnce(async (from, to, ids) => {
      db.update(ticket).set({ mergedIntoId: other.id }).where(eq(ticket.id, source.id)).run();
      return (await vi.importActual<typeof import("@/server/tickets/files")>("@/server/tickets/files")).moveTicketUploads(from, to, ids);
    });
    await expect(mergeTickets(db, op1, source.id, target.id, { now: NOW })).rejects.toThrow("già stata unita");
    expect(existsSync(ticketUploadPath(source.id, fileId))).toBe(true);
    expect(get(db, source.id).mergedIntoId).toBe(other.id);
    expect(db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, target.id)).all()).toHaveLength(1);
  });
  it("rechecks the status of the target inside the transaction", async () => {
    const db = ticketDb();
    const source = make(db);
    const target = make(db);
    vi.mocked(files.moveTicketUploads).mockImplementationOnce(async () => {
      db.update(ticket).set({ status: "spam" }).where(eq(ticket.id, target.id)).run();
      return [];
    });
    await expect(mergeTickets(db, op1, source.id, target.id, { now: NOW })).rejects.toThrow("Non si possono unire richieste spam");
    expect(get(db, source.id).mergedIntoId).toBeNull();
  });
  it("mergePreview applies the checks of the source: confirmed, not merged", async () => {
    const db = ticketDb();
    const unconfirmed = make(db, { channel: "web", status: "da_confermare" });
    const a = make(db);
    const b = make(db);
    const c = make(db);
    expect(() => mergePreview(db, op1, unconfirmed.id, c.id)).toThrow("Richiesta non trovata");
    expect(mergePreview(db, op1, a.id, c.id).sameRequester).toBe(true);
    await mergeTickets(db, op1, a.id, b.id, { now: NOW });
    expect(() => mergePreview(db, op1, a.id, c.id)).toThrow("Richiesta non trovata");
    expect(() => mergePreview(db, outsider, b.id, c.id)).toThrow("Non hai accesso all'assistenza");
  });
});

describe("H: operators never learn that an unconfirmed request exists (C)", () => {
  it("markSpam on a never-confirmed web ticket already spam: admin only, operators get «non trovata»", () => {
    const db = ticketDb();
    const t = make(db, { channel: "web", status: "da_confermare" });
    markSpam(db, admin, t.id, {}, { now: NOW });
    expect(get(db, t.id).status).toBe("spam");
    expect(() => markSpam(db, op1, t.id, { block: "email" })).toThrow("Richiesta non trovata");
    expect(db.select().from(ticketBlock).all()).toHaveLength(0);
    expect(() => markSpam(db, admin, t.id, { block: "email" }, { now: NOW })).not.toThrow();
    expect(db.select().from(ticketBlock).all()).toHaveLength(1);
  });

  it("every staff path says «non trovata» to operators; administrators are told why", async () => {
    const db = ticketDb();
    const t = make(db, { channel: "web", status: "da_confermare" });
    const other = make(db);
    const gone = "Richiesta non trovata";
    expect(() => updateTicketFields(db, op1, t.id, { priority: 3 })).toThrow(gone);
    expect(() => addNote(db, op1, t.id, "x")).toThrow(gone);
    expect(() => mergePreview(db, op1, other.id, t.id)).toThrow(gone);
    expect(() => mergePreview(db, op1, t.id, other.id)).toThrow(gone);
    await expect(mergeTickets(db, op1, other.id, t.id)).rejects.toThrow(gone);
    await expect(mergeTickets(db, op1, t.id, other.id)).rejects.toThrow(gone);
    expect(() => updateTicketFields(db, admin, t.id, { priority: 3 })).toThrow("conferma del cliente");
  });
});

describe("H: concurrent merges on the same ticket (M9)", () => {
  it("a second merge touching a ticket being merged is refused; the lock is released afterwards", async () => {
    const db = ticketDb();
    const a = make(db);
    const b = make(db);
    const c = make(db);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.mocked(files.moveTicketUploads).mockImplementationOnce(async () => {
      await gate;
      return [];
    });
    const first = mergeTickets(db, op1, a.id, b.id, { now: NOW });
    await expect(mergeTickets(db, op1, c.id, b.id, { now: NOW })).rejects.toThrow("Unione già in corso su questa richiesta");
    await expect(mergeTickets(db, op1, a.id, c.id, { now: NOW })).rejects.toThrow("Unione già in corso su questa richiesta");
    release();
    await first;
    expect(get(db, a.id).mergedIntoId).toBe(b.id);
    await mergeTickets(db, op1, c.id, b.id, { now: NOW });
    expect(get(db, c.id).mergedIntoId).toBe(b.id);
  });

  it("the lock is released when a merge fails", async () => {
    const db = ticketDb();
    const a = make(db);
    const b = make(db);
    vi.mocked(files.moveTicketUploads).mockRejectedValueOnce(new Error("disco"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(mergeTickets(db, op1, a.id, b.id, { now: NOW })).rejects.toThrow("spostare gli allegati");
    err.mockRestore();
    await mergeTickets(db, op1, a.id, b.id, { now: NOW });
    expect(get(db, a.id).mergedIntoId).toBe(b.id);
  });
});
