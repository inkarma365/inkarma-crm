import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { mailDraft, setting, ticket, ticketEvent, ticketMessage } from "@/db/schema";
import { createTicket } from "@/server/tickets/core";
import {
  cancelTicketReply,
  findOpenReplyDraft,
  openReplyDraft,
  reconcileTicketDrafts,
  sendTicketReply,
  stripReplyFooter,
  ticketReplyFooter,
  ticketReplyStatus,
} from "@/server/tickets/replies";
import { updateDraft } from "@/server/mail/drafts";
import { emailInput, NOW, op1, op2, outsider, ticketDb } from "./tickets-kit";
import { at, MIN, supportInbox } from "./tickets-mail-kit";

const row = (db: Db, id: string) => db.select().from(ticket).where(eq(ticket.id, id)).get()!;
const msgs = (db: Db, id: string) => db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, id)).all();
const opts = { now: NOW, baseUrl: "https://crm.example.com" };

function setup() {
  const db = ticketDb();
  const inbox = supportInbox(db);
  const t = createTicket(db, emailInput, { now: NOW }).ticket;
  return { db, ...inbox, t };
}

/** Writes the text of the reply the way the composer does. */
function write(db: Db, draftId: string, text: string) {
  const t = db.select().from(ticket).get()!;
  const d = db.select().from(mailDraft).where(eq(mailDraft.id, draftId)).get()!;
  return updateDraft(db, op1, draftId, d.version, { body: `${text}\n\n${ticketReplyFooter(t, opts.baseUrl)}` }, { now: NOW });
}

describe("the footer", () => {
  it("is added after the text and stripped again", () => {
    const f = ticketReplyFooter({ number: 1000, publicToken: "tok" }, "https://crm.example.com");
    expect(f).toContain("Richiesta T-1000");
    expect(f).toContain("https://crm.example.com");
    expect(stripReplyFooter(`Ciao\n\n${f}`)).toBe("Ciao");
    expect(stripReplyFooter(f)).toBe("");
  });
});

describe("openReplyDraft", () => {
  it("opens a single draft per ticket, tied to it", () => {
    const { db, t } = setup();
    const a = openReplyDraft(db, op1, t.id, opts);
    const b = openReplyDraft(db, op2, t.id, opts);
    expect(b.id).toBe(a.id);
    expect(db.select().from(mailDraft).all()).toHaveLength(1);
    expect(findOpenReplyDraft(db, t.id)?.id).toBe(a.id);
    const stored = db.select().from(mailDraft).where(eq(mailDraft.id, a.id)).get()!;
    expect(stored).toMatchObject({ ticketId: t.id, accountId: "sup" });
    expect(stored.body).toContain(`Richiesta T-${t.number}`);
  });

  it("refuses unconfirmed, spam and merged tickets and people without access", () => {
    const { db, t } = setup();
    expect(() => openReplyDraft(db, outsider, t.id, opts)).toThrow();
    db.update(ticket).set({ status: "spam" }).where(eq(ticket.id, t.id)).run();
    expect(() => openReplyDraft(db, op1, t.id, opts)).toThrow();
    db.update(ticket).set({ status: "da_confermare" }).where(eq(ticket.id, t.id)).run();
    expect(() => openReplyDraft(db, op1, t.id, opts)).toThrow();
    db.update(ticket).set({ status: "nuovo", mergedIntoId: "x" }).where(eq(ticket.id, t.id)).run();
    expect(() => openReplyDraft(db, op1, t.id, opts)).toThrow();
  });
});

describe("sendTicketReply", () => {
  it("approves, records the message, assigns the sender and waits for the customer", () => {
    const { db, t } = setup();
    const d = openReplyDraft(db, op1, t.id, opts);
    const w = write(db, d.id, "Abbiamo risolto.");
    const r = sendTicketReply(db, op1, { ticketId: t.id, draftId: d.id, version: w.version, after: "attesa" }, opts);
    expect(r.draft.status).toBe("programmata");
    const stored = db.select().from(mailDraft).where(eq(mailDraft.id, d.id)).get()!;
    expect(stored.approvedById).toBe("op1");
    const staff = msgs(db, t.id).filter((m) => m.kind === "staff");
    expect(staff).toHaveLength(1);
    expect(staff[0]).toMatchObject({ mailDraftId: d.id, authorUserId: "op1", body: "Abbiamo risolto." });
    expect(row(db, t.id)).toMatchObject({ status: "in_attesa_cliente", assigneeId: "op1" });
  });

  it("with «risolto» resolves the ticket", () => {
    const { db, t } = setup();
    const d = openReplyDraft(db, op1, t.id, opts);
    const w = write(db, d.id, "Fatto.");
    sendTicketReply(db, op1, { ticketId: t.id, draftId: d.id, version: w.version, after: "risolto" }, opts);
    expect(row(db, t.id).status).toBe("risolto");
  });

  it("rejects an empty reply (only the footer)", () => {
    const { db, t } = setup();
    const d = openReplyDraft(db, op1, t.id, opts);
    expect(() => sendTicketReply(db, op1, { ticketId: t.id, draftId: d.id, version: d.version, after: "attesa" }, opts)).toThrow(/testo/);
    expect(msgs(db, t.id).filter((m) => m.kind === "staff")).toHaveLength(0);
  });

  it("answers 404 for a draft of another ticket, and refuses outsiders", () => {
    const { db, t } = setup();
    const other = createTicket(db, { ...emailInput, subject: "Altro" }, { now: NOW }).ticket;
    const d = openReplyDraft(db, op1, other.id, opts);
    const w = write(db, d.id, "x");
    expect(() => sendTicketReply(db, op1, { ticketId: t.id, draftId: d.id, version: w.version, after: "attesa" }, opts)).toThrow(/non trovat/i);
    expect(() => sendTicketReply(db, outsider, { ticketId: other.id, draftId: d.id, version: w.version, after: "attesa" }, opts)).toThrow();
  });
});

