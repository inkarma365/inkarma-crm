/** CRM mail rules (docs/posta/DESIGN.md «Regole»). Pure. */
import { domainOf } from "./addresses";
import type { Address, Category, MailRule, RuleActions, RuleConditions } from "./types";

export type RuleSubject = {
  accountId: string;
  fromAddress: string;
  fromName?: string | null;
  to: readonly Address[];
  cc?: readonly Address[] | null;
  subject: string;
  listId?: string | null;
  /** Known only when re-applying rules to triaged messages. */
  category?: Category | null;
};

export type MergedActions = RuleActions;

const lower = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const listKey = (s: string | null | undefined) => lower(s).replace(/^.*</, "").replace(/>.*$/, "");

function conditionsMatch(c: RuleConditions, m: RuleSubject): boolean {
  const checks: boolean[] = [];
  const has = (needle: string, ...haystack: (string | null | undefined)[]) => haystack.some((h) => lower(h).includes(needle));

  const exact = lower(c.fromAddress);
  if (exact) checks.push(lower(m.fromAddress) === exact);
  const from = lower(c.fromContains);
  if (from) checks.push(has(from, m.fromAddress, m.fromName));
  const domain = lower(c.fromDomain).replace(/^@/, "");
  if (domain) {
    const actual = domainOf(m.fromAddress);
    checks.push(actual === domain || actual.endsWith(`.${domain}`));
  }
  const to = lower(c.toContains);
  if (to) checks.push([...m.to, ...(m.cc ?? [])].some((a) => has(to, a.address, a.name)));
  const subject = lower(c.subjectContains);
  if (subject) checks.push(has(subject, m.subject));
  const list = listKey(c.listId);
  if (list) checks.push(listKey(m.listId) === list);
  if (c.category) checks.push(m.category === c.category);

  // a rule without conditions matches nothing: it must never sweep a whole mailbox
  return checks.length > 0 && checks.every(Boolean);
}

/**
 * The enabled rules of this mailbox (or of all) that match, in `sortOrder`, and their actions merged:
 * single values (`moveTo`, `setCategory`, `setPriority`, `notify`) come from the first rule that sets
 * them, switches (`markRead`, `skipAi`, `noAutoDraft`) are on when any rule sets them.
 */
export function matchRules<R extends MailRule>(rules: readonly R[], message: RuleSubject): { matched: R[]; actions: MergedActions } {
  const matched = rules
    .filter((r) => r.enabled && (r.accountId === null || r.accountId === message.accountId))
    .filter((r) => conditionsMatch(r.conditions, message))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const actions: MergedActions = {};
  for (const { actions: a } of matched) {
    if (a.moveTo) actions.moveTo ??= a.moveTo;
    if (a.setCategory) actions.setCategory ??= a.setCategory;
    if (a.setPriority !== undefined) actions.setPriority ??= a.setPriority;
    if (a.notify !== undefined) actions.notify ??= a.notify;
    if (a.markRead) actions.markRead = true;
    if (a.skipAi) actions.skipAi = true;
    if (a.noAutoDraft) actions.noAutoDraft = true;
  }
  return { matched, actions };
}
