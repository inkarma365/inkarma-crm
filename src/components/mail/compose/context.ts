/** What the composer needs to know about the person's mailboxes. Server only. */
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailFolder } from "@/db/schema";
import type { SessionUser } from "@/lib/session";
import { kbForAccount } from "@/server/ai/kb";
import { isAiConfigured } from "@/server/ai/openrouter";
import { listSkills, skillsForAccount } from "@/server/ai/skills";
import { canManageMail } from "@/server/mail/access";
import { listAccounts } from "@/server/mail/accounts";
import { getSettings } from "@/server/settings";
import type { ComposeAccount, ComposeContext } from "./types";

export function composeContext(db: Db, user: SessionUser): ComposeContext {
  const settings = getSettings(db);
  const every = canManageMail(user) ? listSkills(db, user).filter((s) => s.enabled) : [];
  const accounts = listAccounts(db, user).map((a): ComposeAccount => {
    const assigned = skillsForAccount(db, a.id);
    const own = [
      ...assigned.always.map((s) => ({ id: s.id, name: s.title || s.name, mode: "sempre" as const })),
      ...assigned.onDemand.map((s) => ({ id: s.id, name: s.title || s.name, mode: "su_richiesta" as const })),
    ];
    const others = every
      .filter((s) => !own.some((o) => o.id === s.id))
      .map((s) => ({ id: s.id, name: s.title || s.name, mode: null }));
    const sent = db
      .select({ id: mailFolder.id })
      .from(mailFolder)
      .where(and(eq(mailFolder.accountId, a.id), eq(mailFolder.specialUse, "sent")))
      .get();
    return {
      id: a.id,
      name: a.name,
      email: a.email,
      displayName: a.displayName,
      color: a.color,
      monogram: a.monogram,
      signature: a.signature,
      enabled: a.enabled,
      aiEnabled: a.aiEnabled,
      model: a.draftModel ?? settings.ai.defaultDraftModel,
      kbCount: kbForAccount(db, a.id).docs.length,
      skills: [...own, ...others],
      sentFolderId: sent?.id ?? null,
    };
  });
  return { aiConfigured: isAiConfigured(), accounts };
}
