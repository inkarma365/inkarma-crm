import { asc, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { assignmentRule, projectCategory, projectService, user } from "@/db/schema";
import type { Rule } from "@/domain/rules";
import { userError } from "@/server/errors";
import msg from "@/i18n/messages/server-core";
import { vmsg } from "@/i18n/zod";

export const RULE_NO_USERS = vmsg(msg, "rules.noUsers");
export const RULES_MAX = 50;

const ruleInput = z
  .object({
    /** Category the project must have; null = any. */
    categoryId: z.string().min(1).nullable(),
    /** Service the project must have (it belongs to `categoryId`); null = any. */
    serviceId: z.string().min(1).nullable(),
    urgency: z.enum(["standard", "priorita", "emergenza"]).nullable(),
    userIds: z.array(z.string().min(1)).min(1, RULE_NO_USERS).max(50),
    enabled: z.boolean(),
  })
  .superRefine((r, ctx) => {
    if (r.serviceId != null && r.categoryId == null) {
      ctx.addIssue({ code: "custom", message: vmsg(msg, "rules.serviceCategory"), path: ["categoryId"] });
    }
  });

export type RuleInput = z.input<typeof ruleInput>;
export const rulesInput = z.array(ruleInput).max(RULES_MAX, vmsg(msg, "rules.max", { max: RULES_MAX }));

/** Every assignment rule, by position. */
export function listRules(db: Db): Rule[] {
  return db.select().from(assignmentRule).orderBy(asc(assignmentRule.position)).all();
}

/**
 * Replaces all rules with `input` in one transaction. The order becomes the position (0, 1, …).
 * Category and service ids must exist (an archived one is allowed: the rule keeps working for projects
 * that have it) and the service must belong to the category. User ids must exist (deactivated users
 * are allowed: matchAssignees skips them).
 */
export function saveRules(db: Db, input: RuleInput[]): Rule[] {
  const rules = rulesInput.parse(input);
  const ids = [...new Set(rules.flatMap((r) => r.userIds))];
  if (ids.length > 0) {
    const known = new Set(db.select({ id: user.id }).from(user).where(inArray(user.id, ids)).all().map((u) => u.id));
    if (ids.some((id) => !known.has(id))) throw userError(msg, "rules.userNotFound");
  }
  db.transaction((tx) => {
    const cats = new Set(tx.select({ id: projectCategory.id }).from(projectCategory).all().map((c) => c.id));
    const svcs = new Map(tx.select({ id: projectService.id, categoryId: projectService.categoryId }).from(projectService).all().map((s) => [s.id, s.categoryId]));
    for (const r of rules) {
      if (r.categoryId != null && !cats.has(r.categoryId)) throw userError(msg, "rules.categoryInvalid");
      if (r.serviceId != null && svcs.get(r.serviceId) !== r.categoryId) throw userError(msg, "rules.serviceInvalid");
    }
    tx.delete(assignmentRule).run();
    for (const [position, r] of rules.entries()) {
      tx.insert(assignmentRule)
        .values({
          id: crypto.randomUUID(),
          categoryId: r.categoryId,
          serviceId: r.serviceId,
          urgency: r.urgency,
          userIds: [...new Set(r.userIds)],
          position,
          enabled: r.enabled,
        })
        .run();
    }
  });
  return listRules(db);
}
