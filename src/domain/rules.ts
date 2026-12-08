export type Urgency = "standard" | "priorita" | "emergenza";

/** Shape of an `assignment_rule` row. */
export type Rule = {
  id: string;
  /** Category the project must have; null = any category. */
  categoryId: string | null;
  /** Service the project must have; null = any service. */
  serviceId: string | null;
  urgency: Urgency | null;
  userIds: string[];
  position: number;
  enabled: boolean;
};

export type RuleJob = {
  /** The project's categories (`job_category`). */
  categoryIds: string[];
  /** The project's services (`job_service`). */
  serviceIds: string[];
  urgency: Urgency;
};

/**
 * Whether an enabled rule applies to the job (null field = any). A project has several categories:
 * the rule matches when the project has its category (and its service, when the rule names one).
 */
export function ruleMatches(r: Rule, job: RuleJob): boolean {
  if (!r.enabled) return false;
  if (r.categoryId != null && !job.categoryIds.includes(r.categoryId)) return false;
  if (r.serviceId != null && !job.serviceIds.includes(r.serviceId)) return false;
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
