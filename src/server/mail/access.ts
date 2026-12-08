/**
 * Who may touch which mailbox. Administrators see every mailbox; operators only those with a row in
 * `mail_account_access`. Every server function that reads or changes mail goes through
 * `assertAccountAccess` (or filters with `accessibleAccountIds`).
 */
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailAccountAccess, user as userTable } from "@/db/schema";
import type { SessionUser } from "@/lib/session";
import { UserError } from "@/server/errors";

export type MailUser = Pick<SessionUser, "id" | "role">;

/** The same answer for a mailbox that does not exist and one the user may not see. */
export const ACCOUNT_NOT_FOUND = "Casella non trovata";

/** Mailbox settings, AI, knowledge base, skills, rules and access: administrators only. */
export function canManageMail(user: MailUser): boolean {
  return user.role === "admin";
}

export function assertMailAdmin(user: MailUser): void {
  if (!canManageMail(user)) throw new UserError("Operazione riservata agli amministratori");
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
  if (!canAccessAccount(db, user, accountId)) throw new UserError(ACCOUNT_NOT_FOUND);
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
