/**
 * Who may touch which mailbox. Administrators see every mailbox; operators only those with a row in
 * `mail_account_access`. Every server function that reads or changes mail goes through
 * `assertAccountAccess` (or filters with `accessibleAccountIds`).
 */
import { isLocale, type Locale } from "@/i18n/locales";
import { and, asc, eq, or, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailAccountAccess, user as userTable } from "@/db/schema";
import type { SessionUser } from "@/lib/session";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { tFor } from "@/i18n/translate";
import { userError } from "@/server/errors";

export type MailUser = Pick<SessionUser, "id" | "role">;

/** The same answer for a mailbox that does not exist and one the user may not see. */
export const ACCOUNT_NOT_FOUND = tFor(mailErrors, "it")("access.accountNotFound");

/** Mailbox settings, AI, knowledge base, skills, rules and access: administrators only. */
export function canManageMail(user: MailUser): boolean {
  return user.role === "admin";
}

export function assertMailAdmin(user: MailUser): void {
  if (!canManageMail(user)) throw userError(mailErrors, "access.adminOnly");
}

/** Ids of the mailboxes the user may see (enabled or not), in display order. */
export function accessibleAccountIds(db: Db, user: MailUser): string[] {
  const order = [asc(mailAccount.sortOrder), asc(mailAccount.name)] as const;
  const rows = canManageMail(user)
    ? db.select({ id: mailAccount.id }).from(mailAccount).orderBy(...order).all()
    : db
        .select({ id: mailAccount.id })
        .from(mailAccount)
        .innerJoin(mailAccountAccess, and(eq(mailAccountAccess.accountId, mailAccount.id), eq(mailAccountAccess.userId, user.id)))
        .orderBy(...order)
        .all();
  return rows.map((r) => r.id);
}

export function canAccessAccount(db: Db, user: MailUser, accountId: string): boolean {
  if (canManageMail(user)) {
    return !!db.select({ id: mailAccount.id }).from(mailAccount).where(eq(mailAccount.id, accountId)).get();
  }
  return !!db
    .select({ id: mailAccountAccess.accountId })
    .from(mailAccountAccess)
    .where(and(eq(mailAccountAccess.accountId, accountId), eq(mailAccountAccess.userId, user.id)))
    .get();
}

/** Throws `UserError("Casella non trovata")`: never reveals that a mailbox exists. */
export function assertAccountAccess(db: Db, user: MailUser, accountId: string): void {
  if (!canAccessAccount(db, user, accountId)) throw userError(mailErrors, "access.accountNotFound");
}

/**
 * Users to notify about a mailbox: those with access and `notify`, and the administrators who did
 * not turn it off (an administrator's row, if any, only stores that choice). Banned users never.
 */
export function mailNotifyUserIds(db: Db, accountId: string): string[] {
  const choice = new Map(
    db
      .select({ userId: mailAccountAccess.userId, notify: mailAccountAccess.notify })
      .from(mailAccountAccess)
      .where(eq(mailAccountAccess.accountId, accountId))
      .all()
      .map((r) => [r.userId, r.notify]),
  );
  return db
    .select({ id: userTable.id, role: userTable.role, banned: userTable.banned })
    .from(userTable)
    .all()
    .filter((u) => !u.banned && (choice.get(u.id) ?? u.role === "admin"))
    .map((u) => u.id);
}

/** Whether an active Croatian-speaking administrator or mailbox member can read this mailbox. */
export function mailboxNeedsHr(db: Db, accountId: string): boolean {
  const users = db.select({ id: userTable.id, role: userTable.role }).from(userTable)
    .where(and(eq(userTable.locale, "hr"), or(eq(userTable.banned, false), isNull(userTable.banned)))).all();
  return users.some((u) => u.role === "admin" || !!db.select({ id: mailAccountAccess.userId })
    .from(mailAccountAccess).where(and(eq(mailAccountAccess.accountId, accountId), eq(mailAccountAccess.userId, u.id))).get());
}

/** The language of a user, for results that carry text (no request needed). */
export function userLocale(db: Db, userId: string): Locale {
  const found = db.select({ locale: userTable.locale }).from(userTable).where(eq(userTable.id, userId)).get()?.locale;
  return isLocale(found) ? found : "it";
}
