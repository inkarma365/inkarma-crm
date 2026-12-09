/**
 * Skills (administrators only): instructions with optional text files. A mailbox gets a skill either
 * `sempre` (its body is in every prompt) or `su_richiesta` (the model loads it when needed).
 */
import { randomUUID } from "node:crypto";
import { asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { aiSkill, mailAccount, mailAccountSkill } from "@/db/schema";
import { SKILL_MODES, type SkillMode, type SkillSource } from "@/domain/mail/types";
import { skillSchema, type SkillInput } from "@/domain/mail/validation";
import ai from "@/i18n/messages/mailsrv-ai";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { userError } from "@/server/errors";
import { assertMailAdmin, type MailUser } from "@/server/mail/access";

export type Skill = typeof aiSkill.$inferSelect;
export type SkillWithAccounts = Skill & { accounts: { accountId: string; mode: SkillMode }[] };

export function listSkills(db: Db, admin: MailUser): SkillWithAccounts[] {
  assertMailAdmin(admin);
  const links = db.select().from(mailAccountSkill).all();
  return db
    .select()
    .from(aiSkill)
    .orderBy(asc(aiSkill.name))
    .all()
    .map((s) => ({
      ...s,
      accounts: links.filter((l) => l.skillId === s.id).map((l) => ({ accountId: l.accountId, mode: l.mode })),
    }));
}

export function getSkill(db: Db, admin: MailUser, id: string): SkillWithAccounts {
  const skill = listSkills(db, admin).find((s) => s.id === id);
  if (!skill) throw userError(ai, "skill.notFound");
  return skill;
}

function assertNameFree(db: Db, name: string, id: string | null): void {
  const other = db.select({ id: aiSkill.id }).from(aiSkill).where(eq(aiSkill.name, name)).get();
  if (other && other.id !== id) throw userError(ai, "skill.duplicate", { name });
}

export function createSkill(
  db: Db,
  admin: MailUser,
  input: SkillInput,
  { source = "scritta", now = new Date() }: { source?: SkillSource; now?: Date } = {},
): SkillWithAccounts {
  assertMailAdmin(admin);
  const data = skillSchema.parse(input);
  assertNameFree(db, data.name, null);
  const id = randomUUID();
  db.insert(aiSkill).values({ id, ...data, source, version: 1, createdAt: now, updatedAt: now }).run();
  return getSkill(db, admin, id);
}

/** The whole skill; the version goes up, the assignments stay. */
export function updateSkill(
  db: Db,
  admin: MailUser,
  id: string,
  input: SkillInput,
  { source, now = new Date() }: { source?: SkillSource; now?: Date } = {},
): SkillWithAccounts {
  assertMailAdmin(admin);
  const data = skillSchema.parse(input);
  const current = db.select().from(aiSkill).where(eq(aiSkill.id, id)).get();
  if (!current) throw userError(ai, "skill.notFound");
  assertNameFree(db, data.name, id);
  db.update(aiSkill)
    .set({ ...data, source: source ?? current.source, version: current.version + 1, updatedAt: now })
    .where(eq(aiSkill.id, id))
    .run();
  return getSkill(db, admin, id);
}

export function setSkillEnabled(db: Db, admin: MailUser, id: string, enabled: boolean, now: Date = new Date()): void {
  assertMailAdmin(admin);
  const res = db.update(aiSkill).set({ enabled, updatedAt: now }).where(eq(aiSkill.id, id)).run();
  if (!Number(res.changes)) throw userError(ai, "skill.notFound");
}

export function deleteSkill(db: Db, admin: MailUser, id: string): void {
  assertMailAdmin(admin);
  if (!Number(db.delete(aiSkill).where(eq(aiSkill.id, id)).run().changes)) throw userError(ai, "skill.notFound");
}

function checkMode(mode: SkillMode): void {
  if (!SKILL_MODES.includes(mode)) throw userError(ai, "skill.pickMode");
}

/** The skills of one mailbox, replacing the previous choice. */
export function setAccountSkills(db: Db, admin: MailUser, accountId: string, skills: { skillId: string; mode: SkillMode }[]): void {
  assertMailAdmin(admin);
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    if (!t.select({ id: mailAccount.id }).from(mailAccount).where(eq(mailAccount.id, accountId)).get()) {
      throw userError(mailErrors, "access.accountNotFound");
    }
    const wanted = new Map(skills.map((s) => [s.skillId, s.mode]));
    wanted.forEach(checkMode);
    const found = wanted.size ? t.select({ id: aiSkill.id }).from(aiSkill).where(inArray(aiSkill.id, [...wanted.keys()])).all() : [];
    if (found.length !== wanted.size) throw userError(ai, "skill.notFound");
    t.delete(mailAccountSkill).where(eq(mailAccountSkill.accountId, accountId)).run();
    for (const [skillId, mode] of wanted) t.insert(mailAccountSkill).values({ accountId, skillId, mode }).run();
  });
}

/** The mailboxes of one skill, replacing the previous choice. */
export function setSkillAccounts(db: Db, admin: MailUser, skillId: string, accounts: { accountId: string; mode: SkillMode }[]): void {
  assertMailAdmin(admin);
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    if (!t.select({ id: aiSkill.id }).from(aiSkill).where(eq(aiSkill.id, skillId)).get()) throw userError(ai, "skill.notFound");
    const wanted = new Map(accounts.map((a) => [a.accountId, a.mode]));
    wanted.forEach(checkMode);
    const found = wanted.size
      ? t.select({ id: mailAccount.id }).from(mailAccount).where(inArray(mailAccount.id, [...wanted.keys()])).all()
      : [];
    if (found.length !== wanted.size) throw userError(mailErrors, "access.accountNotFound");
    t.delete(mailAccountSkill).where(eq(mailAccountSkill.skillId, skillId)).run();
    for (const [accountId, mode] of wanted) t.insert(mailAccountSkill).values({ accountId, skillId, mode }).run();
  });
}

/** Enabled skills of a mailbox, by how they are used. No access check: callers check the mailbox. */
export function skillsForAccount(db: Db, accountId: string): { always: Skill[]; onDemand: Skill[] } {
  const rows = db
    .select({ skill: aiSkill, mode: mailAccountSkill.mode })
    .from(mailAccountSkill)
    .innerJoin(aiSkill, eq(aiSkill.id, mailAccountSkill.skillId))
    .where(eq(mailAccountSkill.accountId, accountId))
    .orderBy(asc(aiSkill.name))
    .all()
    .filter((r) => r.skill.enabled);
  return {
    always: rows.filter((r) => r.mode === "sempre").map((r) => r.skill),
    onDemand: rows.filter((r) => r.mode === "su_richiesta").map((r) => r.skill),
  };
}
