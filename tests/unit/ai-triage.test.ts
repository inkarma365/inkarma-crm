import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { aiRun, mailAccount, mailDraft, mailFeedback, mailMessage, pushSubscription, user as userTable } from "@/db/schema";
import { LlmError } from "@/server/ai/openrouter";
import { testModel } from "@/server/ai/test-run";
import { retriage, ruleSuggestions, triageMessage } from "@/server/ai/triage";
import { runTriageTick, startTriageWorker } from "@/server/ai/triage-worker";
import { monthSpendUsd, recordRun, usageReport } from "@/server/ai/usage";
import { createRule, createRuleFromSuggestion } from "@/server/mail/rules-service";
import { aiDeps, answer, sentText, spyLlm, triageJson } from "./ai-kit";
import { admin, DAY, later, NOW, operator, outsider, setup } from "./mail-drafts-kit";

type Setup = ReturnType<typeof setup>;

function queued(extra: Parameters<Setup["message"]>[0] = {}) {
  const kit = setup();
  const id = kit.message({ triageStatus: "da_fare", receivedAt: later(-60_000), ...extra });
  kit.db.update(userTable).set({ notifyPush: true }).run();
  kit.db
    .insert(pushSubscription)
    .values({ id: "p1", userId: "op", endpoint: "https://push.example.com/1", p256dh: "k", auth: "a", createdAt: NOW })
    .run();
  const row = () => kit.db.select().from(mailMessage).where(eq(mailMessage.id, id)).get()!;
  const account = (values: Partial<typeof mailAccount.$inferInsert>) =>
    kit.db.update(mailAccount).set(values).where(eq(mailAccount.id, kit.info)).run();
  const runs = () => kit.db.select().from(aiRun).all();
  return { ...kit, id, row, account, runs };
}

const verdict = (extra: Record<string, unknown> = {}) => spyLlm(() => answer(triageJson(extra)));

