"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/mail/settings/logic";
import { applyMessage } from "@/components/mail/settings/rule-form";
import { getDb, type Db } from "@/db/client";
import type { RuleInput } from "@/domain/mail/validation";
import { getLocale } from "@/i18n/server";
import { requireAdmin } from "@/lib/session";
import { z } from "@/lib/zod-it";
import { userMessage } from "@/server/errors";
import type { MailUser } from "@/server/mail/access";
import { applyRuleNow, createRule, deleteRule, reorderRules, setRuleEnabled, updateRule } from "@/server/mail/rules-service";

const id = z.string().min(1).max(64);

async function attempt<T extends object = object>(context: string, fn: (admin: MailUser, db: Db) => T | Promise<T>): Promise<ActionState<T>> {
  const admin = await requireAdmin();
  try {
    const data = await fn(admin, getDb());
    revalidatePath("/posta", "layout");
    return { ok: true, ...data };
  } catch (e) {
    return { ok: false, error: userMessage(e, context, await getLocale()) };
  }
}

/** A null id creates the rule. */
export async function saveRuleAction(ruleId: string | null, input: RuleInput): Promise<ActionState> {
  return attempt("mail:rule-save", (admin, db) => {
    if (ruleId === null) createRule(db, admin, input);
    else updateRule(db, admin, id.parse(ruleId), input);
    return {};
  });
}

export async function setRuleEnabledAction(ruleId: string, enabled: boolean): Promise<ActionState> {
  return attempt("mail:rule-enabled", (admin, db) => {
    setRuleEnabled(db, admin, id.parse(ruleId), enabled);
    return {};
  });
}

export async function deleteRuleAction(ruleId: string): Promise<ActionState> {
  return attempt("mail:rule-delete", (admin, db) => {
    deleteRule(db, admin, id.parse(ruleId));
    return {};
  });
}

export async function reorderRulesAction(ids: string[]): Promise<ActionState> {
  return attempt("mail:rule-order", (admin, db) => {
    reorderRules(db, admin, z.array(id).max(2000).parse(ids));
    return {};
  });
}

export async function applyRuleAction(ruleId: string): Promise<ActionState<{ message: string }>> {
  return attempt("mail:rule-apply", async (admin, db) => ({
    message: applyMessage(await applyRuleNow(db, admin, id.parse(ruleId)), await getLocale()),
  }));
}
