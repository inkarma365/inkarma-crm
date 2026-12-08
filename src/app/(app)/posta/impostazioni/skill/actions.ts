"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/mail/settings/logic";
import { getDb, type Db } from "@/db/client";
import type { SkillMode } from "@/domain/mail/types";
import { skillSchema, type SkillInput } from "@/domain/mail/validation";
import messages from "@/i18n/messages/mailset-skill-library";
import { renderRef } from "@/i18n/ref";
import { getLocale, getT } from "@/i18n/server";
import { requireAdmin } from "@/lib/session";
import { z } from "@/lib/zod-it";
import { assertModelAvailable } from "@/server/ai/models";
import {
  previewSkillImport,
  saveSkillImport,
  SKILL_ZIP_MAX_BYTES,
  type SkillImportPreview,
} from "@/server/ai/skill-import";
import { createSkill, deleteSkill, listSkills, setSkillAccounts, setSkillEnabled, updateSkill } from "@/server/ai/skills";
import { UserError, userError, userMessage } from "@/server/errors";
import { listAccounts } from "@/server/mail/accounts";
import type { MailUser } from "@/server/mail/access";
import { getSettings } from "@/server/settings";

const id = z.string().min(1).max(64);
const assignments = z.array(z.object({ accountId: id, mode: z.enum(["sempre", "su_richiesta"]) })).max(500);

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

export async function previewSkillAction(form: FormData): Promise<ActionState<{ preview: SkillImportPreview; replaces: number | null }>> {
  return attempt("skill:preview", async (admin, db) => {
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) throw userError(messages, "errors.noFile");
    if (file.size > SKILL_ZIP_MAX_BYTES) throw userError(messages, "errors.tooLarge");
    const preview = previewSkillImport(new Uint8Array(await file.arrayBuffer()), await getLocale());
    const existing = listSkills(db, admin).find((s) => s.name === preview.name);
    return { preview, replaces: existing?.version ?? null };
  });
}

export async function saveSkillImportAction(preview: SkillImportPreview): Promise<ActionState<{ id: string }>> {
  return attempt("skill:import", (admin, db) => ({ id: saveSkillImport(db, admin, preview).id }));
}

/** Mailboxes that load the skill on demand need a draft model able to call tools. */
async function assertToolModels(db: Db, admin: MailUser, chosen: { accountId: string; mode: SkillMode }[]) {
  const accounts = listAccounts(db, admin);
  const fallback = getSettings(db).ai.defaultDraftModel;
  for (const { accountId, mode } of chosen) {
    const account = accounts.find((a) => a.id === accountId);
    if (!account || mode !== "su_richiesta") continue;
    try {
      await assertModelAvailable(account.draftModel ?? fallback, { needTools: true });
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      // the sentence is built here, in the viewer's language: a ref cannot hold another ref
      const t = await getT(messages);
      const error = e.ref ? renderRef(e.ref, await getLocale()) : e.message;
      throw new UserError(t("errors.mailbox", { name: account.name, error }));
    }
  }
}

/** A null id writes a new skill. */
export async function saveSkillAction(
  skillId: string | null,
  input: SkillInput,
  accounts: { accountId: string; mode: SkillMode }[],
): Promise<ActionState<{ id: string }>> {
  return attempt("skill:save", async (admin, db) => {
    const data = skillSchema.parse(input);
    const chosen = assignments.parse(accounts);
    // everything is checked before anything is written
    await assertToolModels(db, admin, chosen);
    const skill = skillId === null ? createSkill(db, admin, data) : updateSkill(db, admin, id.parse(skillId), data);
    setSkillAccounts(db, admin, skill.id, chosen);
    return { id: skill.id };
  });
}

export async function setSkillEnabledAction(skillId: string, enabled: boolean): Promise<ActionState> {
  return attempt("skill:enabled", (admin, db) => {
    setSkillEnabled(db, admin, id.parse(skillId), !!enabled);
    return {};
  });
}

export async function deleteSkillAction(skillId: string): Promise<ActionState> {
  return attempt("skill:delete", (admin, db) => {
    deleteSkill(db, admin, id.parse(skillId));
    return {};
  });
}
