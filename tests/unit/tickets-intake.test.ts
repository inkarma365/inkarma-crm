import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { mailDraft, mailMessage, ticket, ticketBlock, ticketEvent, ticketMailLink, ticketMessage } from "@/db/schema";
import { findTicketFor, INTAKE_CLAIM_MS, processSupportInbox } from "@/server/tickets/intake";
import { createTicket, setStatus } from "@/server/tickets/core";
import { updateSettings } from "@/server/settings";
import { emailInput, NOW, ticketDb } from "./tickets-kit";
import { at, DAY, MIN, subscribe, supportInbox, T0, ticketDeps } from "./tickets-mail-kit";

const tickets = (db: Db) => db.select().from(ticket).all().sort((a, b) => a.number - b.number);
const links = (db: Db) => db.select().from(ticketMailLink).all();
const messages = (db: Db, id: string) => db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, id)).all();

function setup(settings: Parameters<typeof ticketDb>[0] = {}) {
  const db = ticketDb(settings);
  const inbox = supportInbox(db);
  const { deps, pushed } = ticketDeps();
  const run = (opts?: Parameters<typeof processSupportInbox>[2]) => processSupportInbox(db, deps, opts);
  return { db, ...inbox, deps, pushed, run };
}

describe("a new email", () => {
  it("becomes a ticket with its first message, SLA and a link row", async () => {
    const { db, mail, run, pushed } = setup();
    subscribe(db, ["op1"]);
    const id = mail({ subject: "Re: Il sito non si apre", bodyText: "Buongiorno,\nil sito è fermo.\n\n> citazione vecchia" });
    expect(await run()).toBe(1);
    const [t] = tickets(db);
    expect(t).toMatchObject({
      number: 1000,
      status: "nuovo",
      channel: "email",
      subject: "Il sito non si apre",
      requesterName: "Mario Rossi",
      requesterEmail: "cliente@example.com",
      aiStatus: "da_fare",
    });
    expect(t.firstResponseDueAt).not.toBeNull();
    const [m] = messages(db, t.id);
    expect(m).toMatchObject({ kind: "cliente", source: "email", mailMessageId: id, body: "Buongiorno,\nil sito è fermo." });
    expect(links(db)).toEqual([expect.objectContaining({ mailMessageId: id, ticketId: t.id, outcome: "creato" })]);
    expect(pushed.map((p) => p.title)).toEqual(["Nuova richiesta T-1000"]);
  });

  it("an empty body gets a placeholder and attachments are named", async () => {
    const { db, mail, run } = setup();
    mail({ bodyText: null, bodyState: "nessuno", attachments: [{ partId: "2", filename: "errore.png", mime: "image/png", size: 10, inline: false }] });
    await run();
    expect(messages(db, tickets(db)[0].id)[0].body).toBe("(messaggio senza testo: aprilo nella Posta)\n\n[Allegati nell'email: errore.png — apri il messaggio nella Posta]");
  });

  it("is a reply to a ticket by its [T-n] tag, also from another sender (flagged)", async () => {
    const { db, mail, run } = setup();
    const first = createTicket(db, emailInput, { now: NOW }).ticket;
    mail({ subject: `Re: [T-${first.number}] Il sito non si apre`, bodyText: "Ecco lo screenshot." });
    mail({ subject: `RE: [T-${first.number}] Il sito non si apre`, fromAddress: "collega@example.net", fromName: "Giulia", bodyText: "Confermo, succede anche a me." });
    await run();
    expect(tickets(db)).toHaveLength(1);
    const msgs = messages(db, first.id).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    expect(msgs).toHaveLength(3);
    const foreign = msgs.find((m) => m.foreignSender)!;
    expect(foreign).toMatchObject({ authorName: "Giulia", body: "Confermo, succede anche a me." });
    expect(db.select().from(ticketEvent).where(eq(ticketEvent.type, "mittente_diverso")).all()).toHaveLength(1);
    expect(links(db).map((l) => l.outcome)).toEqual(["collegato", "collegato"]);
  });

  it("is a reply by References to a sent ticket reply, and by thread", async () => {
    const { db, mail, run } = setup();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    db.insert(mailDraft)
      .values({
        id: "d1", accountId: "sup", kind: "nuova", to: [], subject: "Re: x", body: "ok", status: "inviata", ticketId: t.id,
        sentMessageId: "<sent-1@example.com>", threadId: "th-ticket", createdAt: NOW, updatedAt: NOW,
      })
      .run();
    mail({ subject: "Risposta senza tag", inReplyTo: "<sent-1@example.com>", references: ["<altro@x>", "<sent-1@example.com>"] });
    // the Posta thread of the reply the staff sent
    mail({ subject: "Altra cosa ancora", threadId: "th-ticket" });
    await run();
    expect(tickets(db)).toHaveLength(1);
    expect(messages(db, t.id)).toHaveLength(3);
    expect(links(db).map((l) => l.reason).sort()).toEqual(["riferimenti", "thread"]);
  });

  it("a reply in the thread of an earlier linked message joins that ticket", async () => {
    const { db, mail, run } = setup();
    mail({ threadId: "th-A" });
    await run();
    const [t] = tickets(db);
    mail({ subject: "Un altro oggetto", threadId: "th-A", messageId: "<seconda@cliente.example>" });
    await run();
    expect(tickets(db)).toHaveLength(1);
    expect(messages(db, t.id)).toHaveLength(2);
  });

  it("follows a merged ticket to its target", async () => {
    const { db, mail, run } = setup();
    const a = createTicket(db, emailInput, { now: NOW }).ticket;
    const b = createTicket(db, { ...emailInput, subject: "Altro" }, { now: NOW }).ticket;
    db.update(ticket).set({ status: "chiuso", mergedIntoId: b.id, closedAt: NOW }).where(eq(ticket.id, a.id)).run();
    mail({ subject: `Re: [T-${a.number}] Il sito non si apre` });
    await run();
    expect(messages(db, b.id)).toHaveLength(2);
    expect(messages(db, a.id)).toHaveLength(1);
    expect(links(db)[0]).toMatchObject({ ticketId: b.id, outcome: "collegato" });
  });

  it("reopens a resolved ticket and moves a waiting one back to work", async () => {
    const { db, mail, run } = setup();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    setStatus(db, t.id, "risolto", { kind: "staff", userId: "op1" }, { now: at(MIN) });
    mail({ subject: `Re: [T-${t.number}] x`, receivedAt: at(2 * MIN) });
    await run();
    expect(db.select().from(ticket).where(eq(ticket.id, t.id)).get()).toMatchObject({ status: "nuovo", resolvedAt: null });
    expect(db.select().from(ticketEvent).where(eq(ticketEvent.type, "riaperto")).all()).toHaveLength(1);
  });

  it("a reply to a ticket closed for more than reopenDays opens a NEW ticket that points to it", async () => {
    const { db, mail, pushed } = setup({ reopenDays: 30 });
    subscribe(db, ["op1"]);
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    setStatus(db, t.id, "chiuso", { kind: "staff", userId: "op1" }, { now: at(MIN) });
    mail({ subject: `Re: [T-${t.number}] Il sito non si apre`, receivedAt: at(40 * DAY) });
    const { deps } = ticketDeps(null, at(41 * DAY), { sendPush: async (_s, m) => void pushed.push(m) as never });
    await processSupportInbox(db, deps);
    const all = tickets(db);
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ previousTicketId: t.id, status: "nuovo" });
    expect(all[0].status).toBe("chiuso");
    expect(links(db)[0]).toMatchObject({ outcome: "creato", ticketId: all[1].id });
  });

  it("is looked at once: two passes and two «processes» make one ticket", async () => {
    const { db, mail, run } = setup();
    mail();
    expect(await Promise.all([run(), run()])).toEqual([1, 0]);
    expect(await run()).toBe(0);
    expect(tickets(db)).toHaveLength(1);
  });

  it("the same Message-ID downloaded again is linked, not duplicated", async () => {
    const { db, mail, run } = setup();
    mail({ messageId: "<same@cliente.example>" });
    await run();
    mail({ messageId: "<same@cliente.example>", subject: "Il sito non si apre (di nuovo)" });
    await run();
    expect(tickets(db)).toHaveLength(1);
    expect(messages(db, tickets(db)[0].id)).toHaveLength(1);
    expect(links(db).map((l) => [l.outcome, l.reason])).toEqual(expect.arrayContaining([["collegato", "già registrato"]]));
  });

  it("retakes a claim that went stale, not a fresh one", async () => {
    const { db, mail, run } = setup();
    const id = mail();
    db.insert(ticketMailLink).values({ mailMessageId: id, outcome: "in_corso", processedAt: T0 }).run();
    expect(await run()).toBe(0);
    db.update(ticketMailLink).set({ processedAt: new Date(T0.getTime() - INTAKE_CLAIM_MS - 1) }).run();
    expect(await run()).toBe(1);
    expect(links(db)[0].outcome).toBe("creato");
  });
});

