import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { mailAccount, ticket, ticketEvent } from "@/db/schema";
import { updateSettings } from "@/server/settings";
import { confirmTicket, createTicket, type TicketRow } from "@/server/tickets/core";
import { portalUrl, sendAckEmail, sendConfirmEmail, sendRecoveryEmail, sendResolvedEmail } from "@/server/tickets/emails";
import { NOW, emailInput, webInput } from "./tickets-kit";
import { fakeSmtp, headerOf, publicDb } from "./tickets-public-kit";

const deps = (smtp: ReturnType<typeof fakeSmtp>, extra = {}) => ({ smtp, now: NOW, baseUrl: "https://crm.example.com", ...extra });
const eventTypes = (db: ReturnType<typeof publicDb>, id: string) => db.select().from(ticketEvent).where(eq(ticketEvent.ticketId, id)).all().map((e) => e.type);

/** The readable view of a sent message: summary fields plus a `header()` over the raw headers. */
function parse(smtp: ReturnType<typeof fakeSmtp>, i = 0) {
  const m = smtp.sent[i];
  return { ...m.summary, header: (n: string) => headerOf(m, n) };
}

describe("confirmation email", () => {
  it("leaves from the support mailbox with the portal link, the tag and Auto-Submitted", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const t = createTicket(db, webInput, { now: NOW }).ticket;
    expect(await sendConfirmEmail(db, t, deps(smtp))).toEqual({ sent: true });
    const mail = parse(smtp);
    expect(mail.from).toBe("Assistenza <supporto@example.com>");
    expect(mail.to).toContain("cliente@example.com");
    expect(mail.subject).toBe(`Confermi la sua richiesta [T-${t.number}]`);
    expect(mail.header("Auto-Submitted")).toBe("auto-generated");
    expect(mail.header("X-Auto-Response-Suppress")).toBe("All");
    const url = `https://crm.example.com/tickets/${t.publicToken}`;
    expect(mail.text).toContain(url);
    expect(mail.html).toContain(url);
    expect(mail.text).toContain("Gentile Mario Rossi");
    expect(mail.text).toMatch(/48 ore/);
    expect(portalUrl(t, "https://crm.example.com/")).toBe(url);
    expect(eventTypes(db, t.id)).toContain("email_inviata");
  });

  it("the envelope and the outbox summary carry the headers too", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const t = createTicket(db, webInput, { now: NOW }).ticket;
    await sendConfirmEmail(db, t, deps(smtp));
    expect(smtp.sent[0].envelope).toEqual({ from: "supporto@example.com", to: ["cliente@example.com"] });
    expect(smtp.sent[0].summary.headers).toEqual({ "Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "All" });
  });
});

describe("acknowledgement email", () => {
  it("answers a web ticket with the promise of the first reply and Auto-Submitted: auto-replied", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const t0 = createTicket(db, webInput, { now: NOW }).ticket;
    const t = confirmTicket(db, t0.id, { now: NOW })!;
    expect(await sendAckEmail(db, t, deps(smtp))).toEqual({ sent: true });
    const mail = parse(smtp);
    expect(mail.subject).toBe(`[T-${t.number}] Abbiamo ricevuto la sua richiesta`);
    expect(mail.header("Auto-Submitted")).toBe("auto-replied");
    expect(mail.header("In-Reply-To")).toBeUndefined();
    expect(mail.text).toMatch(/risponderemo (entro|al più presto)/);
    expect(mail.text).toContain(`/tickets/${t.publicToken}`);
  });

  it("threads an email ticket with the customer's first message", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const t = createTicket(db, { ...emailInput, subject: "Re: problema posta", emailMessageId: "<first@client.example.com>" }, { now: NOW }).ticket;
    expect(await sendAckEmail(db, t, deps(smtp))).toEqual({ sent: true });
    const mail = parse(smtp);
    expect(mail.subject).toBe(`Re: [T-${t.number}] problema posta`);
    expect(mail.inReplyTo).toBe("<first@client.example.com>");
    expect(mail.header("In-Reply-To")).toBe("<first@client.example.com>");
    expect(mail.references).toEqual(["<first@client.example.com>"]);
    expect(mail.header("Auto-Submitted")).toBe("auto-replied");
  });
});

describe("resolved email", () => {
  it("has five rating links when the rating is on, none when off", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const t = createTicket(db, emailInput, { now: NOW }).ticket;
    await sendResolvedEmail(db, t, deps(smtp));
    const mail = parse(smtp);
    expect(mail.subject).toBe(`[T-${t.number}] La sua richiesta è stata risolta`);
    expect(mail.header("Auto-Submitted")).toBe("auto-generated");
    for (const n of [1, 2, 3, 4, 5]) expect(mail.text).toContain(`/tickets/${t.publicToken}?voto=${n}`);
    updateSettings(db, { tickets: { csat: false } }, NOW);
    const smtp2 = fakeSmtp();
    await sendResolvedEmail(db, t, { ...deps(smtp2), now: new Date(NOW.getTime() + 1000 * 60 * 60 * 5) });
    expect((parse(smtp2)).text).not.toContain("?voto=");
  });
});

