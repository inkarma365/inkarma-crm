/**
 * CRM mail rules (docs/posta/DESIGN.md «Regole»). SERVER ONLY. Administrators manage them; operators
 * read those of their mailboxes. New mail is handled by the sync; `applyRuleNow` handles what is
 * already in the inboxes.
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailFolder, mailMessage, mailRule } from "@/db/schema";
import { isEmailAddress, normalizeEmail } from "@/domain/mail/addresses";
import { matchRules } from "@/domain/mail/rules";
import { CATEGORIES, CATEGORY_LABELS, SPECIAL_USES, type Category, type RuleConditions, type SpecialUse } from "@/domain/mail/types";
import { MAIL_LIMITS, ruleSchema, type RuleInput } from "@/domain/mail/validation";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { tFor } from "@/i18n/translate";
import { userError } from "@/server/errors";
import { accessibleAccountIds, assertAccountAccess, assertMailAdmin, canManageMail, type MailUser } from "./access";
import { publishMailEvent } from "./events";

export type MailRuleRow = typeof mailRule.$inferSelect;

export const RULE_NOT_FOUND = tFor(mailErrors, "it")("rules.notFound");

/** The mailbox actions of src/server/mail/actions.ts that rules and clean-ups use. */
export type ActionResult = { ok: string[]; failed: { id: string; error: string }[] };
export type MailActionsPort = {
  markRead(db: Db, user: MailUser, ids: string[], seen: boolean): Promise<ActionResult>;
  archive(db: Db, user: MailUser, ids: string[]): Promise<ActionResult>;
  trash(db: Db, user: MailUser, ids: string[]): Promise<ActionResult>;
  moveTo(db: Db, user: MailUser, ids: string[], folderId: string): Promise<ActionResult>;
};

export const mailActions = async (): Promise<MailActionsPort> => await import("./actions");

const CHUNK = 200;

/** Runs a bulk action a piece at a time and adds up the results. */
export async function inChunks(ids: string[], run: (chunk: string[]) => Promise<ActionResult>): Promise<ActionResult> {
  const total: ActionResult = { ok: [], failed: [] };
  for (let i = 0; i < ids.length; i += CHUNK) {
    const result = await run(ids.slice(i, i + CHUNK));
    total.ok.push(...result.ok);
    total.failed.push(...result.failed);
  }
  return total;
}

const byOrder = [asc(mailRule.sortOrder), asc(mailRule.createdAt)] as const;

export function listRules(db: Db, user: MailUser): MailRuleRow[] {
  if (canManageMail(user)) return db.select().from(mailRule).orderBy(...byOrder).all();
  const ids = accessibleAccountIds(db, user);
  if (ids.length === 0) return [];
  return db
    .select()
    .from(mailRule)
    .where(or(isNull(mailRule.accountId), inArray(mailRule.accountId, ids)))
    .orderBy(...byOrder)
    .all();
}

function findRule(db: Db, id: string): MailRuleRow {
  const row = db.select().from(mailRule).where(eq(mailRule.id, id)).get();
  if (!row) throw userError(mailErrors, "rules.notFound");
  return row;
}

function parseRule(db: Db, input: RuleInput) {
  const data = ruleSchema.parse(input);
  if (data.accountId && !db.select({ id: mailAccount.id }).from(mailAccount).where(eq(mailAccount.id, data.accountId)).get()) {
    throw userError(mailErrors, "access.accountNotFound");
  }
  const moveTo = data.actions.moveTo;
  if (moveTo && !(SPECIAL_USES as readonly string[]).includes(moveTo)) {
    const folder = db.select({ accountId: mailFolder.accountId }).from(mailFolder).where(eq(mailFolder.id, moveTo)).get();
    if (!folder || folder.accountId !== data.accountId) throw userError(mailErrors, "rules.pickFolder");
  }
  return data;
}

const nextSortOrder = (db: Db) =>
  Number(db.select({ n: sql<number>`coalesce(max(${mailRule.sortOrder}), -1)` }).from(mailRule).get()?.n ?? -1) + 1;

export function createRule(db: Db, admin: MailUser, input: RuleInput, opts: { now?: Date } = {}): MailRuleRow {
  assertMailAdmin(admin);
  const data = parseRule(db, input);
  const id = randomUUID();
  db.insert(mailRule)
    .values({ ...data, id, sortOrder: nextSortOrder(db), createdAt: opts.now ?? new Date() })
    .run();
  return findRule(db, id);
}

