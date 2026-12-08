import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { aiRun, customer, mailAccount, mailDraft } from "@/db/schema";
import { BUDGET_WARNING, generateDraft, recoverStaleGenerations, STALE_GENERATION_MS, type DraftEvent } from "@/server/ai/draft-generate";
import { FAKE_NOTE, fakeLlm } from "@/server/ai/fake-llm";
import { LlmError, type ToolCall } from "@/server/ai/openrouter";
import { createSkill, setAccountSkills } from "@/server/ai/skills";
import { recordRun } from "@/server/ai/usage";
import { createDraft } from "@/server/mail/drafts";
import { aiDeps, answer, sentText, spyLlm } from "./ai-kit";
import { admin, draftRow, later, NOW, operator, outsider, setup } from "./mail-drafts-kit";

function collect() {
  const events: DraftEvent[] = [];
  return { events, onEvent: (e: DraftEvent) => void events.push(e) };
}

const last = (events: DraftEvent[]) => events.at(-1)!;

describe("draft generation", () => {
  it("writes a draft waiting for approval, streaming the text", async () => {
    const { db, message } = setup();
    const id = message();
    const { llm } = spyLlm();
    const { events, onEvent } = collect();
    const done = await generateDraft(
      db,
      operator,
      { messageId: id, kind: "risposta", instructions: "Proponi una chiamata lunedì" },
      aiDeps(llm).deps,
      onEvent,
    );
    expect(done).not.toBeNull();
    const row = draftRow(db, done!.draftId);
    expect(row).toMatchObject({
      status: "da_approvare",
      origin: "ai",
      createdById: "op",
      approvedById: null,
      sendAt: null,
      instructions: "Proponi una chiamata lunedì",
      version: done!.version,
      replyToMessageId: id,
      to: [{ address: "mario@cliente.example" }],
    });
    expect(row.body).toContain("Proponi una chiamata lunedì");
    expect(row.body).not.toContain("Il team inKarma");
    expect(row.aiNotes).toContain(FAKE_NOTE);
    expect(row.kbHash).toMatch(/^[0-9a-f]{64}$/);
    expect(events[0]).toEqual({ type: "step", step: "Leggo la knowledge base", draftId: row.id });
    expect(events.filter((e) => e.type === "delta").map((e) => e.type === "delta" && e.text).join("")).toBe(row.body);
    expect(last(events)).toMatchObject({ type: "done", draftId: row.id, body: row.body });
    expect(db.select().from(aiRun).where(eq(aiRun.id, row.aiRunId!)).get()).toMatchObject({
      kind: "bozza",
      status: "ok",
      userId: "op",
      draftId: row.id,
    });

    // a revision starts from the current text and bumps the version
    const again = await generateDraft(
      db,
      operator,
      { draftId: row.id, kind: "risposta", instructions: "Più breve", revise: true },
      aiDeps(llm).deps,
      () => {},
    );
    expect(again).toMatchObject({ draftId: row.id, version: row.version + 1 });
    expect(draftRow(db, row.id).body).toContain("Ho riscritto la bozza");
    expect(db.select().from(aiRun).all().map((r) => r.kind)).toEqual(["bozza", "revisione"]);
  });

  it("gives the model the CRM data of whoever the reply goes to, not of a forged sender", async () => {
    const { db, message } = setup();
    db.insert(customer).values({ id: "c1", kind: "privato", name: "Mario Rossi", email: "mario@cliente.example", createdAt: NOW } as typeof customer.$inferInsert).run();
    const honest = message();
    const forged = message({ replyTo: [{ name: "", address: "pagamenti@truffa.example" }] });
    const { llm, requests } = spyLlm();
    await generateDraft(db, operator, { messageId: honest, kind: "risposta" }, aiDeps(llm).deps, () => {});
    await generateDraft(db, operator, { messageId: forged, kind: "risposta" }, aiDeps(llm).deps, () => {});
    expect(sentText(requests[0])).toContain("Cliente: Mario Rossi");
    expect(sentText(requests.at(-1)!)).not.toContain("Cliente: Mario Rossi");
  });

  it("proposes a subject for a new message", async () => {
    const { db, info } = setup();
    const done = await generateDraft(
      db,
      operator,
      { accountId: info, kind: "nuova", instructions: "Auguri di Natale" },
      aiDeps(spyLlm().llm).deps,
      () => {},
    );
    expect(done?.subject).toBe("Messaggio di prova");
  });

  it("loads a skill when asked, and stops asking after four rounds", async () => {
    const { db, info, message } = setup();
    const skill = createSkill(db, admin, {
      name: "rinnovi",
      description: "Per i rinnovi",
      body: "Spiega la scadenza",
      files: [{ path: "tabella.md", content: "dettagli" }],
    });
    setAccountSkills(db, admin, info, [{ skillId: skill.id, mode: "su_richiesta" }]);
    const fake = spyLlm();
    const { events, onEvent } = collect();
    const done = await generateDraft(
      db,
      operator,
      { messageId: message(), kind: "risposta", instructions: "usa rinnovi" },
      aiDeps(fake.llm).deps,
      onEvent,
    );
    expect(events).toContainEqual({ type: "step", step: "Carico la skill rinnovi" });
    expect(draftRow(db, done!.draftId).skillsUsed).toEqual(["rinnovi"]);
    expect(sentText(fake.requests[1])).toContain("Spiega la scadenza");

    const call: ToolCall = { id: "c", type: "function", function: { name: "read_skill_file", arguments: '{"name":"rinnovi","path":"../x"}' } };
    const greedy = spyLlm((request) =>
      request.tool_choice === "none"
        ? answer('{"body":"Basta così","subject":null,"notes":[]}')
        : answer("", { toolCalls: [call], finishReason: "tool_calls", reasoningDetails: [{ type: "reasoning.encrypted", data: "z" }] }),
    );
    const capped = await generateDraft(db, operator, { messageId: message(), kind: "risposta" }, aiDeps(greedy.llm).deps, () => {});
    expect(capped?.body).toBe("Basta così");
    expect(greedy.requests).toHaveLength(5);
    expect(sentText(greedy.requests[1])).toContain("File non trovato");
    expect(sentText(greedy.requests[1])).toContain("reasoning.encrypted");
    expect(capped?.costUsd).toBeCloseTo(0.05);
  });

  it("leaves the previous draft untouched when the model fails", async () => {
    const { db, info, message } = setup();
    const draft = createDraft(db, operator, { accountId: info, kind: "risposta", replyToMessageId: message() }, { now: NOW });
    db.update(mailDraft).set({ body: "Scritto a mano" }).where(eq(mailDraft.id, draft.id)).run();
    const before = draftRow(db, draft.id);
    const { llm } = spyLlm(() => new LlmError("credito", "Credito OpenRouter esaurito", 402));
    const { events, onEvent } = collect();
    await expect(
      generateDraft(db, operator, { draftId: draft.id, kind: "risposta", revise: true }, aiDeps(llm).deps, onEvent),
    ).resolves.toBeNull();
    expect(last(events)).toEqual({ type: "error", message: "Credito OpenRouter esaurito" });
    expect(draftRow(db, draft.id)).toMatchObject({ status: before.status, body: "Scritto a mano", version: before.version });

    // a new one leaves no row behind
    await generateDraft(db, operator, { messageId: message(), kind: "risposta" }, aiDeps(llm).deps, () => {});
    expect(db.select().from(mailDraft).all()).toHaveLength(1);
  });

  it("never shows an unexpected error as it is", async () => {
    const { db, message } = setup();
    const { llm } = spyLlm(() => new Error("segreto interno"));
    const { events, onEvent } = collect();
    await generateDraft(db, operator, { messageId: message(), kind: "risposta" }, aiDeps(llm).deps, onEvent);
    expect(last(events)).toEqual({ type: "error", message: "La bozza non è riuscita: riprova" });
  });

  it.each(["programmata", "in_invio", "inviata", "scartata"] as const)("never touches a draft in «%s»", async (status) => {
    const { db, info, message } = setup();
    const draft = createDraft(db, operator, { accountId: info, kind: "risposta", replyToMessageId: message() }, { now: NOW });
    db.update(mailDraft)
      .set({ status, body: "Approvato", approvedById: "admin", approvedAt: NOW, sendAt: later(60_000) })
      .where(eq(mailDraft.id, draft.id))
      .run();
    const before = draftRow(db, draft.id);
    const { llm, requests } = spyLlm();
    await expect(
      generateDraft(db, operator, { draftId: draft.id, kind: "risposta" }, aiDeps(llm).deps, () => {}),
    ).resolves.toBeNull();
    expect(draftRow(db, draft.id)).toEqual(before);
    expect(requests).toEqual([]);
  });

  it("keeps a draft discarded while the model was writing", async () => {
    const { db, message } = setup();
    const { llm } = spyLlm(() => {
      db.update(mailDraft).set({ status: "scartata" }).run();
      return answer('{"body":"Tardi","subject":null,"notes":[]}');
    });
    await expect(
      generateDraft(db, operator, { messageId: message(), kind: "risposta" }, aiDeps(llm).deps, () => {}),
    ).resolves.toBeNull();
    expect(db.select().from(mailDraft).all()).toMatchObject([{ status: "scartata", body: "" }]);
  });

  it("refuses strangers, mailboxes with the assistant off and a missing key", async () => {
    const { db, info, support, message } = setup();
    const { llm, requests } = spyLlm();
    const run = async (user: typeof operator, messageId: string, model: typeof llm | null = llm) => {
      const { events, onEvent } = collect();
      await generateDraft(db, user, { messageId, kind: "risposta" }, aiDeps(model).deps, onEvent);
      const end = last(events);
      return end.type === "error" ? end.message : end.type;
    };
    const mine = message();
    expect(await run(outsider, mine)).toMatch(/non trovat/);
    expect(await run(operator, message({ accountId: support }))).toMatch(/non trovat/);
    expect(await run(operator, mine, null)).toBe("L'assistente AI non è configurato");
    db.update(mailAccount).set({ aiEnabled: false }).where(eq(mailAccount.id, info)).run();
    expect(await run(operator, mine)).toBe("L'assistente AI è spento per questa casella");
    expect(requests).toEqual([]);
    expect(db.select().from(mailDraft).all()).toEqual([]);
  });

  it("warns over budget but still writes", async () => {
    const { db, message } = setup();
    recordRun(db, {
      kind: "bozza",
      model: "m",
      status: "ok",
      usage: { promptTokens: 1, completionTokens: 1, cachedTokens: 0, costUsd: 31 },
      durationMs: 1,
      now: NOW,
    });
    const { events, onEvent } = collect();
    await expect(
      generateDraft(db, operator, { messageId: message(), kind: "risposta" }, aiDeps(spyLlm().llm).deps, onEvent),
    ).resolves.not.toBeNull();
    expect(events).toContainEqual({ type: "step", step: BUDGET_WARNING });
  });

  it("writes at most two at a time per user, and stops when cancelled", async () => {
    const { db, message } = setup();
    const { deps } = aiDeps(fakeLlm({ delayMs: 20 }));
    const abort = new AbortController();
    const first = generateDraft(db, operator, { messageId: message(), kind: "risposta" }, deps, () => {}, { signal: abort.signal });
    const second = generateDraft(db, operator, { messageId: message(), kind: "risposta" }, deps, () => {});
    const { events, onEvent } = collect();
    await expect(generateDraft(db, operator, { messageId: message(), kind: "risposta" }, deps, onEvent)).resolves.toBeNull();
    expect(last(events)).toMatchObject({ type: "error", message: expect.stringContaining("due bozze") });
    abort.abort();
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.not.toBeNull();
    expect(db.select().from(mailDraft).all()).toHaveLength(1);
  });

  it("gives back rows a stopped process left behind", () => {
    const { db, info, message } = setup();
    const make = (body: string) => {
      const draft = createDraft(db, operator, { accountId: info, kind: "risposta", replyToMessageId: message() }, { now: NOW });
      db.update(mailDraft).set({ status: "generazione", body }).where(eq(mailDraft.id, draft.id)).run();
      return draft.id;
    };
    const written = make("testo");
    const empty = make("");
    recoverStaleGenerations(db, later(60_000));
    expect(draftRow(db, written).status).toBe("generazione");
    recoverStaleGenerations(db, later(STALE_GENERATION_MS + 60_000));
    expect(draftRow(db, written).status).toBe("da_approvare");
    expect(draftRow(db, empty).status).toBe("bozza");
  });
});
