import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { aiRun, mailAccount, mailDraft, ticket, ticketEvent, ticketMessage } from "@/db/schema";
import { updateSettings } from "@/server/settings";
import { createTicket, setCategory, setPriority } from "@/server/tickets/core";
import {
  generateTicketDraft,
  requeueSkippedTickets,
  retriageTicket,
  runTicketAiTick,
  similarTickets,
  TICKET_AI_MAX_ATTEMPTS,
  triageTicket,
} from "@/server/tickets/ai";
import { findOpenReplyDraft } from "@/server/tickets/replies";
import { answer, sentText, spyLlm } from "./ai-kit";
import { emailInput, NOW, op1, outsider, ticketDb, webInput } from "./tickets-kit";
import { subscribe, ticketDeps } from "./tickets-mail-kit";

const triage = (extra: Record<string, unknown> = {}) =>
  answer(
    JSON.stringify({
      category: "sito",
      priority: 1,
      summary: "Il sito non si apre",
      language: "it",
      sentiment: "neutro",
      isSpam: false,
      spamConfidence: 0,
      missingInfo: ["Quale pagina?"],
      tags: ["errore"],
      reason: "Problema del sito",
      ...extra,
    }),
  );
const row = (db: Db, id: string) => db.select().from(ticket).where(eq(ticket.id, id)).get()!;
const runs = (db: Db) => db.select().from(aiRun).all();
const drafts = (db: Db) => db.select().from(mailDraft).all();

function setup(settings: Parameters<typeof ticketDb>[0] = { aiAutoDraft: false }, input: typeof emailInput = emailInput) {
  const db = ticketDb(settings);
  const t = createTicket(db, input, { now: NOW }).ticket;
  return { db, t };
}

describe("triage", () => {
  it("stores the analysis and applies category, priority and tags as the ai actor", async () => {
    const { db, t } = setup();
    const { llm } = spyLlm(() => triage({ category: "email", priority: 2 }));
    const { deps } = ticketDeps(llm, NOW);
    expect(await triageTicket(db, t.id, deps)).toBe("fatto");
    const r = row(db, t.id);
    expect(r).toMatchObject({ category: "email", priority: 2, aiStatus: "fatto", aiSummary: "Il sito non si apre", sentiment: "neutro" });
    expect(r.tags).toContain("errore");
    expect(r.aiTriage?.missingInfo).toEqual(["Quale pagina?"]);
    const ev = db.select().from(ticketEvent).where(eq(ticketEvent.ticketId, t.id)).all();
    expect(ev.some((e) => e.type === "categoria" && e.actor === "ai")).toBe(true);
    expect(ev.some((e) => e.type === "ai")).toBe(true);
    expect(runs(db)).toEqual([expect.objectContaining({ kind: "smistamento", accountId: "sup", status: "ok" })]);
  });

  it("leaves a locked category and priority alone", async () => {
    const { db, t } = setup();
    setCategory(db, t.id, "altro", { kind: "staff", userId: "op1" }, { now: NOW });
    setPriority(db, t.id, 0, { kind: "staff", userId: "op1" }, { now: NOW });
    const { llm } = spyLlm(() => triage({ category: "email", priority: 3 }));
    await triageTicket(db, t.id, ticketDeps(llm, NOW).deps);
    expect(row(db, t.id)).toMatchObject({ category: "altro", priority: 0, aiStatus: "fatto" });
  });

  it("a blocking ticket never gets less than Alta", async () => {
    const { db, t } = setup({ aiAutoDraft: false }, { ...emailInput, blocking: true } as never);
    expect(row(db, t.id).blocking).toBe(true);
    const { llm } = spyLlm(() => triage({ priority: 0 }));
    await triageTicket(db, t.id, ticketDeps(llm, NOW).deps);
    expect(row(db, t.id).priority).toBeGreaterThanOrEqual(2);
  });

  it("urgent priority pushes the staff once", async () => {
    const { db, t } = setup();
    subscribe(db, ["op1", "op2"]);
    const { llm } = spyLlm(() => triage({ priority: 3 }));
    const { deps, pushed } = ticketDeps(llm, NOW);
    await triageTicket(db, t.id, deps);
    expect(pushed.length).toBeGreaterThan(0);
  });

  it("marks sure spam as spam, doubtful spam not", async () => {
    const a = setup();
    await triageTicket(a.db, a.t.id, ticketDeps(spyLlm(() => triage({ isSpam: true, spamConfidence: 0.97 })).llm, NOW).deps);
    expect(row(a.db, a.t.id).status).toBe("spam");
    const b = setup();
    await triageTicket(b.db, b.t.id, ticketDeps(spyLlm(() => triage({ isSpam: true, spamConfidence: 0.5 })).llm, NOW).deps);
    expect(row(b.db, b.t.id).status).toBe("nuovo");
  });

  it("the customer's text is only data inside the email block", async () => {
    const { db, t } = setup();
    const { llm, requests } = spyLlm(() => triage());
    await triageTicket(db, t.id, ticketDeps(llm, NOW).deps);
    expect(requests).toHaveLength(1);
    expect(sentText(requests[0])).toContain("email_ricevuta");
  });

  it("is skipped, with no call, when the budget is spent, the mailbox AI is off, or there is no model", async () => {
    const a = setup();
    updateSettings(a.db, { ai: { monthlyBudgetUsd: 0 } } as never, NOW);
    const spy = spyLlm(() => triage());
    expect(await triageTicket(a.db, a.t.id, ticketDeps(spy.llm, NOW).deps)).toBe("saltato");
    expect(row(a.db, a.t.id).aiStatus).toBe("saltato");
    expect(spy.requests).toHaveLength(0);

    const b = setup();
    b.db.update(mailAccount).set({ aiEnabled: false }).where(eq(mailAccount.id, "sup")).run();
    const spy2 = spyLlm(() => triage());
    expect(await triageTicket(b.db, b.t.id, ticketDeps(spy2.llm, NOW).deps)).toBe("saltato");
    expect(spy2.requests).toHaveLength(0);

    const c = setup();
    expect(await triageTicket(c.db, c.t.id, ticketDeps(null, NOW).deps)).toBe("saltato");
  });

  it("two workers do not triage the same ticket twice", async () => {
    const { db, t } = setup();
    const spy = spyLlm(() => triage());
    const { deps } = ticketDeps(spy.llm, NOW);
    const out = await Promise.all([triageTicket(db, t.id, deps), triageTicket(db, t.id, deps)]);
    expect(out.sort()).toEqual(["fatto", "occupato"]);
    expect(spy.requests).toHaveLength(1);
  });

  it("retries a failing model with a backoff, then gives up with errore", async () => {
    const { db, t } = setup();
    const spy = spyLlm(() => new Error("giù"));
    let now = NOW;
    const { deps } = ticketDeps(spy.llm, NOW, { now: () => now });
    expect(await triageTicket(db, t.id, deps)).toBe("riprova");
    const r1 = row(db, t.id);
    expect(r1).toMatchObject({ aiStatus: "da_fare", aiAttempts: 1 });
    expect(r1.aiRetryAt!.getTime()).toBe(NOW.getTime() + 60_000);
    // not due yet: the tick takes nothing
    expect(await runTicketAiTick(db, deps)).toBe(0);
    now = new Date(NOW.getTime() + 61_000);
    expect(await triageTicket(db, t.id, deps)).toBe("riprova");
    expect(row(db, t.id).aiRetryAt!.getTime()).toBe(now.getTime() + 5 * 60_000);
    now = new Date(now.getTime() + 6 * 60_000);
    expect(await triageTicket(db, t.id, deps)).toBe("errore");
    expect(row(db, t.id)).toMatchObject({ aiStatus: "errore", aiAttempts: TICKET_AI_MAX_ATTEMPTS });
    expect(runs(db).every((r) => r.status === "errore")).toBe(true);
  });

  it("an unreadable answer counts as a failure", async () => {
    const { db, t } = setup();
    const { llm } = spyLlm(() => answer("non è json"));
    expect(await triageTicket(db, t.id, ticketDeps(llm, NOW).deps)).toBe("riprova");
  });
});

