import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { customer, domainName, mailAccount, pushSubscription, setting, ticket, ticketEvent, ticketMessage } from "@/db/schema";
import { romeToUtc } from "@/domain/rome-time";
import { addBusinessMs, businessMsBetween, slaDueDates } from "@/domain/tickets/sla";
import type { TicketEventType } from "@/domain/tickets/types";
import { getSettings, updateSettings } from "@/server/settings";
import {
  activationNotices,
  addCustomerMessage,
  assertTicketStaff,
  assignTicket,
  canUseTickets,
  confirmTicket,
  createTicket,
  findTicket,
  isTicketToken,
  newPublicToken,
  notifyTicket,
  recordEvent,
  resolveMerged,
  setCategory,
  setPriority,
  setStatus,
  ticketConfig,
  ticketStaffIds,
} from "@/server/tickets/core";
import { admin, emailInput, NOW, op1, op2, outsider, ticketDb, webInput } from "./tickets-kit";

const at = (key: string, time: string) => romeToUtc(key, time);
const H = 3_600_000;
const D = 86_400_000;
const later = (ms: number) => new Date(NOW.getTime() + ms);
const staff = (userId = "op1") => ({ kind: "staff" as const, userId });
const events = (db: Db, id: string): TicketEventType[] =>
  db.select().from(ticketEvent).where(eq(ticketEvent.ticketId, id)).all().sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((e) => e.type);
const get = (db: Db, id: string) => db.select().from(ticket).where(eq(ticket.id, id)).get()!;

describe("access and config", () => {
  it("is ready only when enabled, with an existing enabled mailbox", () => {
    const db = ticketDb();
    expect(ticketConfig(db).ready).toBe(true);
    expect(ticketConfig(db).account).toMatchObject({ id: "sup", email: "supporto@example.com" });
    expect(Object.keys(ticketConfig(db).account!)).not.toContain("passwordEnc");
    updateSettings(db, { tickets: { enabled: false } });
    expect(ticketConfig(db).ready).toBe(false);
    updateSettings(db, { tickets: { enabled: true } });
    updateSettings(db, { tickets: { accountId: null } });
    expect(ticketConfig(db)).toMatchObject({ ready: false, account: null });
    updateSettings(db, { tickets: { accountId: "sup" } });
    db.update(mailAccount).set({ enabled: false }).run();
    expect(ticketConfig(db)).toMatchObject({ ready: false });
  });
  it("lets in administrators and operators with access to the support mailbox", () => {
    const db = ticketDb();
    expect(canUseTickets(db, admin)).toBe(true);
    expect(canUseTickets(db, op1)).toBe(true);
    expect(canUseTickets(db, outsider)).toBe(false);
    expect(() => assertTicketStaff(db, outsider)).toThrow("Non hai accesso all'assistenza");
    expect(() => assertTicketStaff(db, op2)).not.toThrow();
    updateSettings(db, { tickets: { accountId: null } });
    expect(canUseTickets(db, op1)).toBe(false);
    expect(ticketStaffIds(db)).toEqual([]);
  });
  it("notifies the people who follow the mailbox (administrators unless they opted out, not the banned)", () => {
    const db = ticketDb();
    expect(ticketStaffIds(db).sort()).toEqual(["admin", "op1", "op2"]);
  });
});