describe("cancelTicketReply", () => {
  it("returns the draft to the composer, hides the reply and puts the status back", () => {
    const { db, t } = setup();
    const d = openReplyDraft(db, op1, t.id, opts);
    const w = write(db, d.id, "Fatto.");
    sendTicketReply(db, op1, { ticketId: t.id, draftId: d.id, version: w.version, after: "risolto" }, opts);
    const c = cancelTicketReply(db, op1, t.id, d.id, opts);
    expect(c.status).toBe("bozza");
    expect(ticketReplyStatus(c.status).visible).toBe(false);
    expect(row(db, t.id).status).toBe("in_lavorazione"); // the assignment stays, only the reply's status goes
    expect(row(db, t.id).resolvedAt).toBeNull();
  });

  it("leaves a status somebody else changed meanwhile", () => {
    const { db, t } = setup();
    const d = openReplyDraft(db, op1, t.id, opts);
    const w = write(db, d.id, "Fatto.");
    sendTicketReply(db, op1, { ticketId: t.id, draftId: d.id, version: w.version, after: "attesa" }, opts);
    db.update(ticket).set({ status: "in_lavorazione" }).where(eq(ticket.id, t.id)).run();
    cancelTicketReply(db, op1, t.id, d.id, opts);
    expect(row(db, t.id).status).toBe("in_lavorazione");
  });
});

describe("ticketReplyStatus", () => {
  it("maps the draft status to what the timeline shows", () => {
    expect(ticketReplyStatus("programmata")).toMatchObject({ state: "programmata", visible: true });
    expect(ticketReplyStatus("in_invio").state).toBe("in_invio");
    expect(ticketReplyStatus("errore").state).toBe("errore");
    expect(ticketReplyStatus("inviata").state).toBe("inviata");
    expect(ticketReplyStatus(null).visible).toBe(true);
    for (const s of ["bozza", "da_approvare", "scartata", "generazione"] as const) expect(ticketReplyStatus(s).visible).toBe(false);
  });
});

describe("reconcileTicketDrafts", () => {
  function approved(db: Db, t: { id: string }, status: "programmata" | "inviata", sentAt: Date | null) {
    db.insert(mailDraft)
      .values({
        id: `d-${status}`, accountId: "sup", kind: "nuova", to: [], subject: "Re", body: "Risposta dalla Posta", status, ticketId: t.id,
        approvedById: "op2", approvedAt: at(MIN), sentAt, sentMessageId: "<s@x>", createdAt: NOW, updatedAt: NOW,
      })
      .run();
  }

  it("records the message of a draft approved from the Posta", () => {
    const { db, t } = setup();
    approved(db, t, "programmata", null);
    expect(reconcileTicketDrafts(db, at(2 * MIN))).toBe(1);
    expect(msgs(db, t.id).filter((m) => m.kind === "staff")).toHaveLength(1);
    expect(row(db, t.id).firstResponseAt).toBeNull();
    expect(reconcileTicketDrafts(db, at(3 * MIN))).toBe(0);
  });

  it("sets firstResponseAt and the event only once the mail is sent", () => {
    const { db, t } = setup();
    approved(db, t, "inviata", at(5 * MIN));
    expect(reconcileTicketDrafts(db, at(6 * MIN))).toBeGreaterThan(0);
    const r = row(db, t.id);
    expect(r.firstResponseAt?.getTime()).toBe(at(5 * MIN).getTime());
    expect(r.lastStaffAt?.getTime()).toBe(at(5 * MIN).getTime());
    expect(db.select().from(ticketEvent).where(eq(ticketEvent.type, "email_inviata")).all()).toHaveLength(1);
    expect(reconcileTicketDrafts(db, at(7 * MIN))).toBe(0);
    expect(db.select().from(ticketEvent).where(eq(ticketEvent.type, "email_inviata")).all()).toHaveLength(1);
  });
});

