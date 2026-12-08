/**
 * The rule editor's «Quando … allora …» as data (pure): from a stored rule to the form and back, and
 * the sentence the list shows.
 */
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  SPECIAL_USE_LABELS,
  type Category,
  type Priority,
  type RuleActions,
  type RuleConditions,
} from "@/domain/mail/types";
import type { RuleInput } from "@/domain/mail/validation";

export const CONDITION_FIELDS = [
  { key: "fromAddress", label: "Mittente esatto", phrase: "il mittente è", placeholder: "news@example.com" },
  { key: "fromContains", label: "Il mittente contiene", phrase: "il mittente contiene", placeholder: "fattur" },
  { key: "fromDomain", label: "Il dominio del mittente è", phrase: "il dominio del mittente è", placeholder: "example.com" },
  { key: "toContains", label: "Il destinatario contiene", phrase: "il destinatario contiene", placeholder: "info@example.com" },
  { key: "subjectContains", label: "L'oggetto contiene", phrase: "l'oggetto contiene", placeholder: "preventivo" },
  { key: "listId", label: "La lista (List-Id) è", phrase: "la lista è", placeholder: "news.example.com" },
  { key: "category", label: "La categoria è", phrase: "la categoria è", placeholder: "" },
] as const satisfies readonly { key: keyof RuleConditions; label: string; phrase: string; placeholder: string }[];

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

export function ruleFromForm(form: RuleForm): RuleInput {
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
    name: form.name.trim() || suggestedRuleName(form),
    enabled: form.enabled,
    conditions: conditionsFromForm(form),
    actions,
  };
}

/** A name for a rule left unnamed: its first condition. */
export function suggestedRuleName(form: Pick<RuleForm, "conditions">): string {
  const first = form.conditions.find((c) => c.value.trim());
  if (!first) return "";
  const field = CONDITION_FIELDS.find((f) => f.key === first.key)!;
  const value = first.key === "category" ? CATEGORY_LABELS[first.value as Category] : first.value.trim();
  const text = `${field.label}: ${value}`;
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

/** «Quando il mittente è «x», allora sposta in Cestino e segna come letta.» */
export function ruleSentence(rule: Pick<RuleLike, "conditions" | "actions">, folderName: (id: string) => string | null): string {
  const when = CONDITION_FIELDS.flatMap(({ key, phrase }) => {
    const value = rule.conditions[key];
    if (!value) return [];
    return [`${phrase} ${key === "category" ? CATEGORY_LABELS[value as Category] : `«${value}»`}`];
  });
  const a = rule.actions;
  const then: string[] = [];
  if (a.moveTo) {
    const special = SPECIAL_USE_LABELS[a.moveTo as keyof typeof SPECIAL_USE_LABELS];
    then.push(`sposta in ${special ?? folderName(a.moveTo) ?? "una cartella che non esiste più"}`);
  }
  if (a.markRead) then.push("segna come letta");
  if (a.setCategory) then.push(`categoria ${CATEGORY_LABELS[a.setCategory]}`);
  if (a.setPriority !== undefined) then.push(`importanza ${PRIORITY_LABELS[a.setPriority].toLowerCase()}`);
  if (a.skipAi) then.push("non far leggere all'assistente");
  if (a.noAutoDraft) then.push("nessuna bozza automatica");
  if (a.notify) then.push("avvisa con una notifica");
  return `Quando ${when.join(" e ")}, allora ${then.join(", ")}.`;
}

/** Moving and «letta» of a category rule wait for the assistant: the category is not known on arrival. */
export function categoryRuleCaveat(form: RuleForm): boolean {
  return form.conditions.some((c) => c.key === "category" && c.value) && (!!form.moveTo || form.markRead);
}

/** What «Applica ora» did, in one sentence. */
export function applyMessage(r: { matched: number; moved: number; markedRead: number; updated: number; failed: number }): string {
  if (r.matched === 0) return "Nessuna email in arrivo corrisponde";
  const done: string[] = [];
  if (r.moved) done.push(r.moved === 1 ? "1 spostata" : `${r.moved} spostate`);
  if (r.markedRead) done.push(r.markedRead === 1 ? "1 segnata come letta" : `${r.markedRead} segnate come lette`);
  if (r.updated) done.push(r.updated === 1 ? "1 aggiornata" : `${r.updated} aggiornate`);
  if (r.failed) done.push(r.failed === 1 ? "1 non riuscita" : `${r.failed} non riuscite`);
  const head = r.matched === 1 ? "1 email corrisponde" : `${r.matched} email corrispondono`;
  return `${head}: ${done.length ? done.join(", ") : "niente da cambiare"}`;
}
