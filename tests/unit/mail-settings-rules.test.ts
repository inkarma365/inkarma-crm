import { describe, expect, it } from "vitest";
import {
  applyMessage,
  categoryRuleCaveat,
  EMPTY_RULE,
  formFromRule,
  ruleFromForm,
  ruleSentence,
  type RuleForm,
} from "@/components/mail/settings/rule-form";
import { ruleSchema } from "@/domain/mail/validation";

const form: RuleForm = {
  ...EMPTY_RULE,
  conditions: [{ key: "fromAddress", value: " news@example.com " }],
  moveTo: "trash",
  markRead: true,
  setPriority: "0",
};

describe("rule editor", () => {
  it("builds a rule the server accepts, naming it from the first condition", () => {
    const input = ruleFromForm(form);
    expect(input).toMatchObject({
      accountId: null,
      name: "Mittente esatto: news@example.com",
      conditions: { fromAddress: "news@example.com" },
      actions: { moveTo: "trash", markRead: true, setPriority: 0 },
    });
    expect(ruleSchema.safeParse(input).success).toBe(true);
  });

  it("comes back to the same form", () => {
    const input = ruleFromForm({ ...form, accountId: "a1", name: "Newsletter" });
    const back = formFromRule({
      accountId: "a1",
      name: "Newsletter",
      enabled: true,
      conditions: input.conditions as { fromAddress: string },
      actions: input.actions as { moveTo: string; markRead: boolean; setPriority: 0 },
    });
    expect(ruleFromForm(back)).toEqual(input);
  });

  it("says the rule as a sentence", () => {
    expect(ruleSentence({ conditions: { fromDomain: "example.com", category: "newsletter" }, actions: { moveTo: "folder-1" } }, () => "Fornitori")).toMatch(
      /^Quando il dominio del mittente è «example.com» e la categoria è .+, allora sposta in Fornitori\.$/,
    );
    expect(ruleSentence({ conditions: { subjectContains: "offerta" }, actions: { markRead: true, notify: true } }, () => null)).toBe(
      "Quando l'oggetto contiene «offerta», allora segna come letta, avvisa con una notifica.",
    );
  });

  it("warns when a category rule moves mail", () => {
    expect(categoryRuleCaveat({ ...form, conditions: [{ key: "category", value: "newsletter" }] })).toBe(true);
    expect(categoryRuleCaveat(form)).toBe(false);
  });

  it("sums up what «Applica ora» did", () => {
    expect(applyMessage({ matched: 0, moved: 0, markedRead: 0, updated: 0, failed: 0 })).toBe("Nessuna email in arrivo corrisponde");
    expect(applyMessage({ matched: 3, moved: 2, markedRead: 1, updated: 0, failed: 1 })).toBe(
      "3 email corrispondono: 2 spostate, 1 segnata come letta, 1 non riuscita",
    );
  });
});
