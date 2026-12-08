import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { mailMessage, mailRule } from "@/db/schema";
import {
  applyRuleNow,
  createRule,
  createRuleFromSuggestion,
  deleteRule,
  listRules,
  previewRuleMatches,
  reorderRules,
  setRuleEnabled,
  updateRule,
  type MailActionsPort,
} from "@/server/mail/rules-service";
import { admin, NOW, operator, outsider, setup } from "./mail-drafts-kit";

const RULE = { name: "Fatture", conditions: { fromDomain: "fornitore.example" }, actions: { setCategory: "amministrazione" as const } };

function inbox() {
  const kit = setup();
  const from = { fromAddress: "conti@fornitore.example", fromName: "Fornitore", triageStatus: "da_fare" as const };
  const unread = kit.message(from);
  const read = kit.message({ ...from, seen: true });
  const corrected = kit.message({ ...from, category: "cliente", triageSource: "utente" });
  kit.message({ ...from, folder: "archive" });
  const elsewhere = kit.message({ ...from, accountId: kit.support });
  kit.message();
  const get = (id: string) => kit.db.select().from(mailMessage).where(eq(mailMessage.id, id)).get()!;
  return { ...kit, unread, read, corrected, elsewhere, get };
}

function recordingActions() {
  const calls: unknown[][] = [];
  const done = (ids: string[]) => ({ ok: ids, failed: [] });
  const actions: MailActionsPort = {
    markRead: async (_d, _u, ids, seen) => (calls.push(["markRead", [...ids].sort(), seen]), done(ids)),
    archive: async (_d, _u, ids) => (calls.push(["archive", [...ids].sort()]), done(ids)),
    trash: async (_d, _u, ids) => (calls.push(["trash", [...ids].sort()]), done(ids)),
    moveTo: async (_d, _u, ids, folderId) => (calls.push(["moveTo", [...ids].sort(), folderId]), done(ids)),
  };
  return { actions, calls };
}

describe("managing rules", () => {
  it("is for administrators; operators read those of their mailboxes", () => {
    const { db, info, support } = setup();
    expect(() => createRule(db, operator, RULE)).toThrow();
    const all = createRule(db, admin, RULE);
    const mine = createRule(db, admin, { ...RULE, name: "Info", accountId: info });
    createRule(db, admin, { ...RULE, name: "Supporto", accountId: support });
    expect(listRules(db, admin)).toHaveLength(3);
    expect(listRules(db, operator).map((r) => r.id)).toEqual([all.id, mine.id]);
    expect(listRules(db, outsider)).toEqual([]);
    for (const run of [
      () => updateRule(db, operator, all.id, RULE),
      () => setRuleEnabled(db, operator, all.id, false),
      () => deleteRule(db, operator, all.id),
      () => reorderRules(db, operator, [all.id]),
    ]) {
      expect(run).toThrow();
    }
  });

  it("edits, orders, disables and deletes", () => {
    const { db } = setup();
    const a = createRule(db, admin, RULE);
    const b = createRule(db, admin, { ...RULE, name: "B" });
    expect([a.sortOrder, b.sortOrder]).toEqual([0, 1]);
    reorderRules(db, admin, [b.id, a.id]);
    expect(listRules(db, admin).map((r) => r.name)).toEqual(["B", "Fatture"]);
    expect(() => reorderRules(db, admin, [a.id])).toThrow("ricarica");
    db.update(mailRule).set({ origin: "blocco", hits: 4 }).where(eq(mailRule.id, a.id)).run();
    expect(updateRule(db, admin, a.id, { ...RULE, name: "Nuovo" })).toMatchObject({ name: "Nuovo", origin: "blocco", hits: 4 });
    expect(setRuleEnabled(db, admin, a.id, false).enabled).toBe(false);
    deleteRule(db, admin, a.id);
    expect(() => deleteRule(db, admin, a.id)).toThrow("Regola non trovata");
  });

  it("checks conditions and the destination folder", () => {
    const { db, info, support, folders } = setup();
    expect(() => createRule(db, admin, { ...RULE, conditions: {} })).toThrow();
    expect(() => createRule(db, admin, { ...RULE, accountId: "manca" })).toThrow("Casella non trovata");
    const move = (accountId: string | null, moveTo: string) => () => createRule(db, admin, { ...RULE, accountId, actions: { moveTo } });
    expect(move(info, folders[`${support}:archive`])).toThrow("cartella di destinazione");
    expect(move(null, folders[`${info}:archive`])).toThrow();
    expect(move(info, folders[`${info}:archive`])).not.toThrow();
  });

  it("turns a suggestion into a rule once", () => {
    const { db, info } = setup();
    const suggestion = { fromAddress: "Conti@Fornitore.example", accountId: info, category: "amministrazione" as const };
    const rule = createRuleFromSuggestion(db, admin, suggestion);
    expect(rule).toMatchObject({
      origin: "suggerita",
      conditions: { fromAddress: "conti@fornitore.example" },
      actions: { setCategory: "amministrazione" },
    });
    expect(createRuleFromSuggestion(db, admin, suggestion).id).toBe(rule.id);
    expect(() => createRuleFromSuggestion(db, admin, { ...suggestion, fromAddress: "no" })).toThrow("non valido");
  });
});

