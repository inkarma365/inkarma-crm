/**
 * Mailboxes. SERVER ONLY: client components may `import type` from here, never a value.
 * Everything returned to the interface is `MailAccountPublic`, without the password; the clear
 * password exists only in `getAccountCredentials`, for the IMAP and SMTP connections.
 */
import { randomUUID } from "node:crypto";
import { asc, eq, inArray, ne, and, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailAccountAccess, user as userTable } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/domain/crypto";
import { defaultMonogram } from "@/domain/mail/colors";
import {
  accountCreateSchema,
  accountUpdateSchema,
  type AccountCreateInput,
  type AccountUpdateInput,
} from "@/domain/mail/validation";
import { UserError } from "@/server/errors";
import { getSecretsKey } from "@/server/secrets";
import { accessibleAccountIds, ACCOUNT_NOT_FOUND, assertAccountAccess, assertMailAdmin, type MailUser } from "./access";

type AccountRow = typeof mailAccount.$inferSelect;
export type MailAccountPublic = Omit<AccountRow, "passwordEnc" | "syncLeaseUntil" | "syncLeaseOwner">;

/** What a connection needs. Holds the clear password: never log it, store it or send it to the browser. */
export type AccountCredentials = Pick<
  AccountRow,
  | "id"
  | "name"
  | "email"
  | "displayName"
  | "imapHost"
  | "imapPort"
  | "imapSecurity"
  | "smtpHost"
  | "smtpPort"
  | "smtpSecurity"
  | "username"
  | "signature"
  | "syncDays"
> & { password: string };

export type AccountOptions = { now?: Date; secretsKey?: string };

const passwordAad = (id: string) => `mail_account:${id}`;
const DUPLICATE = "Esiste già una casella con questo indirizzo";

function toPublic(row: AccountRow): MailAccountPublic {
  const { passwordEnc: _p, syncLeaseUntil: _u, syncLeaseOwner: _o, ...rest } = row;
  void _p;
  void _u;
  void _o;
  return rest;
}

function findRow(db: Db, id: string): AccountRow {
  const row = db.select().from(mailAccount).where(eq(mailAccount.id, id)).get();
  if (!row) throw new UserError(ACCOUNT_NOT_FOUND);
  return row;
}

function assertEmailFree(db: Db, email: string, exceptId = ""): void {
  const taken = db
    .select({ id: mailAccount.id })
    .from(mailAccount)
    .where(and(eq(mailAccount.email, email), ne(mailAccount.id, exceptId)))
    .get();
  if (taken) throw new UserError(DUPLICATE);
}

export function listAccounts(db: Db, user: MailUser): MailAccountPublic[] {
  const ids = accessibleAccountIds(db, user);
  if (ids.length === 0) return [];
  return db
    .select()
    .from(mailAccount)
    .where(inArray(mailAccount.id, ids))
    .orderBy(asc(mailAccount.sortOrder), asc(mailAccount.name))
    .all()
    .map(toPublic);
}

export function getAccount(db: Db, user: MailUser, id: string): MailAccountPublic {
  assertAccountAccess(db, user, id);
  return toPublic(findRow(db, id));
}

