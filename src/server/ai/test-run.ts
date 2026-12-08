/**
 * «Prova» in the AI settings: triage and draft of one email with the chosen models, to compare them.
 * Nothing is saved but the `ai_run` rows (kind `prova`).
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailMessage } from "@/db/schema";
import type { DraftOut, Triage } from "@/domain/mail/types";
import { MAIL_LIMITS, modelSlugSchema } from "@/domain/mail/validation";
import { UserError } from "@/server/errors";
import { assertMailAdmin, type MailUser } from "@/server/mail/access";
import { MESSAGE_NOT_FOUND } from "@/server/mail/drafts";
import { getSettings } from "@/server/settings";
import { llmOf, type AiDeps } from "./deps";
import { AI_OFF, assertAiAllowed, draftErrorMessage, draftRequestFor, newMeter, runDraftModel } from "./draft-generate";
import { skillsForAccount } from "./skills";
import { runTriageModel } from "./triage";
import { recordRun } from "./usage";

type Outcome<T> = ({ ok: true; model: string; costUsd: number; durationMs: number } & T) | { ok: false; model: string; error: string };

export type TestModelResult = {
  triage: Outcome<{ result: Triage }>;
  draft: Outcome<{ result: DraftOut; skillsUsed: string[] }>;
};

export type TestModelInput = { messageId: string; triageModel?: string; draftModel?: string; instructions?: string };

export async function testModel(
  db: Db,
  admin: MailUser,
  input: TestModelInput,
  deps: AiDeps = { now: () => new Date() },
): Promise<TestModelResult> {
  assertMailAdmin(admin);
  const message = db.select().from(mailMessage).where(eq(mailMessage.id, input.messageId)).get();
  if (!message) throw new UserError(MESSAGE_NOT_FOUND);
  const account = db.select().from(mailAccount).where(eq(mailAccount.id, message.accountId)).get()!;
  assertAiAllowed(db, account, message);
  const llm = llmOf(deps);
  if (!llm) throw new UserError(AI_OFF);
  const settings = getSettings(db);
  const choose = (chosen: string | undefined, fallback: string) => (chosen?.trim() ? modelSlugSchema.parse(chosen) : fallback);
  const triageModel = choose(input.triageModel, account.triageModel ?? settings.ai.defaultTriageModel);
  const draftModel = choose(input.draftModel, account.draftModel ?? settings.ai.defaultDraftModel);

  const triage = async (): Promise<TestModelResult["triage"]> => {
    try {
      const run = await runTriageModel(db, llm, account, message, { model: triageModel, kind: "prova", userId: admin.id, now: deps.now });
      return { ok: true, result: run.triage, model: run.model, costUsd: run.costUsd, durationMs: run.durationMs };
    } catch (e) {
      return { ok: false, model: triageModel, error: draftErrorMessage(e) };
    }
  };

  const draft = async (): Promise<TestModelResult["draft"]> => {
    const meter = newMeter(draftModel);
    const started = deps.now().getTime();
    const record = (status: "ok" | "errore", error: string | null) =>
      recordRun(db, {
        kind: "prova",
        accountId: account.id,
        messageId: message.id,
        userId: admin.id,
        model: meter.model,
        status,
        usage: meter.usage,
        durationMs: deps.now().getTime() - started,
        error,
        now: deps.now(),
      });
    try {
      const skills = skillsForAccount(db, account.id);
      const { request } = draftRequestFor(
        db,
        {
          account,
          kind: "risposta",
          tone: "casella",
          instructions: (input.instructions ?? "").trim().slice(0, MAIL_LIMITS.instructions),
          model: draftModel,
          target: message,
          recipients: [],
          current: null,
          skills,
        },
        deps.now(),
      );
      const { out, skillsUsed } = await runDraftModel(llm, request, skills, { meter, signal: AbortSignal.timeout(3 * 60_000) });
      record("ok", null);
      return {
        ok: true,
        result: out,
        skillsUsed,
        model: meter.model,
        costUsd: meter.usage.costUsd,
        durationMs: deps.now().getTime() - started,
      };
    } catch (e) {
      const error = draftErrorMessage(e);
      record("errore", error);
      return { ok: false, model: draftModel, error };
    }
  };

  const [triaged, drafted] = await Promise.all([triage(), draft()]);
  return { triage: triaged, draft: drafted };
}