describe("recovery email", () => {
  it("lists the tickets with their links, at most 10, and records no event", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const ts: TicketRow[] = [];
    for (let i = 0; i < 12; i++) ts.push(createTicket(db, { ...emailInput, subject: `Richiesta numero ${i}` }, { now: NOW }).ticket);
    expect(await sendRecoveryEmail(db, "cliente@example.com", ts, deps(smtp))).toEqual({ sent: true });
    const mail = parse(smtp);
    expect(mail.subject).toBe("Le sue richieste di assistenza");
    expect(mail.header("Auto-Submitted")).toBe("auto-generated");
    expect(mail.text).toContain(ts[0].publicToken);
    expect(mail.text).toContain(ts[9].publicToken);
    expect(mail.text).not.toContain(ts[10].publicToken);
    expect(db.select().from(ticketEvent).all().filter((e) => e.type === "email_inviata")).toEqual([]);
  });
});

describe("guards", () => {
  it("never writes to a mailbox of the CRM (by address or login), nor to no-reply / mailer-daemon", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    for (const to of ["supporto@example.com", "SUPPORTO@example.com"]) {
      const t = createTicket(db, { ...webInput, requesterEmail: to }, { now: NOW }).ticket;
      expect(await sendConfirmEmail(db, t, deps(smtp))).toEqual({ sent: false, reason: "casella" });
    }
    for (const to of ["no-reply@example.com", "noreply@example.org", "MAILER-DAEMON@example.net", "postmaster@example.com", "bounce+x@example.com"]) {
      const t = createTicket(db, { ...webInput, requesterEmail: to }, { now: NOW }).ticket;
      expect(await sendAckEmail(db, t, deps(smtp))).toEqual({ sent: false, reason: "automatico" });
    }
    expect(await sendRecoveryEmail(db, "no-reply@example.com", [], deps(smtp))).toEqual({ sent: false, reason: "automatico" });
    expect(smtp.sent).toHaveLength(0);
    // the refusal is on the ticket, not silent
    const t = createTicket(db, { ...webInput, requesterEmail: "noreply@example.com" }, { now: NOW }).ticket;
    await sendConfirmEmail(db, t, deps(smtp));
    expect(db.select().from(ticketEvent).where(eq(ticketEvent.ticketId, t.id)).all().some((e) => e.type === "email_errore")).toBe(true);
    // a second mailbox of the CRM is protected too
    db.update(mailAccount).set({ username: "login@example.com" }).where(eq(mailAccount.id, "sup")).run();
    const login = createTicket(db, { ...webInput, requesterEmail: "login@example.com" }, { now: NOW }).ticket;
    expect(await sendConfirmEmail(db, login, deps(smtp))).toEqual({ sent: false, reason: "casella" });
  });

  it("sends at most 3 automatic emails an hour to one address", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const t = createTicket(db, webInput, { now: NOW }).ticket;
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await sendConfirmEmail(db, t, deps(smtp)));
    expect(results.map((r) => r.sent)).toEqual([true, true, true, false]);
    expect(results[3]).toMatchObject({ sent: false, reason: "limite", retry: "ora" });
    expect(smtp.sent).toHaveLength(3);
    expect(db.select().from(ticketEvent).where(eq(ticketEvent.ticketId, t.id)).all().filter((e) => e.type === "email_errore")).toHaveLength(1);
  });

  it("does nothing when the service is not ready", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const t = createTicket(db, webInput, { now: NOW }).ticket;
    updateSettings(db, { tickets: { enabled: false } }, NOW);
    expect(await sendConfirmEmail(db, t, deps(smtp))).toEqual({ sent: false, reason: "non_pronto" });
    expect(smtp.sent).toHaveLength(0);
  });

  it("reports a send failure without credentials and records an email_errore event", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    smtp.fail(new Error("535 auth failed for supporto@example.com password smtp-secret-pw"));
    const t = createTicket(db, webInput, { now: NOW }).ticket;
    const r = await sendConfirmEmail(db, t, deps(smtp));
    expect(r).toMatchObject({ sent: false, reason: "errore" });
    expect(JSON.stringify(r)).not.toContain("smtp-secret-pw");
    const ev = db.select().from(ticketEvent).where(eq(ticketEvent.ticketId, t.id)).all().find((e) => e.type === "email_errore")!;
    expect(JSON.stringify(ev.data)).not.toContain("smtp-secret-pw");
    expect(db.select().from(ticket).where(eq(ticket.id, t.id)).get()).toBeTruthy();
  });
});