describe("triage", () => {
  it("saves the verdict of the model, with its cost", async () => {
    const { db, id, row, runs, account } = queued();
    account({ autoDraft: "mai" });
    const { llm, requests } = verdict({ needsReply: true });
    const { deps } = aiDeps(llm);
    await expect(triageMessage(db, id, deps)).resolves.toBe("fatto");
    expect(row()).toMatchObject({
      category: "commerciale",
      priority: 2,
      needsReply: true,
      summary: "Chiede un preventivo",
      triageStatus: "fatto",
      triageSource: "ai",
      triageRetryAt: null,
    });
    expect(requests[0].model).toBe("google/gemini-3.5-flash-lite");
    expect(runs()).toMatchObject([{ kind: "smistamento", status: "ok", costUsd: 0.01, messageId: id, userId: null }]);
    // not waiting any more
    await expect(triageMessage(db, id, deps)).resolves.toBe("occupato");
  });

  it("decides certain spam and empty system notices without the model, and moves the spam", async () => {
    const spam = queued({ spamScore: 18 });
    spam.account({ spamAction: "sposta" });
    const { llm, requests } = verdict();
    const kit = aiDeps(llm);
    await triageMessage(spam.db, spam.id, kit.deps);
    expect(spam.row()).toMatchObject({ category: "spam", priority: 0, triageSource: "euristica" });
    expect(kit.moved).toEqual([[spam.id, spam.folders[`${spam.info}:junk`]]]);
    expect(kit.pushed).toEqual([]);

    const notice = queued({ fromAddress: "no-reply@servizio.example", bodyText: "https://servizio.example/x" });
    await triageMessage(notice.db, notice.id, kit.deps);
    expect(notice.row()).toMatchObject({ category: "notifica", priority: 1, needsReply: false });
    expect(requests).toEqual([]);
  });

  it.each([
    [{ confidence: 0.95 }, "sposta", true],
    [{ confidence: 0.8 }, "sposta", false],
    [{ confidence: 0.95 }, "etichetta", false],
  ] as const)("moves to Junk only when sure and asked to (%o, %s)", async (extra, spamAction, moves) => {
    const { db, id, account } = queued();
    account({ spamAction });
    const kit = aiDeps(verdict({ category: "spam", isSpam: true, priority: 0, ...extra }).llm);
    await triageMessage(db, id, kit.deps);
    expect(kit.moved.length > 0).toBe(moves);
    expect(kit.pushed).toEqual([]);
  });

  it.each([
    ["nessuna", 3, false],
    ["urgenti", 2, false],
    ["urgenti", 3, true],
    ["importanti", 1, false],
    ["importanti", 2, true],
    ["tutte", 0, true],
  ] as const)("notifies at level %s with priority %i: %s", async (notifyLevel, priority, notified) => {
    const { db, id, account } = queued();
    account({ notifyLevel });
    const kit = aiDeps(verdict({ priority }).llm);
    await triageMessage(db, id, kit.deps);
    expect(kit.pushed).toEqual(
      notified ? [{ title: "Mario Rossi", body: "Chiede un preventivo", url: `/posta?m=${id}`, tag: expect.stringMatching(/^mail:/) }] : [],
    );
  });

  it("stays silent for mail already read, old, or when a rule says so", async () => {
    for (const extra of [{ seen: true }, { receivedAt: later(-3 * DAY) }]) {
      const { db, id } = queued(extra);
      const kit = aiDeps(verdict({ priority: 3 }).llm);
      await triageMessage(db, id, kit.deps);
      expect(kit.pushed).toEqual([]);
    }
    const muted = queued();
    createRule(muted.db, admin, { name: "Zitto", conditions: { fromContains: "mario@" }, actions: { notify: false } });
    const kit = aiDeps(verdict({ priority: 3 }).llm);
    await triageMessage(muted.db, muted.id, kit.deps);
    expect(kit.pushed).toEqual([]);
  });

  it("lets a person's correction and the rules win over the model", async () => {
    const mine = queued({ category: "cliente", priority: 1, triageSource: "utente" });
    await triageMessage(mine.db, mine.id, aiDeps(verdict().llm).deps);
    expect(mine.row()).toMatchObject({ category: "cliente", priority: 1, triageSource: "utente", summary: "Chiede un preventivo" });

    const ruled = queued();
    createRule(ruled.db, admin, {
      name: "Fornitore",
      conditions: { fromContains: "mario@" },
      actions: { setCategory: "fornitore", setPriority: 1 },
    });
    await triageMessage(ruled.db, ruled.id, aiDeps(verdict().llm).deps);
    expect(ruled.row()).toMatchObject({ category: "fornitore", priority: 1, triageSource: "regola" });
  });

  it("applies the move and the read flag of rules about a category, once it is known", async () => {
    const filed = queued();
    createRule(filed.db, admin, {
      name: "Preventivi in cartella",
      conditions: { category: "commerciale" },
      actions: { moveTo: "archive", markRead: true },
    });
    const applied: [string, { moveTo?: string; markRead?: boolean }][] = [];
    const kit = aiDeps(verdict({ category: "commerciale", priority: 3 }).llm, {
      applyRuleActions: async (messageId, actions) => {
        applied.push([messageId, actions]);
        return true;
      },
    });
    await triageMessage(filed.db, filed.id, kit.deps);
    expect(applied).toEqual([[filed.id, { moveTo: "archive", markRead: true }]]);
    expect(kit.pushed).toEqual([]); // filed away: no push

    const other = queued();
    createRule(other.db, admin, { name: "Solo newsletter", conditions: { category: "newsletter" }, actions: { moveTo: "archive" } });
    const none: unknown[] = [];
    const kit2 = aiDeps(verdict({ category: "commerciale", priority: 3 }).llm, {
      applyRuleActions: async (...args) => {
        none.push(args);
        return true;
      },
    });
    await triageMessage(other.db, other.id, kit2.deps);
    expect(none).toEqual([]);
    expect(kit2.pushed).toHaveLength(1);
  });

  it("sends nothing out for a mailbox with the assistant off, or over budget", async () => {
    const off = queued({ spamScore: 20 });
    off.account({ aiEnabled: false });
    const { llm, requests } = verdict();
    await expect(triageMessage(off.db, off.id, aiDeps(llm).deps)).resolves.toBe("saltato");

    const broke = queued();
    recordRun(broke.db, {
      kind: "bozza",
      model: "m",
      status: "ok",
      usage: { promptTokens: 1, completionTokens: 1, cachedTokens: 0, costUsd: 30 },
      durationMs: 1,
      now: NOW,
    });
    await expect(triageMessage(broke.db, broke.id, aiDeps(llm).deps)).resolves.toBe("saltato");
    expect(broke.row().triageStatus).toBe("saltato");
    expect(requests).toEqual([]);

    const unset = queued();
    await expect(triageMessage(unset.db, unset.id, aiDeps(null).deps)).resolves.toBe("saltato");
  });

  it("still notifies mail it could not triage, when the mailbox wants everything", async () => {
    for (const [notifyLevel, count] of [["tutte", 1], ["importanti", 0]] as const) {
      const { db, id, account } = queued();
      account({ notifyLevel });
      const kit = aiDeps(null);
      await expect(triageMessage(db, id, kit.deps)).resolves.toBe("saltato");
      expect(kit.pushed).toHaveLength(count);
    }
  });

  it("tries three times with a growing pause, then gives up", async () => {
    const { db, id, row, runs } = queued();
    const { llm } = spyLlm(() => new LlmError("risposta", "Il modello ha risposto in un formato inatteso"));
    const at = (ms: number) => aiDeps(llm, { now: () => later(ms) }).deps;
    await expect(triageMessage(db, id, at(0))).resolves.toBe("riprova");
    expect(row()).toMatchObject({ triageStatus: "da_fare", triageAttempts: 1, triageRetryAt: later(60_000) });
    await expect(triageMessage(db, id, at(30_000))).resolves.toBe("occupato");
    await expect(triageMessage(db, id, at(61_000))).resolves.toBe("riprova");
    await expect(triageMessage(db, id, at(61_000 + 5 * 60_000))).resolves.toBe("errore");
    expect(row().triageStatus).toBe("errore");
    expect(runs().map((r) => [r.status, r.error])).toEqual(Array(3).fill(["errore", "Il modello ha risposto in un formato inatteso"]));
  });

  it("waits out an OpenRouter outage without using up the attempts", async () => {
    const { db, id, row } = queued();
    const { llm } = spyLlm(() => new LlmError("server", "OpenRouter non risponde: riprova tra poco", 503));
    for (let round = 0; round < 5; round++) {
      const now = later(round * 5 * 60_000);
      await expect(triageMessage(db, id, aiDeps(llm, { now: () => now }).deps)).resolves.toBe("riprova");
      expect(row()).toMatchObject({ triageStatus: "da_fare", triageAttempts: 0, triageRetryAt: new Date(now.getTime() + 5 * 60_000) });
    }
    // back online: triaged as usual
    await expect(triageMessage(db, id, aiDeps(verdict().llm, { now: () => later(30 * 60_000) }).deps)).resolves.toBe("fatto");
  });

  it("takes an abandoned claim again, and each message once", async () => {
    const { db, message, row } = queued({ triageStatus: "in_corso", triageRetryAt: later(-1000), triageAttempts: 1 });
    const second = message({ triageStatus: "da_fare" });
    message({ triageStatus: "in_corso", triageRetryAt: later(60_000) });
    message({ triageStatus: "saltato" });
    const { llm, requests } = verdict();
    const { deps } = aiDeps(llm);
    const [a, b] = await Promise.all([runTriageTick(db, deps), runTriageTick(db, deps)]);
    expect(a + b).toBe(2);
    expect(requests).toHaveLength(2);
    expect(row().triageStatus).toBe("fatto");
    expect(db.select().from(mailMessage).where(eq(mailMessage.id, second)).get()?.triageStatus).toBe("fatto");
  });

  it("takes again the mail it skipped without a key, once the assistant is available", async () => {
    const kit = queued();
    await triageMessage(kit.db, kit.id, aiDeps(null).deps);
    expect(kit.row()).toMatchObject({ triageStatus: "saltato", triagedAt: null });
    await runTriageTick(kit.db, aiDeps(null).deps);
    expect(kit.row().triageStatus).toBe("saltato");
    await runTriageTick(kit.db, aiDeps(verdict().llm).deps);
    expect(kit.row()).toMatchObject({ triageStatus: "fatto", summary: "Chiede un preventivo" });

    // the sync's own skips (never taken by the queue) and old mail stay as they are
    const ruled = queued({ triageStatus: "saltato" });
    const old = ruled.message({ triageStatus: "saltato", triageAttempts: 1, receivedAt: later(-4 * DAY) });
    await runTriageTick(ruled.db, aiDeps(verdict().llm).deps);
    expect(ruled.row().triageStatus).toBe("saltato");
    expect(ruled.db.select().from(mailMessage).where(eq(mailMessage.id, old)).get()?.triageStatus).toBe("saltato");

    // a mailbox switched off is not triaged in the background: nobody would see the result
    const off = queued();
    await triageMessage(off.db, off.id, aiDeps(null).deps);
    off.account({ enabled: false });
    await runTriageTick(off.db, aiDeps(verdict().llm).deps);
    expect(off.row().triageStatus).toBe("saltato");
  });

  it("does not start the worker with MAIL_SYNC=off", () => {
    const stop = startTriageWorker(
      () => {
        throw new Error("never");
      },
      () => ({ now: () => NOW }),
      { MAIL_SYNC: "off" },
    );
    stop();
  });

  it("prepares a draft when the mailbox wants one, only once per thread", async () => {
    const { db, id, message, account } = queued();
    account({ autoDraft: "importanti" });
    const { llm } = spyLlm();
    const { deps } = aiDeps(llm);
    // the fake model: «preventivo» → commerciale, importance 2, needs a reply
    await triageMessage(db, id, deps);
    const drafts = db.select().from(mailDraft).all();
    expect(drafts).toMatchObject([{ status: "da_approvare", origin: "ai", createdById: null, approvedById: null, replyToMessageId: id }]);
    const threadId = db.select().from(mailMessage).where(eq(mailMessage.id, id)).get()!.threadId;
    db.update(mailDraft).set({ status: "scartata" }).run();
    const next = message({ triageStatus: "da_fare", threadId });
    await triageMessage(db, next, deps);
    expect(db.select().from(mailDraft).all()).toHaveLength(1);
  });

  it("prepares no draft for a phishing attempt filed under another category", async () => {
    const { db, id, account } = queued();
    account({ autoDraft: "da_rispondere" });
    const { deps } = aiDeps(verdict({ category: "amministrazione", priority: 3, needsReply: true, isPhishing: true }).llm);
    await triageMessage(db, id, deps);
    expect(db.select().from(mailMessage).where(eq(mailMessage.id, id)).get()!.triage?.isPhishing).toBe(true);
    expect(db.select().from(mailDraft).all()).toEqual([]);
  });

  it("«Riprova» after a person's correction neither reopens the reply nor drafts one", async () => {
    const { db, id, row, account } = queued({
      category: "newsletter",
      priority: 2,
      needsReply: false,
      triageSource: "utente",
      triageStatus: "errore",
      triageAttempts: 3,
      triagedAt: later(-60_000),
    });
    account({ autoDraft: "da_rispondere" });
    await expect(retriage(db, admin, id, aiDeps(verdict({ category: "cliente", priority: 3, needsReply: true }).llm).deps)).resolves.toBe("fatto");
    expect(row()).toMatchObject({ category: "newsletter", priority: 2, needsReply: false, triageSource: "utente", summary: "Chiede un preventivo" });
    expect(db.select().from(mailDraft).all()).toEqual([]);
  });

  it("can be asked again by who sees the mailbox", async () => {
    const { db, id, row } = queued({ triageStatus: "errore", triageAttempts: 3 });
    const kit = aiDeps(verdict({ priority: 3 }).llm);
    await expect(retriage(db, outsider, id, kit.deps)).rejects.toThrow("non trovat");
    await expect(retriage(db, operator, id, kit.deps)).resolves.toBe("fatto");
    expect(row()).toMatchObject({ triageStatus: "fatto", priority: 3 });
    expect(kit.pushed).toEqual([]);
  });
});

