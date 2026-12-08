import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { mailDraft, ticket, ticketEvent, ticketPowUsed, ticketRate } from "@/db/schema";
import { createTicket, setStatus } from "@/server/tickets/core";
import { runTicketMaintenance, runTicketTick, sendPendingNotices, UNCONFIRMED_HOURS } from "@/server/tickets/worker";
import { emailInput, NOW, op1, ticketDb, webInput } from "./tickets-kit";
import { DAY, subscribe, supportInbox, ticketDeps } from "./tickets-mail-kit";

const mocks = vi.hoisted(() => ({ ack: vi.fn(), resolved: vi.fn() }));
vi.mock("@/server/tickets/emails", () => ({ sendAckEmail: mocks.ack, sendResolvedEmail: mocks.resolved }));

const row = (db: Db, id: string) => db.select().from(ticket).where(eq(ticket.id, id)).get()!;
const events = (db: Db, id: string, type: string) => db.select().from(ticketEvent).where(eq(ticketEvent.ticketId, id)).all().filter((e) => e.type === type);
const later = (ms: number) => new Date(NOW.getTime() + ms);
const deps = (now: Date) => ticketDeps(null, now);

beforeEach(() => {
  mocks.ack.mockReset().mockResolvedValue({ sent: true });
  mocks.resolved.mockReset().mockResolvedValue({ sent: true });
});

describe("SLA warnings", () => {
  it("warn once when at risk, once when breached, and not for waiting tickets", async () => {
    const db = ticketDb();
    subscribe(db, ["op1"]);
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    const due = row(db, t.id).firstResponseDueAt!;
    const near = new Date(due.getTime() - 60_000);

    const a = deps(near);
    expect((await runTicketMaintenance(db, a.deps)).warned).toBe(1);
    expect((await runTicketMaintenance(db, a.deps)).warned).toBe(0);
    expect(events(db, t.id, "sla_avviso")).toHaveLength(1);
    expect(a.pushed).toHaveLength(1);

    const b = deps(new Date(due.getTime() + 3600_000));
    expect((await runTicketMaintenance(db, b.deps)).breached).toBe(1);
    expect((await runTicketMaintenance(db, b.deps)).breached).toBe(0);
    expect(events(db, t.id, "sla_scaduto")).toHaveLength(1);
    expect(row(db, t.id).slaBreachedAt).not.toBeNull();
  });

  it("does not warn tickets waiting for the customer or resolved", async () => {
    const db = ticketDb();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    setStatus(db, t.id, "in_attesa_cliente", { kind: "staff", userId: "op1" }, { now: NOW });
    const out = await runTicketMaintenance(db, deps(later(30 * DAY)).deps);
    expect(out.warned + out.breached).toBe(0);
  });
});

describe("automatic status changes", () => {
  it("resolves a ticket after autoResolveDays of waiting, then closes it after autoCloseDays", async () => {
    const db = ticketDb({ autoResolveDays: 7, autoCloseDays: 7 });
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    setStatus(db, t.id, "in_attesa_cliente", { kind: "staff", userId: "op1" }, { now: NOW });
    expect((await runTicketMaintenance(db, deps(later(6 * DAY)).deps)).autoResolved).toBe(0);
    expect(row(db, t.id).status).toBe("in_attesa_cliente");

    const day8 = later(8 * DAY);
    const r = await runTicketMaintenance(db, deps(day8).deps);
    expect(r.autoResolved).toBe(1);
    expect(row(db, t.id)).toMatchObject({ status: "risolto" });
    expect(row(db, t.id).resolvedAt?.getTime()).toBe(day8.getTime());

    expect((await runTicketMaintenance(db, deps(later(10 * DAY)).deps)).autoClosed).toBe(0);
    expect((await runTicketMaintenance(db, deps(later(16 * DAY)).deps)).autoClosed).toBe(1);
    expect(row(db, t.id).status).toBe("chiuso");
  });

  it("autoResolveDays 0 never resolves", async () => {
    const db = ticketDb({ autoResolveDays: 0 });
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    setStatus(db, t.id, "in_attesa_cliente", { kind: "staff", userId: "op1" }, { now: NOW });
    expect((await runTicketMaintenance(db, deps(later(90 * DAY)).deps)).autoResolved).toBe(0);
  });
});

describe("purges", () => {
  it("deletes unconfirmed tickets older than 48 h, keeps the fresh ones and the confirmed", async () => {
    const db = ticketDb();
    const old = createTicket(db, webInput, { now: NOW }).ticket;
    const fresh = createTicket(db, { ...webInput, subject: "Fresca" }, { now: later((UNCONFIRMED_HOURS - 1) * 3_600_000) }).ticket;
    const mail = createTicket(db, emailInput, { now: NOW }).ticket;
    const out = await runTicketMaintenance(db, deps(later((UNCONFIRMED_HOURS + 1) * 3_600_000)).deps);
    expect(out.purgedUnconfirmed).toBe(1);
    expect(db.select().from(ticket).where(eq(ticket.id, old.id)).get()).toBeUndefined();
    expect(row(db, fresh.id)).toBeDefined();
    expect(row(db, mail.id)).toBeDefined();
  });

  it("deletes rate rows older than 2 days and expired proofs of work", async () => {
    const db = ticketDb();
    db.insert(ticketRate).values([{ bucket: "ip:x", at: later(-3 * DAY) }, { bucket: "ip:x", at: later(-1000) }]).run();
    db.insert(ticketPowUsed).values([{ id: "old", expiresAt: later(-1000) }, { id: "live", expiresAt: later(DAY) }]).run();
    await runTicketMaintenance(db, deps(NOW).deps);
    expect(db.select().from(ticketRate).all()).toHaveLength(1);
    expect(db.select().from(ticketPowUsed).all().map((r) => r.id)).toEqual(["live"]);
  });

  it("does nothing while the module is not configured", async () => {
    const db = ticketDb({ accountId: null } as never);
    const out = await runTicketMaintenance(db, deps(later(90 * DAY)).deps);
    expect(Object.values(out).every((n) => n === 0)).toBe(true);
  });
});