describe("preview and apply", () => {
  it("counts the inbox matches the user can see", () => {
    const { db, info, support } = inbox();
    const conditions = { fromDomain: "fornitore.example" };
    expect(previewRuleMatches(db, admin, { conditions })).toBe(4);
    expect(previewRuleMatches(db, operator, { conditions })).toBe(3);
    expect(previewRuleMatches(db, admin, { accountId: support, conditions })).toBe(1);
    expect(() => previewRuleMatches(db, operator, { accountId: support, conditions })).toThrow("Casella non trovata");
    expect(previewRuleMatches(db, admin, { accountId: info, conditions: {} })).toBe(0);
  });

  it("sets category and importance, keeping what a person corrected", async () => {
    const { db, info, unread, read, corrected, elsewhere, get } = inbox();
    const rule = createRule(db, admin, {
      ...RULE,
      accountId: info,
      actions: { setCategory: "amministrazione", setPriority: 0, skipAi: true, markRead: true },
    });
    const { actions, calls } = recordingActions();
    const result = await applyRuleNow(db, admin, rule.id, { actions, now: NOW });
    expect(result).toEqual({ matched: 3, moved: 0, markedRead: 2, updated: 3, failed: 0 });
    expect(get(unread)).toMatchObject({ category: "amministrazione", priority: 0, triageSource: "regola", triageStatus: "saltato" });
    expect(get(read).category).toBe("amministrazione");
    expect(get(corrected)).toMatchObject({ category: "cliente", triageSource: "utente" });
    expect(get(elsewhere).category).toBeNull();
    expect(calls).toEqual([["markRead", [unread, corrected].sort(), true]]);
    expect(db.select().from(mailRule).get()).toMatchObject({ hits: 3, lastHitAt: NOW });
  });

  it.each([
    ["trash", "trash"],
    ["archive", "archive"],
  ])("moves to %s through the mailbox actions", async (moveTo, call) => {
    const { db, unread, read, corrected, elsewhere } = inbox();
    const rule = createRule(db, admin, { ...RULE, actions: { moveTo } });
    const { actions, calls } = recordingActions();
    expect(await applyRuleNow(db, admin, rule.id, { actions })).toMatchObject({ matched: 4, moved: 4, updated: 0 });
    expect(calls).toEqual([[call, [unread, read, corrected, elsewhere].sort()]]);
  });

  it("moves to each mailbox's own folder and counts what failed", async () => {
    const { db, folders, info, support, elsewhere } = inbox();
    const rule = createRule(db, admin, { ...RULE, actions: { moveTo: "junk" } });
    const { actions, calls } = recordingActions();
    actions.moveTo = async (_d, _u, ids, folderId) => {
      calls.push([folderId]);
      return folderId === folders[`${support}:junk`]
        ? { ok: [], failed: ids.map((id) => ({ id, error: "no" })) }
        : { ok: ids, failed: [] };
    };
    expect(await applyRuleNow(db, admin, rule.id, { actions })).toMatchObject({ matched: 4, moved: 3, failed: 1 });
    expect(calls.map((c) => c[0]).sort()).toEqual([folders[`${info}:junk`], folders[`${support}:junk`]].sort());
    expect(elsewhere).toBeTruthy();
    await expect(applyRuleNow(db, operator, rule.id, { actions })).rejects.toThrow();
  });
});
