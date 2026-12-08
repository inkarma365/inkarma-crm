import { listCategoriesHr } from "@/components/settings/categories-hr";
import { RulesEditor, type RuleRow, type RuleUser } from "@/components/settings/rules-editor";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { listRules } from "@/server/rules";
import { listTeam } from "@/server/users";

export default async function RegolePage() {
  await requireAdmin();
  const db = getDb();
  const rules: RuleRow[] = listRules(db).map((r) => ({
    categoryId: r.categoryId,
    serviceId: r.serviceId,
    urgency: r.urgency,
    userIds: r.userIds,
    enabled: r.enabled,
  }));
  const named = new Set(rules.flatMap((r) => r.userIds));
  // active users, plus deactivated ones still named by a rule (shown so they can be removed)
  const users: RuleUser[] = listTeam(db)
    .filter((u) => u.active || named.has(u.id))
    .map((u) => ({ id: u.id, name: u.name, active: u.active }));
  return <RulesEditor initial={rules} users={users} catalog={listCategoriesHr(db, { includeArchived: true })} />;
}