describe("what is ignored", () => {
  const cases: [string, (m: ReturnType<typeof setup>) => Parameters<ReturnType<typeof setup>["mail"]>[0], string][] = [
    ["bulk mail", () => ({ isBulk: true }), "invio massivo"],
    ["an automated address", () => ({ fromAddress: "no-reply@servizio.example" }), "mittente automatico"],
    ["a bounce", () => ({ fromAddress: "mailer-daemon@example.net" }), "mittente automatico"],
    ["our own mailbox", () => ({ fromAddress: "supporto@example.com" }), "mittente: una casella del CRM"],
    ["a certain spam score", () => ({ spamScore: 15 }), "spam certo per il server"],
    ["Posta category spam", () => ({ category: "spam" }), "categoria della Posta: spam"],
    ["Posta category newsletter", () => ({ category: "newsletter" }), "categoria della Posta: newsletter"],
    ["Posta category notifica", () => ({ category: "notifica" }), "categoria della Posta: notifica"],
    ["an invalid sender", () => ({ fromAddress: "" }), "mittente non valido"],
  ];
  it.each(cases)("%s", async (_name, extra, reason) => {
    const s = setup();
    s.mail(extra(s));
    await s.run();
    expect(tickets(s.db)).toHaveLength(0);
    expect(links(s.db)[0]).toMatchObject({ outcome: "ignorato", reason });
  });

  it("a blocked address or domain", async () => {
    const s = setup();
    s.db.insert(ticketBlock).values([
      { id: "b1", kind: "email", value: "cliente@example.com", note: "", createdAt: NOW },
      { id: "b2", kind: "dominio", value: "spam.example", note: "", createdAt: NOW },
    ]).run();
    s.mail();
    s.mail({ fromAddress: "x@spam.example" });
    await s.run();
    expect(tickets(s.db)).toHaveLength(0);
    expect(links(s.db).map((l) => l.reason)).toEqual(["mittente bloccato", "mittente bloccato"]);
  });

  it("mail older than intakeSince, outside the INBOX, drafts and unfinished triage", async () => {
    const s = setup();
    s.mail({ receivedAt: at(-DAY), date: at(-DAY) });
    s.mail({ folder: "sent" });
    s.mail({ draft: true });
    s.mail({ triageStatus: "in_corso", receivedAt: at(8 * MIN) }); // 2 minutes old for T0: triage still running
    expect(await s.run()).toBe(0);
    expect(tickets(s.db)).toHaveLength(0);
    expect(links(s.db)).toHaveLength(0);
    // three minutes later the unfinished one is taken anyway
    const later = ticketDeps(null, new Date(T0.getTime() + 2 * MIN));
    expect(await processSupportInbox(s.db, later.deps)).toBe(1);
    expect(tickets(s.db)).toHaveLength(1);
  });

  it("with the intake off new mail is ignored but replies still reach their ticket", async () => {
    const s = setup();
    const t = createTicket(s.db, emailInput, { now: NOW }).ticket;
    updateSettings(s.db, { tickets: { emailIntake: false } }, NOW);
    s.mail({ subject: "Nuova richiesta" });
    s.mail({ subject: `Re: [T-${t.number}] x` });
    await s.run();
    expect(tickets(s.db)).toHaveLength(1);
    expect(links(s.db).map((l) => [l.outcome, l.reason]).sort()).toEqual([["collegato", "tag"], ["ignorato", "ingresso email disattivato"]]);
  });

  it("an automated reply to the ticket tag is not added to it", async () => {
    const s = setup();
    const t = createTicket(s.db, emailInput, { now: NOW }).ticket;
    s.mail({ subject: `Undelivered [T-${t.number}]`, fromAddress: "mailer-daemon@example.net" });
    await s.run();
    expect(messages(s.db, t.id)).toHaveLength(1);
  });

  it("does nothing when the module is off or the mailbox is another one", async () => {
    const s = setup();
    s.mail();
    updateSettings(s.db, { tickets: { enabled: false } }, NOW);
    expect(await s.run()).toBe(0);
    expect(tickets(s.db)).toHaveLength(0);
  });
});

