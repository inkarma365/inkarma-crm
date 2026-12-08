"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/mail/settings/logic";
import { getDb } from "@/db/client";
import type { Category } from "@/domain/mail/types";
import { aiSettingsSchema } from "@/domain/settings-validation";
import messages from "@/i18n/messages/mailset-ai-assistant";
import { getLocale, getT } from "@/i18n/server";
import { requireAdmin } from "@/lib/session";
import { z } from "@/lib/zod-it";
import { assertModelAvailable } from "@/server/ai/models";
import { listSkills } from "@/server/ai/skills";
import { testModel, type TestModelInput, type TestModelResult } from "@/server/ai/test-run";
import { userMessage } from "@/server/errors";
import { listAccounts } from "@/server/mail/accounts";
import { listMessages } from "@/server/mail/queries";
import { createRuleFromSuggestion } from "@/server/mail/rules-service";
import { getSettings, updateSettings } from "@/server/settings";

const id = z.string().min(1).max(64);

export async function saveAiSettingsAction(input: unknown): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const db = getDb();
    const ai = aiSettingsSchema.parse(input);
    const before = getSettings(db).ai;
    // only a changed model is checked, so the budget can be saved when the catalogue is down
    if (ai.defaultDraftModel !== before.defaultDraftModel) {
      // mailboxes on the default model with a «Quando serve» skill need one that can call tools
      const onDefault = new Set(listAccounts(db, admin).filter((a) => !a.draftModel).map((a) => a.id));
      const needTools = listSkills(db, admin).some((s) => s.accounts.some((a) => a.mode === "su_richiesta" && onDefault.has(a.accountId)));
      await assertModelAvailable(ai.defaultDraftModel, { needTools });
    }
    if (ai.defaultTriageModel !== before.defaultTriageModel) await assertModelAvailable(ai.defaultTriageModel);
    updateSettings(db, { ai });
    revalidatePath("/posta", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "settings:ai", await getLocale()) };
  }
}

export type MessageChoice = { id: string; from: string; subject: string; receivedAt: number };

export async function recentMessagesAction(accountId: string): Promise<ActionState<{ messages: MessageChoice[] }>> {
  const admin = await requireAdmin();
  try {
    const t = await getT(messages);
    const { items } = listMessages(getDb(), admin, { accountId: id.parse(accountId), view: "arrivo", limit: 30 });
    return {
      ok: true,
      messages: items.map((m) => ({
        id: m.id,
        from: m.from.name || m.from.address,
        subject: m.subject || t("page.noSubject"),
        receivedAt: m.receivedAt,
      })),
    };
  } catch (e) {
    return { ok: false, error: userMessage(e, "mail:test-messages", await getLocale()) };
  }
}

export async function testModelAction(input: TestModelInput): Promise<ActionState<{ result: TestModelResult }>> {
  const admin = await requireAdmin();
  try {
    return { ok: true, result: await testModel(getDb(), admin, input) };
  } catch (e) {
    return { ok: false, error: userMessage(e, "ai:test-model", await getLocale()) };
  }
}

export async function createSuggestedRuleAction(suggestion: {
  fromAddress: string;
  accountId: string | null;
  category: Category;
}): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    createRuleFromSuggestion(getDb(), admin, suggestion);
    revalidatePath("/posta", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "mail:rule-suggestion", await getLocale()) };
  }
}