export function createAccount(db: Db, admin: MailUser, input: AccountCreateInput, opts: AccountOptions = {}): MailAccountPublic {
  assertMailAdmin(admin);
  const { password, monogram, ...data } = accountCreateSchema.parse(input);
  assertEmailFree(db, data.email);
  const id = randomUUID();
  const now = opts.now ?? new Date();
  const last = db.select({ n: sql<number>`coalesce(max(${mailAccount.sortOrder}), -1)` }).from(mailAccount).get();
  db.insert(mailAccount)
    .values({
      ...data,
      id,
      monogram: monogram ?? defaultMonogram(data.name),
      passwordEnc: encryptSecret(password, opts.secretsKey ?? getSecretsKey(), passwordAad(id)),
      sortOrder: Number(last?.n ?? -1) + 1,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return toPublic(findRow(db, id));
}

/** Fields of the IMAP connection: changing one forgets the previous synchronization error. */
const CONNECTION_FIELDS = ["imapHost", "imapPort", "imapSecurity", "username"] as const;

export function updateAccount(
  db: Db,
  admin: MailUser,
  id: string,
  patch: AccountUpdateInput,
  opts: AccountOptions = {},
): MailAccountPublic {
  assertMailAdmin(admin);
  const row = findRow(db, id);
  const { password, ...data } = accountUpdateSchema.parse(patch);
  if (data.email) assertEmailFree(db, data.email, id);
  const reconnect = !!password || CONNECTION_FIELDS.some((k) => data[k] !== undefined && data[k] !== row[k]);
  // the saved password goes only to the server it was given for
  const newServer = (["imapHost", "smtpHost"] as const).some((k) => data[k] !== undefined && data[k] !== row[k]);
  if (newServer && !password) throw new UserError("Hai cambiato il server: inserisci di nuovo la password della casella");
  db.update(mailAccount)
    .set({
      ...data,
      ...(password ? { passwordEnc: encryptSecret(password, opts.secretsKey ?? getSecretsKey(), passwordAad(id)) } : {}),
      ...(reconnect ? { syncState: { status: "mai" as const, lastSyncAt: row.syncState.lastSyncAt } } : {}),
      updatedAt: opts.now ?? new Date(),
    })
    .where(eq(mailAccount.id, id))
    .run();
  return toPublic(findRow(db, id));
}

/**
 * Removes the mailbox from the CRM (folders, messages, drafts, rules cascade). The mail server is
 * not touched.
 */
export function deleteAccount(db: Db, admin: MailUser, id: string): void {
  assertMailAdmin(admin);
  findRow(db, id);
  db.delete(mailAccount).where(eq(mailAccount.id, id)).run();
}

export function getAccountAccess(db: Db, admin: MailUser, accountId: string): { userId: string; notify: boolean }[] {
  assertMailAdmin(admin);
  findRow(db, accountId);
  return db
    .select({ userId: mailAccountAccess.userId, notify: mailAccountAccess.notify })
    .from(mailAccountAccess)
    .where(eq(mailAccountAccess.accountId, accountId))
    .all();
}

/**
 * Replaces the access rows of a mailbox. `notify[userId]` sets the notifications; when absent the
 * stored choice is kept (new rows: on). A row for an administrator only stores that choice.
 */
export function setAccountAccess(
  db: Db,
  admin: MailUser,
  accountId: string,
  userIds: string[],
  notify: Record<string, boolean> = {},
): void {
  const previous = new Map(getAccountAccess(db, admin, accountId).map((r) => [r.userId, r.notify]));
  const ids = [...new Set(userIds)];
  if (ids.length) {
    const known = db.select({ id: userTable.id }).from(userTable).where(inArray(userTable.id, ids)).all();
    if (known.length !== ids.length) throw new UserError("Uno degli utenti non esiste");
  }
  db.transaction((tx) => {
    tx.delete(mailAccountAccess).where(eq(mailAccountAccess.accountId, accountId)).run();
    for (const userId of ids) {
      tx.insert(mailAccountAccess)
        .values({ accountId, userId, notify: notify[userId] ?? previous.get(userId) ?? true })
        .run();
    }
  });
}

/** `ids`: every mailbox, in the new order. */
export function reorderAccounts(db: Db, admin: MailUser, ids: string[]): void {
  assertMailAdmin(admin);
  const known = new Set(accessibleAccountIds(db, admin));
  if (ids.length !== known.size || new Set(ids).size !== ids.length || !ids.every((id) => known.has(id))) {
    throw new UserError("L'elenco delle caselle è cambiato: ricarica la pagina");
  }
  db.transaction((tx) => {
    ids.forEach((id, i) => tx.update(mailAccount).set({ sortOrder: i }).where(eq(mailAccount.id, id)).run());
  });
}

/**
 * Connection data with the clear password, for the IMAP/SMTP code only. No user check: callers
 * either run in the worker or have already called `assertAccountAccess`.
 */
export function getAccountCredentials(db: Db, id: string, opts: AccountOptions = {}): AccountCredentials {
  const row = findRow(db, id);
  let password: string;
  try {
    password = decryptSecret(row.passwordEnc, opts.secretsKey ?? getSecretsKey(), passwordAad(id));
  } catch {
    throw new UserError("Password della casella illeggibile: reinseriscila in Impostazioni › Caselle");
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    displayName: row.displayName,
    imapHost: row.imapHost,
    imapPort: row.imapPort,
    imapSecurity: row.imapSecurity,
    smtpHost: row.smtpHost,
    smtpPort: row.smtpPort,
    smtpSecurity: row.smtpSecurity,
    username: row.username,
    signature: row.signature,
    syncDays: row.syncDays,
    password,
  };
}