describe("F2 corrections", () => {
  it("K4: automatic mail (isAutomated) is ignored, never a ticket nor an acknowledgement", async () => {
    const { db, mail, run } = setup();
    const id = mail({ isAutomated: true, fromAddress: "persona@example.com" });
    await run();
    expect(tickets(db)).toHaveLength(0);
    expect(links(db)).toEqual([expect.objectContaining({ mailMessageId: id, outcome: "ignorato", reason: "automatico" })]);
  });

  it("K4: an automatic reply to an existing ticket is not added to it either", async () => {
    const { db, mail, run } = setup();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    mail({ subject: `Risposta automatica [T-${t.number}]`, isAutomated: true });
    await run();
    expect(messages(db, t.id)).toHaveLength(1);
  });

  it("K11: a blocked domain also blocks its subdomains", async () => {
    const { db, mail, run } = setup();
    db.insert(ticketBlock).values({ id: "b1", kind: "dominio", value: "example.org", createdAt: NOW } as never).run();
    mail({ fromAddress: "x@mail.example.org" });
    await run();
    expect(tickets(db)).toHaveLength(0);
    expect(links(db)[0]).toMatchObject({ outcome: "ignorato", reason: "mittente bloccato" });
  });

  it("O1: the second message of a stranger is still flagged as foreign", async () => {
    const { db, mail, run } = setup();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    mail({ subject: `Re: [T-${t.number}] x`, fromAddress: "collega@example.net", fromName: "Giulia", date: at(MIN), receivedAt: at(MIN) });
    mail({ subject: `Re: [T-${t.number}] x`, fromAddress: "collega@example.net", fromName: "Giulia", date: at(2 * MIN), receivedAt: at(2 * MIN) });
    await run();
    const foreign = messages(db, t.id).filter((m) => m.foreignSender);
    expect(foreign).toHaveLength(2);
  });

  it("O5: a failed DMARC or SPF means no acknowledgement; the ticket is created anyway", async () => {
    const { db, mail, run } = setup();
    mail({ auth: { dmarc: "fail" }, fromAddress: "a@example.com" });
    mail({ auth: { spf: "fail", dkim: "fail", dmarc: "none" }, fromAddress: "b@example.com" });
    mail({ auth: { spf: "pass", dkim: "pass", dmarc: "pass" }, fromAddress: "c@example.com" });
    // G3 #3: a DMARC pass wins over a failed SPF (forwarded mail), as in the Posta heuristics
    mail({ auth: { spf: "fail", dkim: "pass", dmarc: "pass" }, fromAddress: "d@example.com" });
    await run();
    const rows = tickets(db);
    expect(rows).toHaveLength(4);
    const by = (e: string) => rows.find((t) => t.requesterEmail === e)!;
    expect(by("a@example.com").ackSentAt).not.toBeNull();
    expect(by("b@example.com").ackSentAt).not.toBeNull();
    expect(by("c@example.com").ackSentAt).toBeNull();
    expect(by("d@example.com").ackSentAt).toBeNull();
  });
});