describe("rule suggestions", () => {
  it("proposes a rule after two corrections of the same sender, until one exists", () => {
    const { db, info, support, message } = setup();
    const correct = (accountId: string, category: "promozione" | "cliente", at: number) =>
      db
        .insert(mailFeedback)
        .values({
          id: `f${at}`,
          accountId,
          messageId: message({ accountId }),
          fromAddress: "news@lista.example",
          subject: "x",
          before: { category: "altro", priority: 1, isSpam: false },
          after: { category, priority: 0, isSpam: false },
          userId: "admin",
          createdAt: later(at),
        })
        .run();
    correct(info, "promozione", 1);
    expect(ruleSuggestions(db, admin)).toEqual([]);
    correct(info, "promozione", 2);
    correct(support, "promozione", 3);
    correct(support, "cliente", 4);
    const expected = { fromAddress: "news@lista.example", accountId: info, category: "promozione", count: 2 };
    expect(ruleSuggestions(db, admin)).toEqual([expected]);
    expect(ruleSuggestions(db, operator)).toEqual([expected]);
    expect(ruleSuggestions(db, outsider)).toEqual([]);
    createRuleFromSuggestion(db, admin, { ...expected, category: "promozione" });
    expect(ruleSuggestions(db, admin)).toEqual([]);
  });
});

