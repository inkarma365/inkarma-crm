import { asc, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { assignmentRule, user } from "@/db/schema";
import { isProjectType, type Workspace } from "@/domain/catalog";
import type { Rule } from "@/domain/rules";
import { UserError } from "@/server/errors";

export const RULE_NO_USERS = "Scegli almeno un utente per ogni regola";
export const RULES_MAX = 50;
const WS = ["web", "mkt"] as const;

const ruleInput = z
  .object({
    workspace: z.enum(WS),
    projectType: z.string().nullable(),
    urgency: z.enum(["standard", "priorita", "emergenza"]).nullable(),
    userIds: z.array(z.string().min(1)).min(1, RULE_NO_USERS).max(50),
    enabled: z.boolean(),
  })
  .superRefine((r, ctx) => {
    if (r.projectType != null && !isProjectType(r.workspace, r.projectType)) {
      ctx.addIssue({ code: "custom", message: "Tipo di progetto non valido", path: ["projectType"] });
    }
  });

export type RuleInput = z.input<typeof ruleInput>;
export const rulesInput = z.array(ruleInput).max(RULES_MAX, `Al massimo ${RULES_MAX} regole`);

/** Every assignment rule, by work line (mkt, web) then position. */
export function listRules(db: Db): Rule[] {
  return db.select().from(assignmentRule).orderBy(asc(assignmentRule.workspace), asc(assignmentRule.position)).all();
}

/**
 * Replaces all rules with `input` in one transaction. The order inside each workspace becomes the
 * position (0, 1, …). User ids must
 * exist (deactivated users are allowed: matchAssignees skips them).
 */
export function saveRules(db: Db, input: RuleInput[]): Rule[] {
  const rules = rulesInput.parse(input);
  const ids = [...new Set(rules.flatMap((r) => r.userIds))];
  if (ids.length > 0) {
    const known = new Set(db.select({ id: user.id }).from(user).where(inArray(user.id, ids)).all().map((u) => u.id));
    if (ids.some((id) => !known.has(id))) throw new UserError("Utente non trovato: ricarica la pagina");
  }
  const next: Record<Workspace, number> = { web: 0, mkt: 0 };
  db.transaction((tx) => {
    tx.delete(assignmentRule).run();
    for (const r of rules) {
      tx.insert(assignmentRule)
        .values({
          id: crypto.randomUUID(),
          workspace: r.workspace,
          projectType: r.projectType,
          urgency: r.urgency,
          userIds: [...new Set(r.userIds)],
          position: next[r.workspace]++,
          enabled: r.enabled,
        })
        .run();
    }
  });
  return listRules(db);
}