describe("tickets settings", () => {
  it("sets intakeSince by itself when the intake is turned on or the mailbox changes", () => {
    const db = ticketDb();
    expect(getSettings(db).tickets.intakeSince).toBe(NOW.toISOString()); // enabled + account set by the kit
    const t1 = new Date("2026-12-10T08:00:00Z");
    updateSettings(db, { tickets: { emailAck: false } }, t1);
    expect(getSettings(db).tickets.intakeSince).toBe(NOW.toISOString()); // unrelated change
    updateSettings(db, { tickets: { emailIntake: false } }, t1);
    updateSettings(db, { tickets: { emailIntake: true } }, t1);
    expect(getSettings(db).tickets.intakeSince).toBe(t1.toISOString()); // turned on again
    const t2 = new Date("2026-12-11T08:00:00Z");
    updateSettings(db, { tickets: { accountId: "sup" } }, t2);
    expect(getSettings(db).tickets.intakeSince).toBe(t1.toISOString()); // same mailbox
  });
  it("ignores an intakeSince sent by the client", () => {
    const db = ticketDb();
    updateSettings(db, { tickets: { intakeSince: "2000-01-01T00:00:00.000Z", antiBot: "alta" } }, new Date("2026-12-12T08:00:00Z"));
    expect(getSettings(db).tickets.intakeSince).toBe(NOW.toISOString());
    expect(getSettings(db).tickets.antiBot).toBe("alta");
  });
  it("refuses unknown mailboxes, users and bad values; replaces the assignment map", () => {
    const db = ticketDb();
    expect(() => updateSettings(db, { tickets: { accountId: "nope" } })).toThrow("La casella di supporto non esiste");
    expect(() => updateSettings(db, { tickets: { assignment: { sito: "ghost" } } })).toThrow("Uno degli assegnatari non esiste");
    expect(() => updateSettings(db, { tickets: { reopenDays: 0 } })).toThrow();
    expect(() => updateSettings(db, { tickets: { bogus: 1 } as never })).toThrow();
    updateSettings(db, { tickets: { assignment: { sito: "op1", email: "op2" } } });
    expect(getSettings(db).tickets.assignment).toEqual({ sito: "op1", email: "op2" });
    updateSettings(db, { tickets: { assignment: { sito: "op2" } } });
    expect(getSettings(db).tickets.assignment).toEqual({ sito: "op2" });
    updateSettings(db, { tickets: { assignment: {} } });
    expect(getSettings(db).tickets.assignment).toEqual({});
  });
  it("merges the rest and keeps the defaults", () => {
    const db = ticketDb();
    updateSettings(db, { tickets: { sla: { firstResponseHours: [48, 16, 8, 2], resolutionHours: [120, 40, 16, 8], urgent24x7: false } } });
    expect(getSettings(db).tickets.sla.firstResponseHours).toEqual([48, 16, 8, 2]);
    expect(getSettings(db).tickets.businessHours).toEqual({ days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", holidays: true });
  });
});

describe("lookup and tokens", () => {
  it("finds by id or code and follows merges only on request", () => {
    const db = ticketDb();
    const a = createTicket(db, webInput, { now: NOW }).ticket;
    const b = createTicket(db, { ...webInput, subject: "Altro" }, { now: NOW }).ticket;
    expect(a.number).toBe(1000);
    expect(b.number).toBe(1001);
    expect(findTicket(db, "T-1000")?.id).toBe(a.id);
    expect(findTicket(db, "t-1001")?.id).toBe(b.id);
    expect(findTicket(db, a.id)?.id).toBe(a.id);
    expect(findTicket(db, "T-9999")).toBeNull();
    expect(findTicket(db, "nope")).toBeNull();
    db.update(ticket).set({ mergedIntoId: b.id }).where(eq(ticket.id, a.id)).run();
    expect(findTicket(db, "T-1000")?.mergedIntoId).toBe(b.id);
    expect(resolveMerged(db, get(db, a.id)).id).toBe(b.id);
  });
  it("gives up merge loops after 10 hops", () => {
    const db = ticketDb();
    const a = createTicket(db, webInput, { now: NOW }).ticket;
    const b = createTicket(db, webInput, { now: NOW }).ticket;
    db.update(ticket).set({ mergedIntoId: b.id }).where(eq(ticket.id, a.id)).run();
    db.update(ticket).set({ mergedIntoId: a.id }).where(eq(ticket.id, b.id)).run();
    expect([a.id, b.id]).toContain(resolveMerged(db, get(db, a.id)).id); // terminates
  });
  it("makes 43-character unguessable tokens", () => {
    const t = newPublicToken();
    expect(t).toHaveLength(43);
    expect(isTicketToken(t)).toBe(true);
    expect(newPublicToken()).not.toBe(t);
    for (const bad of ["", "x", t + "a", t.slice(1) + "!", t.slice(1) + " "]) expect(isTicketToken(bad)).toBe(false);
  });
});

describe("createTicket / confirmTicket", () => {
  it("creates a web ticket waiting for confirmation: no SLA, no AI, no notices", () => {
    const db = ticketDb();
    const { ticket: t, message } = createTicket(db, { ...webInput, domain: "example.com", requesterPhone: "123", blocking: false, category: "email" }, { now: NOW });
    expect(t).toMatchObject({
      number: 1000, status: "da_confermare", channel: "web", category: "email", categoryLocked: false, priority: 1, subject: "Il sito non si apre",
      requesterEmail: "cliente@example.com", requesterPhone: "123", domain: "example.com", confirmedAt: null, firstResponseDueAt: null,
      resolutionDueAt: null, aiStatus: "saltato", ackSentAt: null, lastCustomerAt: NOW, customerId: null,
    });
    expect(isTicketToken(t.publicToken)).toBe(true);
    expect(message).toMatchObject({ ticketId: t.id, kind: "cliente", source: "web", authorName: "Mario Rossi", body: webInput.body, attachments: [] });
    expect(events(db, t.id)).toEqual(["creato"]);
    expect(activationNotices(t)).toEqual([]);
  });
  it("lowercases the requester email and raises the priority of a blocking request", () => {
    const db = ticketDb();
    const t = createTicket(db, { ...webInput, requesterEmail: "Cliente@Example.COM", blocking: true }, { now: NOW }).ticket;
    expect(t.requesterEmail).toBe("cliente@example.com");
    expect(t).toMatchObject({ blocking: true, priority: 2 });
    expect(createTicket(db, { ...webInput, blocking: true, priority: 3 }, { now: NOW }).ticket.priority).toBe(3);
  });
  it("confirms once: confirmedAt, SLA from the confirmation, AI queue, event, notice", () => {
    const db = ticketDb();
    const created = createTicket(db, webInput, { now: NOW }).ticket;
    const confirmAt = later(2 * H); // Wednesday 12:00 Rome
    const t = confirmTicket(db, created.id, { now: confirmAt })!;
    expect(t).toMatchObject({ status: "nuovo", confirmedAt: confirmAt, aiStatus: "da_fare" });
    expect(t.firstResponseDueAt).toEqual(addBusinessMs(confirmAt, 8 * H, getSettings(db).tickets.businessHours));
    expect(t.firstResponseDueAt).toEqual(at("2026-12-03", "11:00"));
    expect(events(db, t.id)).toEqual(["creato", "confermato"]);
    expect(activationNotices(t)).toEqual([{ kind: "nuovo", ticketId: t.id }]);
    expect(confirmTicket(db, created.id, { now: confirmAt })).toBeNull(); // a second click
    expect(events(db, t.id)).toEqual(["creato", "confermato"]);
    expect(confirmTicket(db, "missing")).toBeNull();
  });
  it("skips the AI queue when triage is off", () => {
    const db = ticketDb({ aiTriage: false });
    expect(createTicket(db, emailInput, { now: NOW }).ticket.aiStatus).toBe("saltato");
  });
  it("activates an email ticket at once, from createdAt, without confirmedAt", () => {
    const db = ticketDb();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    expect(t).toMatchObject({ status: "nuovo", channel: "email", confirmedAt: null, aiStatus: "da_fare", ackSentAt: null });
    expect(t.firstResponseDueAt).toEqual(at("2026-12-02", "18:00")); // 10:00 + 8 business hours
    expect(events(db, t.id)).toEqual(["creato", "confermato"]);
    expect(activationNotices(t)).toHaveLength(1);
  });
  it("marks the acknowledgement as not due: skipAck, or email tickets with emailAck off", () => {
    expect(createTicket(ticketDb(), { ...emailInput, skipAck: true }, { now: NOW }).ticket.ackSentAt).toEqual(NOW);
    const off = ticketDb({ emailAck: false });
    expect(createTicket(off, emailInput, { now: NOW }).ticket.ackSentAt).toEqual(NOW);
    const web = createTicket(off, webInput, { now: NOW }).ticket;
    expect(confirmTicket(off, web.id, { now: NOW })?.ackSentAt).toBeNull(); // web: the receipt is always due
  });
  it("stores a Message-ID and mail link once", () => {
    const db = ticketDb();
    const t = createTicket(db, { ...emailInput, emailMessageId: "<a@example.com>", foreignSender: true }, { now: NOW });
    expect(t.message).toMatchObject({ emailMessageId: "<a@example.com>", foreignSender: true, source: "email" });
  });
  it("is atomic: a failure leaves nothing behind, and it nests in the caller's transaction", () => {
    const db = ticketDb();
    expect(() =>
      db.transaction((tx) => {
        createTicket(tx as unknown as Db, webInput, { now: NOW });
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(db.select().from(ticket).all()).toEqual([]);
    // the number sequence rolled back with it
    expect(createTicket(db, webInput, { now: NOW }).ticket.number).toBe(1000);
  });
  it("rolls back when the first message cannot be stored", () => {
    const db = ticketDb();
    createTicket(db, { ...emailInput, mailMessageId: null }, { now: NOW });
    expect(db.select().from(ticket).all()).toHaveLength(1);
    expect(() => createTicket(db, { ...emailInput, mailMessageId: "no-such-mail" }, { now: NOW })).toThrow();
    expect(db.select().from(ticket).all()).toHaveLength(1);
  });
});

describe("activation effects", () => {
  it("recognises the customer by email, by the domain of the email, and by the web domain field", () => {
    const db = ticketDb();
    db.insert(customer).values({ id: "c1", kind: "azienda", name: "Rossi Srl", email: "cliente@example.com", createdAt: NOW }).run();
    db.insert(customer).values({ id: "c2", kind: "azienda", name: "Verdi Srl", createdAt: NOW }).run();
    db.insert(domainName).values({ id: "d2", customerId: "c2", name: "verdi.example", createdById: "admin", createdAt: NOW, updatedAt: NOW } as never).run();
    const byEmail = createTicket(db, emailInput, { now: NOW }).ticket;
    expect(byEmail).toMatchObject({ customerId: "c1", customerMatch: "email" });
    const byMailDomain = createTicket(db, { ...emailInput, requesterEmail: "amministrazione@verdi.example", subject: "Altro" }, { now: NOW }).ticket;
    expect(byMailDomain).toMatchObject({ customerId: "c2", customerMatch: "dominio" });
    const byField = createTicket(db, { ...emailInput, requesterEmail: "privato@gmail.example", domain: "shop.verdi.example", subject: "Terzo" }, { now: NOW }).ticket;
    expect(byField).toMatchObject({ customerId: "c2", customerMatch: "dominio" });
    expect(createTicket(db, { ...emailInput, requesterEmail: "sconosciuto@nowhere.example", subject: "Quarto" }, { now: NOW }).ticket.customerId).toBeNull();
  });
  it("assigns by category, only to users with access to the mailbox", () => {
    const db = ticketDb({ assignment: { sito: "op1", email: "outsider", dominio_hosting: "gone", modifiche: "op1", amministrazione: "admin" } });
    // a user who disappeared after the rule was saved: written straight into the stored settings
    db.update(setting).set({ value: { ...getSettings(db).tickets, assignment: { ...getSettings(db).tickets.assignment, modifiche: "ghost" } } }).where(eq(setting.key, "tickets")).run();
    const cat = (category: "sito" | "email" | "dominio_hosting" | "modifiche" | "amministrazione" | "altro") =>
      createTicket(db, { ...emailInput, category, subject: `s ${category}` }, { now: NOW }).ticket;
    expect(cat("sito").assigneeId).toBe("op1");
    expect(cat("email").assigneeId).toBeNull(); // no access
    expect(cat("dominio_hosting").assigneeId).toBeNull(); // banned
    expect(cat("modifiche").assigneeId).toBeNull(); // unknown
    expect(cat("amministrazione").assigneeId).toBe("admin");
    expect(cat("altro").assigneeId).toBeNull();
    expect(cat("sito").status).toBe("nuovo"); // an automatic assignment does not start the work
  });
  it("flags a possible duplicate of an active ticket of the same requester in the last 7 days", () => {
    const db = ticketDb();
    const first = createTicket(db, { ...emailInput, subject: "Il sito è fermo" }, { now: NOW }).ticket;
    const dup = createTicket(db, { ...emailInput, subject: "Re: Il sito e fermo!" }, { now: later(H) }).ticket;
    expect(dup.possibleDuplicateOfId).toBe(first.id);
    expect(events(db, dup.id)).toContain("doppione");
    expect(createTicket(db, { ...emailInput, subject: "Fattura di novembre" }, { now: later(H) }).ticket.possibleDuplicateOfId).toBeNull();
    expect(createTicket(db, { ...emailInput, requesterEmail: "altro@example.com", subject: "Il sito è fermo" }, { now: later(H) }).ticket.possibleDuplicateOfId).toBeNull();
    setStatus(db, first.id, "chiuso", staff(), { now: later(H) });
    setStatus(db, dup.id, "chiuso", staff(), { now: later(H) });
    expect(createTicket(db, { ...emailInput, subject: "Il sito è fermo" }, { now: later(2 * H) }).ticket.possibleDuplicateOfId).toBeNull(); // not active any more
  });
  it("does not look further back than 7 days", () => {
    const db = ticketDb();
    createTicket(db, { ...emailInput, subject: "Il sito è fermo" }, { now: NOW });
    expect(createTicket(db, { ...emailInput, subject: "Il sito è fermo" }, { now: later(8 * D) }).ticket.possibleDuplicateOfId).toBeNull();
    expect(createTicket(db, { ...emailInput, subject: "Il sito è fermo" }, { now: later(8 * D + H) }).ticket.possibleDuplicateOfId).not.toBeNull();
  });
});

describe("addCustomerMessage", () => {
  const setup = (opts: Parameters<typeof ticketDb>[0] = {}, input: Partial<typeof emailInput> = {}) => {
    const db = ticketDb(opts);
    const t = createTicket(db, { ...emailInput, ...input }, { now: NOW }).ticket;
    return { db, t };
  };
  it("adds the message and touches lastCustomerAt without changing a new or working ticket", () => {
    const { db, t } = setup();
    const r = addCustomerMessage(db, t.id, { body: "Ancora io", source: "web" }, { now: later(H) });
    expect(r.createdNew).toBe(false);
    expect(r.ticket).toMatchObject({ status: "nuovo", lastCustomerAt: later(H) });
    expect(r.message).toMatchObject({ kind: "cliente", source: "web", body: "Ancora io", authorName: "" });
    expect(db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, t.id)).all()).toHaveLength(2);
  });
  it("takes a waiting ticket back: to in_lavorazione if assigned, to nuovo if not, and shifts the SLA by the pause", () => {
    const { db, t } = setup();
    assignTicket(db, t.id, "op1", staff(), { now: later(0) });
    const waitStart = at("2026-12-02", "15:00");
    setStatus(db, t.id, "in_attesa_cliente", staff(), { now: waitStart });
    const waiting = get(db, t.id);
    expect(waiting.waitingSince).toEqual(waitStart);
    const due = waiting.resolutionDueAt!;
    const back = addCustomerMessage(db, t.id, { body: "Ecco", source: "email" }, { now: at("2026-12-03", "09:30") }).ticket;
    expect(back).toMatchObject({ status: "in_lavorazione", waitingSince: null });
    expect(back.resolutionDueAt).toEqual(addBusinessMs(due, 3.5 * H, getSettings(db).tickets.businessHours)); // Wed 15-18 + Thu 9-9:30
    expect(events(db, t.id)).toContain("stato");

    const u = setup();
    setStatus(u.db, u.t.id, "in_attesa_cliente", staff(), { now: later(H) });
    expect(addCustomerMessage(u.db, u.t.id, { body: "x", source: "web" }, { now: later(2 * H) }).ticket.status).toBe("nuovo");
  });
  it("reopens a resolved ticket with a fresh resolution deadline and the notice due again", () => {
    const { db, t } = setup();
    assignTicket(db, t.id, "op1", staff(), { now: NOW });
    setStatus(db, t.id, "risolto", staff(), { now: later(H) });
    expect(get(db, t.id)).toMatchObject({ resolvedAt: later(H), resolvedNoticeAt: null });
    db.update(ticket).set({ resolvedNoticeAt: later(H) }).where(eq(ticket.id, t.id)).run(); // the worker sent it
    const reopenAt = at("2026-12-04", "10:00");
    const r = addCustomerMessage(db, t.id, { body: "Non è risolto", source: "web" }, { now: reopenAt });
    expect(r.ticket).toMatchObject({ status: "in_lavorazione", resolvedAt: null, resolvedNoticeAt: null, noticeAttempts: 0 });
    expect(r.ticket.resolutionDueAt!.getTime()).toBeGreaterThan(reopenAt.getTime());
    expect(events(db, t.id)).toContain("riaperto");
  });
  it("reopens a ticket closed less than reopenDays ago, but starts a NEW ticket after that", () => {
    const { db, t } = setup();
    setStatus(db, t.id, "chiuso", staff(), { now: NOW });
    const soon = addCustomerMessage(db, t.id, { body: "Ancora", source: "email" }, { now: later(10 * D) });
    expect(soon.createdNew).toBe(false);
    expect(soon.ticket).toMatchObject({ id: t.id, status: "nuovo", closedAt: null });
    setStatus(db, t.id, "chiuso", staff(), { now: later(11 * D) });
    const lateAt = later(11 * D + 31 * D);
    const late = addCustomerMessage(db, t.id, { body: "Dopo molto tempo", source: "email", emailMessageId: "<late@example.com>" }, { now: lateAt });
    expect(late.createdNew).toBe(true);
    expect(late.ticket).toMatchObject({ status: "nuovo", previousTicketId: t.id, subject: t.subject, requesterEmail: t.requesterEmail, number: t.number + 1, ackSentAt: lateAt });
    expect(late.message).toMatchObject({ ticketId: late.ticket.id, body: "Dopo molto tempo", emailMessageId: "<late@example.com>" });
    expect(get(db, t.id).status).toBe("chiuso");
    expect(activationNotices(late.ticket)).toHaveLength(1);
  });
  it("follows a merged ticket", () => {
    const { db, t } = setup();
    const target = createTicket(db, { ...emailInput, subject: "Principale" }, { now: NOW }).ticket;
    db.update(ticket).set({ mergedIntoId: target.id, status: "chiuso", closedAt: NOW }).where(eq(ticket.id, t.id)).run();
    const r = addCustomerMessage(db, t.id, { body: "Sul vecchio", source: "web" }, { now: later(H) });
    expect(r.ticket.id).toBe(target.id);
    expect(r.message.ticketId).toBe(target.id);
  });
  it("records a different sender, and keeps spam and unconfirmed tickets as they are", () => {
    const { db, t } = setup();
    addCustomerMessage(db, t.id, { body: "Sono il collega", source: "email", authorName: "Collega", foreignSender: true }, { now: later(H) });
    expect(events(db, t.id)).toContain("mittente_diverso");
    setStatus(db, t.id, "spam", staff(), { now: later(2 * H) });
    expect(addCustomerMessage(db, t.id, { body: "x", source: "email" }, { now: later(3 * H) }).ticket.status).toBe("spam");
    const unconfirmed = createTicket(db, { ...webInput, subject: "Altro" }, { now: NOW }).ticket;
    expect(addCustomerMessage(db, unconfirmed.id, { body: "x", source: "web" }, { now: later(H) }).ticket.status).toBe("da_confermare");
    expect(() => addCustomerMessage(db, "missing", { body: "x", source: "web" })).toThrow("Richiesta non trovata");
  });
});

describe("setStatus", () => {
  const setup = () => {
    const db = ticketDb();
    return { db, t: createTicket(db, emailInput, { now: NOW }).ticket };
  };
  it("checks the transition and treats the same status as a no-op", () => {
    const { db, t } = setup();
    expect(() => setStatus(db, t.id, "da_confermare", staff(), { now: NOW })).toThrow("Questo cambio di stato non è consentito");
    expect(() => setStatus(db, t.id, "chiuso", { kind: "cliente" }, { now: NOW })).toThrow();
    expect(setStatus(db, t.id, "nuovo", staff(), { now: later(H) }).updatedAt).toEqual(NOW);
    expect(() => setStatus(db, "missing", "nuovo", staff())).toThrow("Richiesta non trovata");
  });
  it("sets and clears resolvedAt/closedAt and writes one event each time", () => {
    const { db, t } = setup();
    setStatus(db, t.id, "in_lavorazione", staff(), { now: later(1 * H) });
    const r = setStatus(db, t.id, "risolto", staff(), { now: later(2 * H) });
    expect(r).toMatchObject({ status: "risolto", resolvedAt: later(2 * H), closedAt: null, resolvedNoticeAt: null });
    const c = setStatus(db, t.id, "chiuso", { kind: "sistema" }, { now: later(3 * H) });
    expect(c).toMatchObject({ status: "chiuso", resolvedAt: later(2 * H), closedAt: later(3 * H) });
    const reopened = setStatus(db, t.id, "in_lavorazione", staff(), { now: later(4 * H) });
    expect(reopened).toMatchObject({ resolvedAt: null, closedAt: null });
    expect(events(db, t.id)).toEqual(["creato", "confermato", "stato", "stato", "stato", "riaperto"]);
    const ev = db.select().from(ticketEvent).where(eq(ticketEvent.type, "stato")).all()[0];
    expect(ev).toMatchObject({ actor: "staff", userId: "op1", data: { from: "nuovo", to: "in_lavorazione" } });
  });
  it("the customer resolving it sets resolvedNoticeAt (no email), staff does not", () => {
    const { db, t } = setup();
    const r = setStatus(db, t.id, "risolto", { kind: "cliente" }, { now: later(H) });
    expect(r.resolvedNoticeAt).toEqual(later(H));
    expect(db.select().from(ticketEvent).where(eq(ticketEvent.type, "stato")).get()).toMatchObject({ actor: "cliente", userId: null });
    const reopened = setStatus(db, t.id, "in_lavorazione", { kind: "cliente" }, { now: later(2 * H) });
    expect(reopened.resolvedNoticeAt).toBeNull();
  });
  it("pauses the resolution SLA while waiting for the customer", () => {
    const { db, t } = setup();
    const start = at("2026-12-02", "15:00");
    setStatus(db, t.id, "in_attesa_cliente", staff(), { now: start });
    const waiting = get(db, t.id);
    expect(waiting).toMatchObject({ status: "in_attesa_cliente", waitingSince: start });
    const back = setStatus(db, t.id, "in_lavorazione", staff(), { now: at("2026-12-03", "10:00") });
    expect(back.waitingSince).toBeNull();
    expect(back.resolutionDueAt).toEqual(addBusinessMs(waiting.resolutionDueAt!, 4 * H, getSettings(db).tickets.businessHours));
    expect(back.slaWarnedAt).toBeNull();
  });
  it("marks spam (event spam, no notices) and brings it back (event non_spam)", async () => {
    const { db, t } = setup();
    const sent = vi.fn(async () => "ok" as const);
    const spam = setStatus(db, t.id, "spam", staff(), { now: later(H) });
    expect(spam.status).toBe("spam");
    await notifyTicket(db, { kind: "nuovo", ticketId: t.id }, { sendPush: sent });
    expect(sent).not.toHaveBeenCalled();
    const back = setStatus(db, t.id, "nuovo", staff(), { now: later(2 * H) });
    expect(back.status).toBe("nuovo");
    expect(events(db, t.id).slice(-2)).toEqual(["spam", "non_spam"]);
  });
  it("gives a spam web ticket that never got an SLA one when it is restored", () => {
    const db = ticketDb();
    const t = createTicket(db, webInput, { now: NOW }).ticket;
    setStatus(db, t.id, "spam", staff(), { now: later(H) });
    const back = setStatus(db, t.id, "nuovo", staff(), { now: later(2 * H) });
    // never confirmed by the customer: back to the double opt-in, not activated by staff (K2)
    expect(back).toMatchObject({ status: "da_confermare", confirmedAt: null });
  });
  it("never lets staff or the system confirm an unconfirmed ticket (K2)", () => {
    const db = ticketDb();
    const t = createTicket(db, webInput, { now: NOW }).ticket;
    expect(() => setStatus(db, t.id, "nuovo", staff(), { now: later(H) })).toThrow("non è consentito");
    expect(() => setStatus(db, t.id, "nuovo", { kind: "sistema" }, { now: later(H) })).toThrow("non è consentito");
    expect(db.select().from(ticket).where(eq(ticket.id, t.id)).get()).toMatchObject({ status: "da_confermare", confirmedAt: null });
  });
  it("confirms an unconfirmed ticket through da_confermare → nuovo", () => {
    const db = ticketDb();
    const t = createTicket(db, webInput, { now: NOW }).ticket;
    const r = setStatus(db, t.id, "nuovo", { kind: "cliente" }, { now: later(H) });
    expect(r).toMatchObject({ status: "nuovo", confirmedAt: later(H), aiStatus: "da_fare" });
    expect(events(db, t.id)).toEqual(["creato", "confermato"]);
  });
});

describe("priority, category and assignment", () => {
  const setup = (opts: Parameters<typeof ticketDb>[0] = {}) => {
    const db = ticketDb(opts);
    return { db, t: createTicket(db, emailInput, { now: NOW }).ticket };
  };
  it("a staff priority locks it and recomputes both due dates before the first reply", () => {
    const { db, t } = setup();
    const r = setPriority(db, t.id, 2, staff(), { now: later(H) });
    expect(r).toMatchObject({ priority: 2, priorityLocked: true });
    expect(r.firstResponseDueAt).toEqual(at("2026-12-02", "14:00")); // 10:00 + 4 business hours, from the start
    expect(events(db, t.id).slice(-1)).toEqual(["priorita"]);
    // after the first reply only the resolution deadline moves
    db.update(ticket).set({ firstResponseAt: later(2 * H) }).where(eq(ticket.id, t.id)).run();
    const r2 = setPriority(db, t.id, 0, staff(), { now: later(3 * H) });
    expect(r2.firstResponseDueAt).toEqual(at("2026-12-02", "14:00"));
    expect(r2.resolutionDueAt).toEqual(addBusinessMs(NOW, 120 * H, getSettings(db).tickets.businessHours));
  });
  it("a priority change after a finished pause keeps the pause in the resolution deadline (K10)", () => {
    const { db, t } = setup();
    const bh = getSettings(db).tickets.businessHours;
    db.update(ticket).set({ firstResponseAt: later(H) }).where(eq(ticket.id, t.id)).run();
    setStatus(db, t.id, "in_attesa_cliente", staff(), { now: later(H) }); // Wed 11:00
    const resume = at("2026-12-03", "11:00"); // Thu 11:00: 9 business hours later
    setStatus(db, t.id, "in_lavorazione", { kind: "cliente" }, { now: resume });
    const afterPause = db.select().from(ticket).where(eq(ticket.id, t.id)).get()!;
    const base = slaDueDates(1, t.confirmedAt ?? t.createdAt, getSettings(db).tickets).resolutionDueAt;
    expect(businessMsBetween(base, afterPause.resolutionDueAt!, bh)).toBe(9 * H);
    const r = setPriority(db, t.id, 2, staff(), { now: at("2026-12-03", "12:00") });
    const fresh = slaDueDates(2, t.confirmedAt ?? t.createdAt, getSettings(db).tickets).resolutionDueAt;
    expect(businessMsBetween(fresh, r.resolutionDueAt!, bh)).toBe(9 * H);
  });
  it("urgent tickets count calendar hours", () => {
    const { db, t } = setup();
    const r = setPriority(db, t.id, 3, staff(), { now: later(H) });
    expect(r.firstResponseDueAt).toEqual(later(H)); // 09:00Z + 1 h
    expect(r.resolutionDueAt).toEqual(later(8 * H));
  });
  it("the AI and the system never touch a locked priority or category", () => {
    const { db, t } = setup();
    setPriority(db, t.id, 2, staff(), { now: later(H) });
    setCategory(db, t.id, "sito", staff(), { now: later(H) });
    expect(setPriority(db, t.id, 0, { kind: "ai" }, { now: later(2 * H) }).priority).toBe(2);
    expect(setCategory(db, t.id, "email", { kind: "ai" }, { now: later(2 * H) }).category).toBe("sito");
    expect(get(db, t.id)).toMatchObject({ categoryLocked: true, priorityLocked: true });
    const other = createTicket(db, { ...emailInput, subject: "Altro" }, { now: NOW }).ticket;
    expect(setPriority(db, other.id, 3, { kind: "ai" }, { now: later(H) })).toMatchObject({ priority: 3, priorityLocked: false });
    expect(setCategory(db, other.id, "dominio_hosting", { kind: "ai" }, { now: later(H) })).toMatchObject({ category: "dominio_hosting", categoryLocked: false });
  });
  it("does not log a change that changes nothing", () => {
    const { db, t } = setup();
    setPriority(db, t.id, 1, staff(), { now: later(H) });
    setCategory(db, t.id, "altro", staff(), { now: later(H) });
    expect(events(db, t.id)).toEqual(["creato", "confermato"]);
    expect(get(db, t.id)).toMatchObject({ priorityLocked: true, categoryLocked: true });
  });
  it("a category found by the AI triggers the automatic assignment of an unassigned ticket", () => {
    const { db, t } = setup({ assignment: { sito: "op2" } });
    expect(t.assigneeId).toBeNull();
    const r = setCategory(db, t.id, "sito", { kind: "ai" }, { now: later(H) });
    expect(r.assigneeId).toBe("op2");
    expect(events(db, t.id)).toContain("assegnato");
    // staff choosing a category does not assign by itself
    const s = createTicket(db, { ...emailInput, subject: "Altro" }, { now: NOW }).ticket;
    expect(setCategory(db, s.id, "sito", staff(), { now: later(H) }).assigneeId).toBeNull();
  });
  it("assigns only people with access, moves nuovo to in_lavorazione for staff, and unassigns", () => {
    const { db, t } = setup();
    expect(() => assignTicket(db, t.id, "outsider", staff(), { now: later(H) })).toThrow("Questa persona non ha accesso all'assistenza");
    expect(() => assignTicket(db, t.id, "gone", staff(), { now: later(H) })).toThrow();
    expect(() => assignTicket(db, t.id, "ghost", staff(), { now: later(H) })).toThrow();
    const r = assignTicket(db, t.id, "op2", staff("op1"), { now: later(H) });
    expect(r).toMatchObject({ assigneeId: "op2", status: "in_lavorazione" });
    expect(db.select().from(ticketEvent).where(eq(ticketEvent.type, "assegnato")).get()).toMatchObject({ actor: "staff", userId: "op1", data: { from: null, to: "op2" } });
    expect(assignTicket(db, t.id, "op2", staff(), { now: later(2 * H) }).updatedAt).toEqual(later(H)); // no-op
    expect(assignTicket(db, t.id, null, staff(), { now: later(2 * H) })).toMatchObject({ assigneeId: null, status: "in_lavorazione" });
    expect(assignTicket(db, t.id, "admin", staff(), { now: later(3 * H) }).assigneeId).toBe("admin");
    const noMailbox = ticketDb();
    const x = createTicket(noMailbox, emailInput, { now: NOW }).ticket;
    updateSettings(noMailbox, { tickets: { accountId: null } });
    expect(() => assignTicket(noMailbox, x.id, "op1", staff(), { now: NOW })).toThrow();
  });
  it("the system assigning does not start the work", () => {
    const { db, t } = setup();
    expect(assignTicket(db, t.id, "op1", { kind: "sistema" }, { now: later(H) }).status).toBe("nuovo");
  });
});

describe("recordEvent", () => {
  it("stores the actor, and the user only for staff", () => {
    const db = ticketDb();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    recordEvent(db, t.id, "tag", { kind: "ai", userId: "op1" }, { note: "x" }, { now: later(H) });
    recordEvent(db, t.id, "tag", { kind: "staff", userId: "op1" }, {}, { now: later(2 * H) });
    const rows = db.select().from(ticketEvent).where(eq(ticketEvent.type, "tag")).all();
    expect(rows.map((r) => [r.actor, r.userId])).toEqual(expect.arrayContaining([["ai", null], ["staff", "op1"]]));
  });
});

describe("notifyTicket", () => {
  function pushed() {
    const calls: { endpoint: string; title: string; url: string; tag?: string; body: string }[] = [];
    const sendPush = vi.fn(async (sub: { endpoint: string }, m: { title: string; url: string; tag?: string; body: string }) => {
      calls.push({ endpoint: sub.endpoint, ...m });
      return "ok" as const;
    });
    return { calls, sendPush };
  }
  const subscribe = (db: Db, ids: string[]) =>
    ids.forEach((id) => db.insert(pushSubscription).values({ id: `s-${id}`, userId: id, endpoint: `https://push.example.com/${id}`, p256dh: "p", auth: "a", createdAt: NOW }).run());
  const who = (calls: { endpoint: string }[]) => calls.map((c) => c.endpoint.split("/").pop()).sort();

  it("a new ticket goes to everybody, or only to the assignee when assigned", async () => {
    const db = ticketDb({ assignment: { sito: "op2" } });
    subscribe(db, ["admin", "op1", "op2", "outsider", "gone"]);
    const a = createTicket(db, emailInput, { now: NOW }).ticket;
    const p = pushed();
    await notifyTicket(db, { kind: "nuovo", ticketId: a.id }, p);
    expect(who(p.calls)).toEqual(["admin", "op1", "op2"]); // not the outsider, not the banned
    expect(p.calls[0]).toMatchObject({ title: "Nuova richiesta T-1000", url: "/assistenza/T-1000", tag: `ticket:${a.id}`, body: "Mario Rossi: Il sito non si apre" });
    const b = createTicket(db, { ...emailInput, subject: "Altro", category: "sito" }, { now: NOW }).ticket;
    const q = pushed();
    await notifyTicket(db, { kind: "nuovo", ticketId: b.id }, q);
    expect(who(q.calls)).toEqual(["op2"]);
  });
  it("urgent goes to everybody even when assigned; scaduto adds the administrators; assegnato only to the assignee, not to who did it", async () => {
    const db = ticketDb();
    subscribe(db, ["admin", "op1", "op2"]);
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    assignTicket(db, t.id, "op1", staff("op2"), { now: later(H) });
    let p = pushed();
    await notifyTicket(db, { kind: "urgente", ticketId: t.id }, p);
    expect(who(p.calls)).toEqual(["admin", "op1", "op2"]);
    p = pushed();
    await notifyTicket(db, { kind: "sla_rischio", ticketId: t.id }, p);
    expect(who(p.calls)).toEqual(["op1"]);
    p = pushed();
    await notifyTicket(db, { kind: "sla_scaduto", ticketId: t.id }, p);
    expect(who(p.calls)).toEqual(["admin", "op1"]);
    p = pushed();
    await notifyTicket(db, { kind: "assegnato", ticketId: t.id, byUserId: "op2" }, p);
    expect(who(p.calls)).toEqual(["op1"]);
    expect(p.calls[0].title).toBe("T-1000 è stata assegnata a te");
    p = pushed();
    await notifyTicket(db, { kind: "assegnato", ticketId: t.id, byUserId: "op1" }, p);
    expect(p.calls).toEqual([]);
  });
  it("a customer message goes to the assignee, or everybody when unassigned", async () => {
    const db = ticketDb();
    subscribe(db, ["admin", "op1", "op2"]);
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    let p = pushed();
    await notifyTicket(db, { kind: "messaggio", ticketId: t.id }, p);
    expect(who(p.calls)).toEqual(["admin", "op1", "op2"]);
    assignTicket(db, t.id, "op2", staff("op1"), { now: later(H) });
    p = pushed();
    await notifyTicket(db, { kind: "messaggio", ticketId: t.id }, p);
    expect(who(p.calls)).toEqual(["op2"]);
  });
  it("never throws: unknown tickets, no mailbox, a failing push", async () => {
    const db = ticketDb();
    subscribe(db, ["admin"]);
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyTicket(db, { kind: "nuovo", ticketId: "missing" }, pushed())).resolves.toBeUndefined();
    await expect(notifyTicket(db, { kind: "nuovo", ticketId: t.id }, { sendPush: async () => { throw new Error("push down"); } })).resolves.toBeUndefined();
    updateSettings(db, { tickets: { accountId: null } });
    const p = pushed();
    await expect(notifyTicket(db, { kind: "nuovo", ticketId: t.id }, p)).resolves.toBeUndefined();
    expect(p.calls).toEqual([]);
    err.mockRestore();
  });
});

describe("SLA marks across the waiting pause (G2 #2)", () => {
  it("keeps the warning of the first-response deadline when the customer answers", () => {
    const db = ticketDb();
    const t = createTicket(db, { ...emailInput }, { now: NOW }).ticket;
    const warnedAt = later(5 * H);
    db.update(ticket).set({ slaWarnedAt: warnedAt }).where(eq(ticket.id, t.id)).run();
    setStatus(db, t.id, "in_attesa_cliente", staff(), { now: later(6 * H) });
    setStatus(db, t.id, "in_lavorazione", { kind: "cliente" }, { now: later(30 * H) });
    // no first reply was ever given: the mark must stay, or the worker would warn a second time for the same due date
    expect(get(db, t.id).slaWarnedAt).toEqual(warnedAt);
  });
  it("still resets the marks once the first reply was given", () => {
    const db = ticketDb();
    const t = createTicket(db, { ...emailInput }, { now: NOW }).ticket;
    db.update(ticket).set({ slaWarnedAt: later(5 * H), firstResponseAt: later(4 * H) }).where(eq(ticket.id, t.id)).run();
    setStatus(db, t.id, "in_attesa_cliente", staff(), { now: later(6 * H) });
    setStatus(db, t.id, "in_lavorazione", { kind: "cliente" }, { now: later(30 * H) });
    expect(get(db, t.id).slaWarnedAt).toBeNull();
  });
});
