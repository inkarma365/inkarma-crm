import type { Workspace } from "./catalog";

export type Urgency = "standard" | "priorita" | "emergenza";

/** Shape of an `assignment_rule` row. */
export type Rule = {
  id: string;
  workspace: Workspace;
  /** Project type key (`job.category`); null = any type. */
  projectType: string | null;
  urgency: Urgency | null;
  userIds: string[];
  position: number;
  enabled: boolean;
};

export type RuleJob = {
  workspace: Workspace;
  /** The project's type (`job.category`). */
  projectType: string | null;
  urgency: Urgency;
};

/** Whether an enabled rule applies to the job (null field = any). */
export function ruleMatches(r: Rule, job: RuleJob): boolean {
  if (!r.enabled || r.workspace !== job.workspace) return false;
  if (r.projectType != null && r.projectType !== (job.projectType ?? null)) return false;
  if (r.urgency != null && r.urgency !== job.urgency) return false;
  return true;
}

/**
 * Union of the userIds of enabled, matching rules (null field = any), restricted
 * to active users. Empty when no rule matches (or only inactive users).
 */
export function matchRuleAssignees(rules: Rule[], job: RuleJob, activeUserIds: string[]): string[] {
  const active = new Set(activeUserIds);
  const out = new Set<string>();
  for (const r of rules) {
    if (!ruleMatches(r, job)) continue;
    for (const id of r.userIds) if (active.has(id)) out.add(id);
  }
  return [...out];
}

/** `matchRuleAssignees`, falling back to all active users when no rule matches (used at creation). */
export function matchAssignees(rules: Rule[], job: RuleJob, activeUserIds: string[]): string[] {
  const matched = matchRuleAssignees(rules, job, activeUserIds);
  return matched.length > 0 ? matched : [...activeUserIds];
}
