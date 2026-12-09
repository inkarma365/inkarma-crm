/**
 * The rule editor's «Quando … allora …» as data (pure): from a stored rule to the form and back, and
 * the sentence the list shows.
 */
import { priorityLabel } from "@/components/mail/client/priority-label";
import { SPECIAL_USES, type Category, type Priority, type RuleActions, type RuleConditions, type SpecialUse } from "@/domain/mail/types";
import type { RuleInput } from "@/domain/mail/validation";
import type { Locale } from "@/i18n/locales";
import labels from "@/i18n/messages/labels";
import messages from "@/i18n/messages/mailset-rules-logic";
import { tFor } from "@/i18n/translate";

/** The label of each field is `field.<key>` of `mailset-rules-logic`, its words in a sentence `clause.<key>`. */
export const CONDITION_FIELDS = [
  { key: "fromAddress", placeholder: "news@example.com" },
  { key: "fromContains", placeholder: "" },
  { key: "fromDomain", placeholder: "example.com" },
  { key: "toContains", placeholder: "info@example.com" },
  { key: "subjectContains", placeholder: "" },
  { key: "listId", placeholder: "news.example.com" },
  { key: "category", placeholder: "" },
] as const satisfies readonly { key: keyof RuleConditions; placeholder: string }[];

/** The example shown in an empty condition. */
export function conditionPlaceholder(key: (typeof CONDITION_FIELDS)[number]["key"], locale: Locale = "it"): string {
  if (key === "fromContains" || key === "subjectContains") return tFor(messages, locale)(`example.${key}`);
  return CONDITION_FIELDS.find((f) => f.key === key)!.placeholder;
}

export type ConditionKey = (typeof CONDITION_FIELDS)[number]["key"];

/** Special folders a rule may move to without choosing a mailbox. */
export const RULE_DESTINATIONS = ["archive", "junk", "trash"] as const;

export type RuleForm = {
  /** "" = every mailbox. */
  accountId: string;
  name: string;
  enabled: boolean;
  conditions: { key: ConditionKey; value: string }[];
  /** "" = do not move. */
  moveTo: string;
  markRead: boolean;
  setCategory: Category | "";
  /** "" = leave the importance. */
  setPriority: "" | "0" | "1" | "2" | "3";
  skipAi: boolean;
  noAutoDraft: boolean;
  notify: boolean;
};

export const EMPTY_RULE: RuleForm = {
  accountId: "",
  name: "",
  enabled: true,
  conditions: [{ key: "fromContains", value: "" }],
  moveTo: "",
  markRead: false,
  setCategory: "",
  setPriority: "",
  skipAi: false,
  noAutoDraft: false,
  notify: false,
};

export type RuleLike = {
  accountId: string | null;
  name: string;
  enabled: boolean;
  conditions: RuleConditions;
  actions: RuleActions;
};

export function formFromRule(rule: RuleLike): RuleForm {
  const conditions = CONDITION_FIELDS.flatMap(({ key }) => {
    const value = rule.conditions[key];
    return value ? [{ key, value: String(value) }] : [];
  });
  const a = rule.actions;
  return {
    accountId: rule.accountId ?? "",
    name: rule.name,
    enabled: rule.enabled,
    conditions: conditions.length ? conditions : EMPTY_RULE.conditions,
    moveTo: a.moveTo ?? "",
    markRead: !!a.markRead,
    setCategory: a.setCategory ?? "",
    setPriority: a.setPriority === undefined ? "" : (String(a.setPriority) as RuleForm["setPriority"]),
    skipAi: !!a.skipAi,
    noAutoDraft: !!a.noAutoDraft,
    notify: !!a.notify,
  };
}

/** Conditions of the form that have a value (the same key twice keeps the last one). */
export function conditionsFromForm(form: Pick<RuleForm, "conditions">): RuleConditions {
  const out: Record<string, string> = {};
  for (const { key, value } of form.conditions) if (value.trim()) out[key] = value.trim();
  return out as RuleConditions;
}