describe("H: acknowledgement to spoofed senders (A)", () => {
  it("SPF fail/softfail without a DKIM pass and without DMARC pass gets no acknowledgement", async () => {
    const { db, mail, run } = setup();
    mail({ auth: { spf: "fail", dkim: "none", dmarc: "none" }, fromAddress: "a@example.com" });
    mail({ auth: { spf: "softfail" }, fromAddress: "b@example.com" });
    mail({ auth: { spf: "fail", dkim: "pass", dmarc: "pass" }, fromAddress: "c@example.com" });
    mail({ auth: { spf: "fail", dkim: "pass" }, fromAddress: "d@example.com" });
    await run();
    const by = (e: string) => tickets(db).find((t) => t.requesterEmail === e)!;
    expect(by("a@example.com").ackSentAt).not.toBeNull();
    expect(by("b@example.com").ackSentAt).not.toBeNull();
    expect(by("c@example.com").ackSentAt).toBeNull();
    expect(by("d@example.com").ackSentAt).toBeNull();
  });
});

describe("findTicketFor", () => {
  it("returns null when nothing matches", () => {
    const { db, mail } = setup();
    const id = mail();
    const row = db.select().from(mailMessage).where(eq(mailMessage.id, id)).get()!;
    expect(findTicketFor(db, row)).toBeNull();
  });
});