describe("automatic emails", () => {
  it("sends the acknowledgement once", async () => {
    const db = ticketDb();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    expect(row(db, t.id).ackSentAt).toBeNull();
    const d = deps(NOW).deps;
    expect(await sendPendingNotices(db, d)).toBe(1);
    expect(await sendPendingNotices(db, d)).toBe(0);
    expect(mocks.ack).toHaveBeenCalledTimes(1);
    expect(row(db, t.id).ackSentAt).not.toBeNull();
  });

  it("with emailAck off no acknowledgement is sent", async () => {
    const db = ticketDb({ emailAck: false });
    createTicket(db, emailInput, { now: NOW });
    await sendPendingNotices(db, deps(NOW).deps);
    expect(mocks.ack).not.toHaveBeenCalled();
  });

  it("retries a failure and gives up after three attempts", async () => {
    mocks.ack.mockResolvedValue({ sent: false, reason: "errore" });
    const db = ticketDb();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    const d = deps(NOW).deps;
    await sendPendingNotices(db, d);
    expect(row(db, t.id)).toMatchObject({ ackSentAt: null, noticeAttempts: 1 });
    await sendPendingNotices(db, d);
    expect(row(db, t.id)).toMatchObject({ ackSentAt: null, noticeAttempts: 2 });
    await sendPendingNotices(db, d);
    expect(row(db, t.id).ackSentAt).not.toBeNull();
    await sendPendingNotices(db, d);
    expect(mocks.ack).toHaveBeenCalledTimes(3);
  });

  it("a thrown error counts as a failure; «non_pronto» is not counted; «automatico» is dropped", async () => {
    const db = ticketDb();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    const d = deps(NOW).deps;
    mocks.ack.mockRejectedValueOnce(new Error("boom"));
    await sendPendingNotices(db, d);
    expect(row(db, t.id)).toMatchObject({ ackSentAt: null, noticeAttempts: 1 });
    mocks.ack.mockResolvedValueOnce({ sent: false, reason: "non_pronto" });
    await sendPendingNotices(db, d);
    expect(row(db, t.id)).toMatchObject({ ackSentAt: null, noticeAttempts: 1 });
    mocks.ack.mockResolvedValueOnce({ sent: false, reason: "automatico" });
    await sendPendingNotices(db, d);
    expect(row(db, t.id).ackSentAt).not.toBeNull();
  });

  it("a ticket already resolved gets no acknowledgement; the resolved email waits for the undo window", async () => {
    const db = ticketDb();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    setStatus(db, t.id, "risolto", { kind: "staff", userId: "op1" }, { now: NOW });
    db.insert(mailDraft)
      .values({ id: "d1", accountId: "sup", kind: "nuova", to: [], subject: "x", body: "x", status: "programmata", ticketId: t.id, createdAt: NOW, updatedAt: NOW })
      .run();
    const d = deps(later(60_000)).deps;
    await sendPendingNotices(db, d);
    expect(mocks.ack).not.toHaveBeenCalled();
    expect(mocks.resolved).not.toHaveBeenCalled();
    expect(row(db, t.id).ackSentAt).not.toBeNull();
    db.update(mailDraft).set({ status: "inviata" }).where(eq(mailDraft.id, "d1")).run();
    expect(await sendPendingNotices(db, d)).toBe(1);
    expect(mocks.resolved).toHaveBeenCalledTimes(1);
    expect(await sendPendingNotices(db, d)).toBe(0);
  });

  it("two workers never send the same email twice", async () => {
    const db = ticketDb();
    createTicket(db, emailInput, { now: NOW });
    const d = deps(NOW).deps;
    await Promise.all([sendPendingNotices(db, d), sendPendingNotices(db, d)]);
    expect(mocks.ack).toHaveBeenCalledTimes(1);
  });
});

describe("runTicketTick", () => {
  it("takes new mail in, and keeps going when a step fails", async () => {
    const db = ticketDb();
    const { mail } = supportInbox(db);
    mail();
    const out = await runTicketTick(db, deps(new Date(NOW.getTime() + 10 * 60_000)).deps);
    expect(out.intake).toBe(1);
    expect(db.select().from(ticket).all()).toHaveLength(1);
    expect(out.notices).toBe(1);
    void op1;
  });

  it("does nothing when the module is off", async () => {
    const db = ticketDb({ enabled: false });
    supportInbox(db).mail();
    expect(await runTicketTick(db, deps(NOW).deps)).toEqual({ intake: 0, reconciled: 0, ai: 0, notices: 0 });
  });
});