describe("openReplyDraft under concurrency (K14)", () => {
  const competing = (db: Db, ticketId: string) =>
    db
      .insert(mailDraft)
      .values({ id: "rival", accountId: "sup", kind: "nuova", to: [], subject: "Re", body: "x", status: "bozza", ticketId, createdById: "op2", createdAt: NOW, updatedAt: NOW })
      .run();

  it("the database refuses a second open draft of the same ticket (the real migration has the index)", () => {
    const { db, t } = setup();
    openReplyDraft(db, op1, t.id, opts);
    let cause = "";
    try {
      competing(db, t.id);
    } catch (e) {
      cause = String((e as { cause?: Error }).cause?.message ?? e);
    }
    expect(cause).toMatch(/UNIQUE constraint failed/);
  });

  it("when the insert loses the race, it returns the draft that won instead of failing", () => {
    const { db, t } = setup();
    const racing = new Proxy(db, {
      get(target, key) {
        if (key === "transaction") {
          return () => {
            competing(target, t.id); // the other request commits first
            // drizzle wraps the driver error: the check must look at the cause
            throw new Error("Failed query", { cause: new Error("UNIQUE constraint failed: mail_draft.ticketId") });
          };
        }
        const v = Reflect.get(target, key) as unknown;
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    const v = openReplyDraft(racing, op1, t.id, opts);
    expect(v.id).toBe("rival");
    expect(db.select().from(mailDraft).all()).toHaveLength(1);
  });

  it("other errors are not swallowed", () => {
    const { db, t } = setup();
    const broken = new Proxy(db, {
      get(target, key) {
        if (key === "transaction") return () => { throw new Error("disk I/O error"); };
        const v = Reflect.get(target, key) as unknown;
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    expect(() => openReplyDraft(broken, op1, t.id, opts)).toThrow(/disk I\/O/);
  });
});

describe("ticket_reply metadata (O2) and SLA flags (K5)", () => {
  const metaRows = (db: Db) => db.select().from(setting).all().filter((r) => r.key.startsWith("ticket_reply:"));

  it("is removed once the reply is sent, and orphans or final drafts are cleaned", () => {
    const { db, t } = setup();
    const d = openReplyDraft(db, op1, t.id, opts);
    const w = write(db, d.id, "Fatto.");
    sendTicketReply(db, op1, { ticketId: t.id, draftId: d.id, version: w.version, after: "risolto" }, opts);
    expect(metaRows(db)).toHaveLength(1);
    // still undoable: the metadata stays through reconciliation
    reconcileTicketDrafts(db, at(MIN));
    expect(metaRows(db)).toHaveLength(1);
    // orphan (draft deleted) and final (scartata) rows
    db.insert(setting).values([
      { key: "ticket_reply:gone", value: { from: "nuovo", to: "risolto" } },
      { key: "ticket_reply:old", value: { from: "nuovo", to: "risolto" } },
    ]).run();
    db.insert(mailDraft).values({ id: "old", accountId: "sup", kind: "nuova", to: [], subject: "x", body: "x", status: "scartata", ticketId: t.id, createdAt: NOW, updatedAt: NOW }).run();
    db.update(mailDraft).set({ status: "inviata", sentAt: at(5 * MIN) }).where(eq(mailDraft.id, d.id)).run();
    reconcileTicketDrafts(db, at(6 * MIN));
    expect(metaRows(db)).toHaveLength(0);
  });

  it("resets the SLA warning flags when the first response is recorded, not on later replies", () => {
    const { db, t } = setup();
    db.update(ticket).set({ slaWarnedAt: at(MIN), slaBreachedAt: at(2 * MIN) }).where(eq(ticket.id, t.id)).run();
    db.insert(mailDraft).values({ id: "d1", accountId: "sup", kind: "nuova", to: [], subject: "Re", body: "R", status: "inviata", ticketId: t.id, approvedById: "op2", approvedAt: at(MIN), sentAt: at(5 * MIN), createdAt: NOW, updatedAt: NOW }).run();
    reconcileTicketDrafts(db, at(6 * MIN));
    expect(row(db, t.id)).toMatchObject({ slaWarnedAt: null, slaBreachedAt: null });
    expect(row(db, t.id).firstResponseAt).not.toBeNull();
    // the flags of the resolution deadline survive a second reply
    db.update(ticket).set({ slaWarnedAt: at(7 * MIN) }).where(eq(ticket.id, t.id)).run();
    db.insert(mailDraft).values({ id: "d2", accountId: "sup", kind: "nuova", to: [], subject: "Re", body: "R2", status: "inviata", ticketId: t.id, approvedById: "op2", approvedAt: at(MIN), sentAt: at(9 * MIN), createdAt: NOW, updatedAt: NOW }).run();
    reconcileTicketDrafts(db, at(10 * MIN));
    expect(row(db, t.id).slaWarnedAt?.getTime()).toBe(at(7 * MIN).getTime());
  });
});