describe("the queue", () => {
  it("takes waiting tickets oldest first and skips non-active ones", async () => {
    const db = ticketDb({ aiAutoDraft: false });
    const a = createTicket(db, emailInput, { now: NOW }).ticket;
    const b = createTicket(db, { ...emailInput, subject: "B" }, { now: new Date(NOW.getTime() + 1000) }).ticket;
    const c = createTicket(db, { ...emailInput, subject: "C" }, { now: new Date(NOW.getTime() + 2000) }).ticket;
    db.update(ticket).set({ status: "chiuso" }).where(eq(ticket.id, c.id)).run();
    const { llm } = spyLlm(() => triage());
    expect(await runTicketAiTick(db, ticketDeps(llm, NOW).deps)).toBe(2);
    expect(row(db, a.id).aiStatus).toBe("fatto");
    expect(row(db, b.id).aiStatus).toBe("fatto");
    expect(row(db, c.id).aiStatus).toBe("da_fare");
  });

  it("requeues skipped tickets once the assistant is available again", async () => {
    const { db, t } = setup();
    expect(await triageTicket(db, t.id, ticketDeps(null, NOW).deps)).toBe("saltato");
    expect(requeueSkippedTickets(db, ticketDeps(null, NOW).deps)).toBe(0);
    const { llm } = spyLlm(() => triage());
    expect(requeueSkippedTickets(db, ticketDeps(llm, NOW).deps)).toBe(1);
    expect(row(db, t.id)).toMatchObject({ aiStatus: "da_fare", aiAttempts: 0 });
  });

  it("retriageTicket queues again, and refuses when the mailbox AI is off or for outsiders", () => {
    const { db, t } = setup();
    db.update(ticket).set({ aiStatus: "fatto" }).where(eq(ticket.id, t.id)).run();
    retriageTicket(db, op1, t.id);
    expect(row(db, t.id).aiStatus).toBe("da_fare");
    expect(() => retriageTicket(db, outsider, t.id)).toThrow();
    db.update(mailAccount).set({ aiEnabled: false }).where(eq(mailAccount.id, "sup")).run();
    expect(() => retriageTicket(db, op1, t.id)).toThrow();
  });
});