/** Replaces a rule's content; where it came from and its counters stay. */
export function updateRule(db: Db, admin: MailUser, id: string, input: RuleInput): MailRuleRow {
  assertMailAdmin(admin);
  const row = findRule(db, id);
  const data = parseRule(db, input);
  db.update(mailRule)
    .set({ ...data, origin: row.origin })
    .where(eq(mailRule.id, id))
    .run();
  return findRule(db, id);
}

export function setRuleEnabled(db: Db, admin: MailUser, id: string, enabled: boolean): MailRuleRow {
  assertMailAdmin(admin);
  findRule(db, id);
  db.update(mailRule).set({ enabled: !!enabled }).where(eq(mailRule.id, id)).run();
  return findRule(db, id);
}

export function deleteRule(db: Db, admin: MailUser, id: string): void {
  assertMailAdmin(admin);
  findRule(db, id);
  db.delete(mailRule).where(eq(mailRule.id, id)).run();
}

/** `ids`: every rule, in the new order. */
export function reorderRules(db: Db, admin: MailUser, ids: string[]): void {
  assertMailAdmin(admin);
  const known = new Set(db.select({ id: mailRule.id }).from(mailRule).all().map((r) => r.id));
  if (ids.length !== known.size || new Set(ids).size !== ids.length || !ids.every((id) => known.has(id))) {
    throw userError(mailErrors, "rules.listChanged");
  }
  db.transaction((tx) => {
    ids.forEach((id, i) => tx.update(mailRule).set({ sortOrder: i }).where(eq(mailRule.id, id)).run());
  });
}

/** «Treat the mail from X as …», proposed after repeated corrections. */
export function createRuleFromSuggestion(
  db: Db,
  admin: MailUser,
  suggestion: { fromAddress: string; accountId: string | null; category: Category },
  opts: { now?: Date } = {},
): MailRuleRow {
  assertMailAdmin(admin);
  const from = normalizeEmail(suggestion.fromAddress);
  if (!isEmailAddress(from) || !CATEGORIES.includes(suggestion.category)) throw userError(mailErrors, "rules.invalidSuggestion");
  const twin = db
    .select()
    .from(mailRule)
    .all()
    .find(
      (r) =>
        r.accountId === suggestion.accountId &&
        (r.conditions.fromAddress ?? r.conditions.fromContains) === from &&
        r.actions.setCategory === suggestion.category,
    );
  if (twin) return twin;
  return createRule(
    db,
    admin,
    {
      accountId: suggestion.accountId,
      name: `${from}: ${CATEGORY_LABELS[suggestion.category]}`.slice(0, MAIL_LIMITS.ruleName),
      conditions: { fromAddress: from },
      actions: { setCategory: suggestion.category },
      origin: "suggerita",
    },
    opts,
  );
}

type RuleScope = { accountId?: string | null; conditions: RuleConditions };

/** The messages already in the user's inboxes that the conditions match. */
function inboxMatches(db: Db, user: MailUser, rule: RuleScope) {
  if (rule.accountId) assertAccountAccess(db, user, rule.accountId);
  const ids = rule.accountId ? [rule.accountId] : accessibleAccountIds(db, user);
  if (ids.length === 0) return [];
  const probe = {
    id: "probe",
    accountId: rule.accountId ?? null,
    name: "",
    enabled: true,
    sortOrder: 0,
    conditions: rule.conditions,
    actions: {},
  };
  return db
    .select({
      id: mailMessage.id,
      accountId: mailMessage.accountId,
      fromAddress: mailMessage.fromAddress,
      fromName: mailMessage.fromName,
      to: mailMessage.to,
      cc: mailMessage.cc,
      subject: mailMessage.subject,
      listId: mailMessage.listId,
      category: mailMessage.category,
      seen: mailMessage.seen,
      triageSource: mailMessage.triageSource,
      triageStatus: mailMessage.triageStatus,
    })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .where(and(inArray(mailMessage.accountId, ids), eq(mailFolder.specialUse, "inbox")))
    .all()
    .filter((m) => matchRules([probe], m).matched.length > 0);
}