export function ruleFromForm(form: RuleForm, locale: Locale = "it"): RuleInput {
  const actions: RuleActions = {};
  if (form.moveTo) actions.moveTo = form.moveTo;
  if (form.markRead) actions.markRead = true;
  if (form.setCategory) actions.setCategory = form.setCategory;
  if (form.setPriority !== "") actions.setPriority = Number(form.setPriority) as Priority;
  if (form.skipAi) actions.skipAi = true;
  if (form.noAutoDraft) actions.noAutoDraft = true;
  if (form.notify) actions.notify = true;
  return {
    accountId: form.accountId || null,
    name: form.name.trim() || suggestedRuleName(form, locale),
    enabled: form.enabled,
    conditions: conditionsFromForm(form),
    actions,
  };
}

/** A name for a rule left unnamed: its first condition. */
export function suggestedRuleName(form: Pick<RuleForm, "conditions">, locale: Locale = "it"): string {
  const first = form.conditions.find((c) => c.value.trim());
  if (!first) return "";
  const value =
    first.key === "category" ? tFor(labels, locale)(`mail.category.${first.value as Category}`) : first.value.trim();
  const text = `${tFor(messages, locale)(`field.${first.key}`)}: ${value}`;
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

/** «Quando il mittente è «x», allora sposta in Cestino e segna come letta.» */
export function ruleSentence(
  rule: Pick<RuleLike, "conditions" | "actions">,
  folderName: (id: string) => string | null,
  locale: Locale = "it",
): string {
  const t = tFor(messages, locale);
  const tl = tFor(labels, locale);
  const when = CONDITION_FIELDS.flatMap(({ key }) => {
    const value = rule.conditions[key];
    if (!value) return [];
    return [t(`clause.${key}`, { value: key === "category" ? tl(`mail.category.${value as Category}`) : String(value) })];
  });
  const a = rule.actions;
  const then: string[] = [];
  if (a.moveTo) {
    const special = (SPECIAL_USES as readonly string[]).includes(a.moveTo)
      ? tl(`mail.specialUse.${a.moveTo as SpecialUse}`)
      : folderName(a.moveTo);
    then.push(special === null ? t("sentence.moveGone") : t("sentence.move", { folder: special }));
  }
  if (a.markRead) then.push(t("sentence.markRead"));
  if (a.setCategory) then.push(t("sentence.category", { category: tl(`mail.category.${a.setCategory}`) }));
  if (a.setPriority !== undefined) {
    then.push(t("sentence.priority", { priority: priorityLabel(tl, a.setPriority).toLowerCase() }));
  }
  if (a.skipAi) then.push(t("sentence.skipAi"));
  if (a.noAutoDraft) then.push(t("sentence.noAutoDraft"));
  if (a.notify) then.push(t("sentence.notify"));
  const conditions = when.length ? when.reduce((first, next) => t("sentence.and", { first, next })) : "";
  return t("sentence.full", { conditions, actions: then.join(", ") });
}

/** Moving and «letta» of a category rule wait for the assistant: the category is not known on arrival. */
export function categoryRuleCaveat(form: RuleForm): boolean {
  return form.conditions.some((c) => c.key === "category" && c.value) && (!!form.moveTo || form.markRead);
}

/** What «Applica ora» did, in one sentence. */
export function applyMessage(
  r: { matched: number; moved: number; markedRead: number; updated: number; failed: number },
  locale: Locale = "it",
): string {
  const t = tFor(messages, locale);
  if (r.matched === 0) return t("apply.none");
  const done = (["moved", "markedRead", "updated", "failed"] as const)
    .filter((key) => r[key])
    .map((key) => t.plural(`apply.${key}`, r[key]));
  return t("apply.result", {
    matched: t.plural("apply.matched", r.matched),
    done: done.length ? done.join(", ") : t("apply.nothing"),
  });
}