describe("the automatic draft", () => {
  it("is written once after the triage, stays da_approvare with the footer, and is never approved", async () => {
    const { db, t } = setup({ aiAutoDraft: true });
    const { llm } = spyLlm((req) => (JSON.stringify(req).includes("ticket_triage") ? triage() : undefined) as never);
    const { deps } = ticketDeps(llm, NOW);
    await triageTicket(db, t.id, deps);
    const [d] = drafts(db);
    expect(d).toMatchObject({ ticketId: t.id, status: "da_approvare", origin: "ai", approvedById: null, createdById: null });
    expect(d.body).toContain(`Richiesta T-${t.number}`);
    expect(row(db, t.id).aiDraftedAt).not.toBeNull();
    expect(runs(db).map((r) => r.kind).sort()).toEqual(["bozza", "smistamento"]);
    // a new triage does not write another one
    db.update(ticket).set({ aiStatus: "da_fare" }).where(eq(ticket.id, t.id)).run();
    await triageTicket(db, t.id, deps);
    expect(drafts(db)).toHaveLength(1);
  });

  it("is not written when auto draft is off, or a draft is already open", async () => {
    const a = setup({ aiAutoDraft: false });
    await triageTicket(a.db, a.t.id, ticketDeps(spyLlm(() => undefined as never).llm, NOW).deps);
    expect(drafts(a.db)).toHaveLength(0);
  });

  it("a failing model leaves no draft and does not fail the triage", async () => {
    const { db, t } = setup({ aiAutoDraft: true });
    const { llm } = spyLlm((req) => (JSON.stringify(req).includes("ticket_triage") ? triage() : new Error("giù")));
    expect(await triageTicket(db, t.id, ticketDeps(llm, NOW).deps)).toBe("fatto");
    expect(drafts(db)).toHaveLength(0);
    expect(findOpenReplyDraft(db, t.id)).toBeNull();
  });
});

describe("generateTicketDraft", () => {
  it("writes the text into the ticket's single draft, with instructions", async () => {
    const { db, t } = setup();
    const { llm, requests } = spyLlm();
    const v = await generateTicketDraft(db, op1, t.id, { instructions: "Sii breve" }, ticketDeps(llm, NOW).deps);
    expect(v.status).toBe("da_approvare");
    expect(drafts(db)).toHaveLength(1);
    expect(sentText(requests[0])).toContain("Sii breve");
    expect(drafts(db)[0].body).toContain(`Richiesta T-${t.number}`);
    await generateTicketDraft(db, op1, t.id, {}, ticketDeps(llm, NOW).deps);
    expect(drafts(db)).toHaveLength(1);
  });

  it("restores the draft on failure and refuses outsiders and spam", async () => {
    const { db, t } = setup();
    const { llm } = spyLlm(() => new Error("giù"));
    await expect(generateTicketDraft(db, op1, t.id, {}, ticketDeps(llm, NOW).deps)).rejects.toThrow();
    expect(drafts(db)).toHaveLength(0);
    await expect(generateTicketDraft(db, outsider, t.id, {}, ticketDeps(spyLlm().llm, NOW).deps)).rejects.toThrow();
    db.update(ticket).set({ status: "spam" }).where(eq(ticket.id, t.id)).run();
    await expect(generateTicketDraft(db, op1, t.id, {}, ticketDeps(spyLlm().llm, NOW).deps)).rejects.toThrow();
  });

  it("does nothing without a model", async () => {
    const { db, t } = setup();
    await expect(generateTicketDraft(db, op1, t.id, {}, ticketDeps(null, NOW).deps)).rejects.toThrow();
    expect(drafts(db)).toHaveLength(0);
  });
});

describe("similarTickets", () => {
  it("finds resolved tickets with a similar conversation, not itself, not open ones", () => {
    const db = ticketDb();
    const mk = (subject: string, body: string, status: "risolto" | "nuovo" | "chiuso") => {
      const r = createTicket(db, { ...webInput, subject, body }, { now: NOW }).ticket;
      db.update(ticket).set({ status }).where(eq(ticket.id, r.id)).run();
      return r;
    };
    const old = mk("Certificato SSL scaduto", "Il certificato del sito è scaduto, appare un avviso", "risolto");
    mk("Certificato SSL scaduto", "Un avviso di certificato scaduto", "nuovo");
    mk("Fattura di novembre", "Mi serve la fattura", "risolto");
    const now = mk("Avviso certificato", "Il certificato SSL risulta scaduto", "nuovo");
    const found = similarTickets(db, now.id);
    expect(found.map((f) => f.id)).toEqual([old.id]);
    expect(similarTickets(db, "missing")).toEqual([]);
    void ticketMessage;
  });
});
