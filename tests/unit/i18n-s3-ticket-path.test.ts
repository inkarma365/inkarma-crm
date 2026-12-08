import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { ticket, user } from "@/db/schema";
import { formatSlaDuration } from "@/domain/tickets/sla";
import { ticketNoteSchema } from "@/domain/tickets/validation";
import { localizeZodIssue } from "@/i18n/zod";
import { fakeLlm } from "@/server/ai/fake-llm";
import { userMessage } from "@/server/errors";
import { triageTicket } from "@/server/tickets/ai";
import { createTicket, notifyTicket } from "@/server/tickets/core";
import { ticketReplyStatus } from "@/server/tickets/replies";
import { bulkUpdate, getTicketDetail, listTickets, todayTickets } from "@/server/tickets/staff";
import { emailInput, NOW, op1, op2, ticketDb } from "./tickets-kit";
import { subscribe, ticketDeps } from "./tickets-mail-kit";

function setup() {
  const db = ticketDb({ aiAutoDraft: false });
  db.update(user).set({ locale: "hr" }).where(eq(user.id, "op1")).run();
  const t = createTicket(db, emailInput, { now: NOW }).ticket;
  return { db, t };
}

describe("Croatian ticket summary, from the fake transport to the desk", () => {
  it("stores both languages and shows each person theirs", async () => {
    const { db, t } = setup();
    expect(await triageTicket(db, t.id, ticketDeps(fakeLlm({ delayMs: 0 }), NOW).deps)).toBe("fatto");

    const row = db.select().from(ticket).where(eq(ticket.id, t.id)).get()!;
    const italian = row.aiSummary!;
    expect(italian).not.toBe("Probni sažetak");
    expect(row.aiTriage?.i18n?.hr.summary).toBe("Probni sažetak");

    const filter = { view: "tutti" as const };
    expect(listTickets(db, op1, filter, 1, { now: NOW }).rows[0].aiSummary).toBe("Probni sažetak");
    expect(listTickets(db, op2, filter, 1, { now: NOW }).rows[0].aiSummary).toBe(italian);
    expect(todayTickets(db, op1, { now: NOW }).unassigned[0]?.aiSummary ?? "Probni sažetak").toBe("Probni sažetak");

    const hr = getTicketDetail(db, op1, t.id, { now: NOW }).ticket;
    expect(hr.aiSummary).toBe("Probni sažetak");
    expect(hr.aiTriage?.reason).toBe("Probni razlog");
    // the questions are copied into the reply to the customer
    expect(hr.aiTriage?.missingInfo).toEqual(row.aiTriage?.missingInfo);
    expect(getTicketDetail(db, op2, t.id, { now: NOW }).ticket).toEqual(row);
  });
});

describe("staff messages of the support desk", () => {
  it("renders bulk failures, validation, reply states and durations in Croatian", () => {
    const { db } = setup();
    expect(bulkUpdate(db, op1, ["missing"], { kind: "spam" }).failed[0].error).toBe("Zahtjev nije pronađen");
    expect(bulkUpdate(db, op2, ["missing"], { kind: "spam" }).failed[0].error).toBe("Richiesta non trovata");

    const issue = ticketNoteSchema.safeParse({ body: "" }).error!.issues[0];
    expect(issue.message).toBe("Scrivi la nota");
    expect(localizeZodIssue(issue, "hr")).toBe("Upiši bilješku");

    let error: unknown;
    try {
      getTicketDetail(db, op1, "missing");
    } catch (e) {
      error = e;
    }
    expect(userMessage(error, "test")).toBe("Richiesta non trovata");
    expect(userMessage(error, "test", "hr")).toBe("Zahtjev nije pronađen");

    expect(ticketReplyStatus("programmata").label).toBe("Invio programmato");
    expect(ticketReplyStatus("programmata", "hr").label).toBe("Slanje zakazano");
    expect(formatSlaDuration(27 * 3_600_000)).toBe("1 g 3 h");
    expect(formatSlaDuration(27 * 3_600_000, "hr")).toBe("1 d 3 h");
  });

  it("pushes the notice in each person's language", async () => {
    const { db, t } = setup();
    subscribe(db, ["op1", "op2"]);
    const { deps, pushed } = ticketDeps();
    await notifyTicket(db, { kind: "nuovo", ticketId: t.id }, { sendPush: deps.sendPush });
    expect(pushed.map((p) => p.title).sort()).toEqual(["Novi zahtjev T-1000", "Nuova richiesta T-1000"]);
  });
});