/** «(12 corrispondenti)»: a saved rule or one still being written. */
export function previewRuleMatches(db: Db, user: MailUser, rule: RuleScope): number {
  return inboxMatches(db, user, rule).length;
}

/** `hits` + 1 for every occurrence of an id in `ruleIds`. */
export function recordRuleHits(db: Db, ruleIds: string[], now: Date = new Date()): void {
  const counts = new Map<string, number>();
  for (const id of ruleIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const [id, n] of counts) {
    db.update(mailRule)
      .set({ hits: sql`${mailRule.hits} + ${n}`, lastHitAt: now })
      .where(eq(mailRule.id, id))
      .run();
  }
}

export type ApplyRuleResult = { matched: number; moved: number; markedRead: number; updated: number; failed: number };

/** «Applica ora alle email in Arrivo». */
export async function applyRuleNow(
  db: Db,
  admin: MailUser,
  ruleId: string,
  opts: { actions?: MailActionsPort; now?: Date } = {},
): Promise<ApplyRuleResult> {
  assertMailAdmin(admin);
  const rule = findRule(db, ruleId);
  const matches = inboxMatches(db, admin, rule);
  const result: ApplyRuleResult = { matched: matches.length, moved: 0, markedRead: 0, updated: 0, failed: 0 };
  if (matches.length === 0) return result;
  const { setCategory, setPriority, skipAi, markRead, moveTo } = rule.actions;
  const failed = new Set<string>();

  // category and importance are ours only; what a person corrected by hand stays
  const changed = new Set<string>();
  for (const m of matches) {
    const set: Partial<typeof mailMessage.$inferInsert> = {};
    if (m.triageSource !== "utente") {
      if (setCategory) set.category = setCategory;
      if (setPriority !== undefined) set.priority = setPriority;
      if (setCategory || setPriority !== undefined) set.triageSource = "regola";
    }
    if (skipAi && (m.triageStatus === "da_fare" || m.triageStatus === "errore")) set.triageStatus = "saltato";
    if (Object.keys(set).length === 0) continue;
    db.update(mailMessage).set(set).where(eq(mailMessage.id, m.id)).run();
    changed.add(m.id);
  }
  result.updated = changed.size;
  for (const accountId of new Set(matches.map((m) => m.accountId))) {
    const ids = matches.filter((m) => m.accountId === accountId && changed.has(m.id)).map((m) => m.id);
    if (ids.length) publishMailEvent({ type: "message:update", accountId, ids });
  }

  const unread = markRead ? matches.filter((m) => !m.seen).map((m) => m.id) : [];
  const move = moveTo && moveTo !== "inbox" ? moveTo : null;
  if (unread.length || move) {
    const actions = opts.actions ?? (await mailActions());
    if (unread.length) {
      const read = await inChunks(unread, (ids) => actions.markRead(db, admin, ids, true));
      result.markedRead = read.ok.length;
      for (const f of read.failed) failed.add(f.id);
    }
    if (move) {
      const all = matches.map((m) => m.id);
      const moves: ActionResult[] = [];
      if (move === "trash") moves.push(await inChunks(all, (ids) => actions.trash(db, admin, ids)));
      else if (move === "archive") moves.push(await inChunks(all, (ids) => actions.archive(db, admin, ids)));
      else {
        const special = (SPECIAL_USES as readonly string[]).includes(move);
        for (const accountId of new Set(matches.map((m) => m.accountId))) {
          const ids = matches.filter((m) => m.accountId === accountId).map((m) => m.id);
          const folder = db
            .select({ id: mailFolder.id })
            .from(mailFolder)
            .where(
              and(
                eq(mailFolder.accountId, accountId),
                special ? eq(mailFolder.specialUse, move as SpecialUse) : eq(mailFolder.id, move),
              ),
            )
            .get();
          if (folder) moves.push(await inChunks(ids, (chunk) => actions.moveTo(db, admin, chunk, folder.id)));
          else for (const id of ids) failed.add(id);
        }
      }
      for (const r of moves) {
        result.moved += r.ok.length;
        for (const f of r.failed) failed.add(f.id);
      }
    }
  }
  result.failed = failed.size;
  recordRuleHits(db, matches.map(() => rule.id), opts.now ?? new Date());
  return result;
}