describe("model test and usage", () => {
  it("shows triage and draft of one email, saving only the calls", async () => {
    const { db, id, row, info } = queued();
    const { llm, requests } = spyLlm();
    const { deps } = aiDeps(llm);
    await expect(testModel(db, operator, { messageId: id }, deps)).rejects.toThrow();
    const out = await testModel(db, admin, { messageId: id, draftModel: "example/altro", instructions: "Proponi una chiamata" }, deps);
    expect(out.triage).toMatchObject({ ok: true, result: { category: "commerciale" } });
    expect(out.draft).toMatchObject({ ok: true, model: "example/altro" });
    expect(out.draft.ok && out.draft.result.body).toContain("Proponi una chiamata");
    expect(requests.map(sentText).join()).toContain("Proponi una chiamata");
    expect(row()).toMatchObject({ triageStatus: "da_fare", category: null });
    expect(db.select().from(mailDraft).all()).toEqual([]);
    expect(db.select().from(aiRun).all().map((r) => r.kind)).toEqual(["prova", "prova"]);

    const report = usageReport(db, { from: later(-DAY), to: later(DAY) });
    expect(report.byKind).toHaveLength(1);
    expect(report.byAccount).toHaveLength(1);
    expect(report.lastRuns[0]).toMatchObject({ accountName: "Info" });
    expect(monthSpendUsd(db, NOW)).toBeGreaterThan(0);

    db.update(mailAccount).set({ aiEnabled: false }).where(eq(mailAccount.id, info)).run();
    const before = requests.length;
    await expect(testModel(db, admin, { messageId: id }, deps)).rejects.toThrow("spento per questa casella");
    expect(requests).toHaveLength(before);
  });

  it("counts the month as Rome sees it", () => {
    const { db } = setup();
    const spend = (at: string) =>
      recordRun(db, {
        kind: "bozza",
        model: "m",
        status: "ok",
        usage: { promptTokens: 1, completionTokens: 1, cachedTokens: 0, costUsd: 1 },
        durationMs: 1,
        now: new Date(at),
      });
    spend("2026-11-30T22:59:00Z");
    spend("2026-11-30T23:01:00Z");
    spend("2026-12-01T10:00:00Z");
    expect(monthSpendUsd(db, NOW)).toBe(2);
  });
});
