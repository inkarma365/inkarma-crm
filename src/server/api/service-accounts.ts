import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { apiAction, user } from "@/db/schema";
import { slugify } from "@/domain/categories";
import { personNameSchema } from "@/domain/users";
import messages from "@/i18n/messages/api-settings";
import { userError } from "@/server/errors";

export const SERVICE_ACCOUNT_NOT_FOUND = messages.it.error.accountNotFound;
export const SERVICE_ACCOUNT_ADMIN_ONLY = messages.it.error.accountAdminOnly;

/** The email is synthetic (`.invalid` never resolves) and is shown nowhere outside the admin page. */
export type ServiceAccount = { id: string; name: string; email: string; active: boolean; createdAt: Date };

const cols = { id: user.id, name: user.name, email: user.email, banned: user.banned, createdAt: user.createdAt };

function toAccount(r: { id: string; name: string; email: string; banned: boolean | null; createdAt: Date }): ServiceAccount {
  return { id: r.id, name: r.name, email: r.email, active: !r.banned, createdAt: r.createdAt };
}

function getAccount(db: Db, id: string): ServiceAccount {
  const r = db.select(cols).from(user).where(and(eq(user.id, id), eq(user.isService, true))).get();
  if (!r) throw userError(messages, "error.accountNotFound");
  return toAccount(r);
}

/** Four random chars of the base32 lowercase alphabet. */
function rand4(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  const bytes = randomBytes(4);
  return Array.from(bytes, (b) => alphabet[b % 32]).join("");
}

/**
 * Creates the identity an API key acts as: a `user` row with `isService`, role "user" (never admin),
 * a synthetic email `agente-<slug>-<rand4>@service.invalid` and no `account` row (no password).
 * Only an administrator may create one.
 */
export function createServiceAccount(db: Db, input: { name: string }, byAdminId: string): ServiceAccount {
  const admin = db.select({ role: user.role, isService: user.isService }).from(user).where(eq(user.id, byAdminId)).get();
  if (!admin || admin.role !== "admin" || admin.isService) throw userError(messages, "error.accountAdminOnly");
  const name = personNameSchema.parse(input.name);
  const slug = slugify(name).replace(/_/g, "-") || "agente";
  const id = randomUUID();
  for (let attempt = 0; ; attempt++) {
    const email = `agente-${slug}-${rand4()}@service.invalid`;
    try {
      db.insert(user).values({ id, name, email, role: "user", isService: true, emailVerified: true, notifyPush: false, notifyEmail: false }).run();
      return getAccount(db, id);
    } catch (e) {
      if (attempt >= 5 || !/UNIQUE/i.test((e as Error).message)) throw e; // email collision: draw another suffix
    }
  }
}

export function renameServiceAccount(db: Db, id: string, input: { name: string }): ServiceAccount {
  const name = personNameSchema.parse(input.name);
  getAccount(db, id);
  db.update(user).set({ name, updatedAt: new Date() }).where(eq(user.id, id)).run();
  return getAccount(db, id);
}

/**
 * Deactivate (banned: every key of the account stops working) or reactivate. Deactivating also
 * cancels the approval requests it still has pending, in the same transaction.
 */
export function setServiceAccountActive(db: Db, id: string, active: boolean, now: Date = new Date()): ServiceAccount {
  getAccount(db, id);
  db.transaction((tx) => {
    tx.update(user)
      // i18n: data (stored ban reason of a service account, shown nowhere)
      .set(active ? { banned: false, banReason: null, updatedAt: now } : { banned: true, banReason: "Disattivato dall'amministratore", updatedAt: now })
      .where(eq(user.id, id))
      .run();
    if (!active) {
      tx.update(apiAction)
        .set({ status: "cancelled", decidedAt: now })
        .where(and(eq(apiAction.userId, id), eq(apiAction.status, "pending")))
        .run();
    }
  });
  return getAccount(db, id);
}

export function listServiceAccounts(db: Db): ServiceAccount[] {
  return db.select(cols).from(user).where(eq(user.isService, true)).orderBy(asc(user.name)).all().map(toAccount);
}
