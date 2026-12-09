import { and, eq, ne, or, isNull, sql, asc, desc } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { mailAccountAccess, user } from "@/db/schema";
import {
  newUserSchema,
  PASSWORD_MAX,
  PASSWORD_MIN,
  passwordChangeSchema,
  passwordSchema,
  personNameSchema,
  type NewUserInput,
  type PasswordChangeInput,
  localeSchema,
  type Role,
} from "@/domain/users";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/i18n/locales";
import type { Auth } from "@/lib/auth-core";
import { userError } from "@/server/errors";
import { LATEST_NEWS } from "@/domain/news";
import { markNewsSeen } from "@/server/news";
import domainMsg from "@/i18n/messages/server-domain";
import msg from "@/i18n/messages/server-core";
import { vmsg } from "@/i18n/zod";
import { ref, renderRef } from "@/i18n/ref";

export const SELF_DEACTIVATE = renderRef(ref(msg, "users.selfDeactivate"), "it");
export const SELF_ROLE = renderRef(ref(msg, "users.selfRole"), "it");
export const LAST_ADMIN = renderRef(ref(msg, "users.lastAdmin"), "it");
export const USER_NOT_FOUND = renderRef(ref(msg, "users.notFound"), "it");
export const EMAIL_TAKEN = renderRef(ref(msg, "users.emailTaken"), "it");
export const NOT_ALLOWED = renderRef(ref(msg, "users.notAllowed"), "it");

/** A row of the team list (settings → Utenti). No password, sessions or ban reason. */
export type TeamMember = {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  locale: Locale;
  createdAt: Date;
};

/**
 * The Better Auth admin endpoints this module uses, already bound to the acting admin's
 * session headers (see `adminApi`). Every call is checked again by Better Auth itself.
 */
export type AdminApi = {
  createUser(body: {
    email: string;
    password: string;
    name: string;
    role: Role;
    data?: { locale: Locale };
  }): Promise<{ id: string }>;
  setRole(body: { userId: string; role: Role }): Promise<void>;
  banUser(body: { userId: string; banReason?: string }): Promise<void>;
  unbanUser(body: { userId: string }): Promise<void>;
  setUserPassword(body: { userId: string; newPassword: string }): Promise<void>;
  revokeUserSessions(body: { userId: string }): Promise<void>;
};

function isApiError(e: unknown): e is { status: string | number; body?: { code?: string } } {
  return typeof e === "object" && e !== null && "status" in e && (e as { name?: string }).name === "APIError";
}

/** Better Auth errors → Italian UserErrors where the user can act on them; others rethrown. */
function mapError(e: unknown): never {
  if (isApiError(e)) {
    const code = e.body?.code ?? "";
    if (code.startsWith("USER_ALREADY_EXISTS")) throw userError(msg, "users.emailTaken");
    if (code === "USER_NOT_FOUND") throw userError(msg, "users.notFound");
    if (code === "PASSWORD_TOO_SHORT") throw userError(domainMsg, "users.passwordShort", { min: PASSWORD_MIN });
    if (code === "PASSWORD_TOO_LONG") throw userError(domainMsg, "users.passwordLong", { max: PASSWORD_MAX });
    if (e.status === "FORBIDDEN" || e.status === "UNAUTHORIZED" || e.status === 403 || e.status === 401) {
      throw userError(msg, "users.notAllowed");
    }
  }
  throw e;
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    mapError(e);
  }
}

/** Binds Better Auth's admin endpoints (`auth.api.*`) to the acting admin's request headers. */
export function adminApi(api: Auth["api"], headers: Headers): AdminApi {
  return {
    async createUser(body) {
      const r = await call(() => api.createUser({ body, headers }));
      return { id: r.user.id };
    },
    async setRole(body) {
      await call(() => api.setRole({ body, headers }));
    },
    async banUser(body) {
      await call(() => api.banUser({ body, headers }));
    },
    async unbanUser(body) {
      await call(() => api.unbanUser({ body, headers }));
    },
    async setUserPassword(body) {
      await call(() => api.setUserPassword({ body, headers }));
    },
    async revokeUserSessions(body) {
      await call(() => api.revokeUserSessions({ body, headers }));
    },
  };
}

const activeCond = or(isNull(user.banned), eq(user.banned, false));

function toMember(r: {
  id: string;
  name: string;
  email: string;
  role: string | null;
  banned: boolean | null;
  locale: string;
  createdAt: Date;
}): TeamMember {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    role: r.role === "admin" ? "admin" : "user",
    active: !r.banned,
    locale: isLocale(r.locale) ? r.locale : DEFAULT_LOCALE,
    createdAt: r.createdAt,
  };
}

const memberCols = {
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  banned: user.banned,
  locale: user.locale,
  createdAt: user.createdAt,
};

/**
 * Serializes user-admin mutations (create, role, (de)activation, password reset) in this process.
 * The guards read SQLite synchronously but the Better Auth write comes after an `await`: without
 * the queue two admins demoting each other at once would both pass `assertKeepsActiveAdmin`.
 * The app runs as one Node process; the queue lives on globalThis so every bundle shares it.
 * A rejected step does not block the ones queued after it.
 */
const LOCK = Symbol.for("inkarma.userAdminLock");
type LockHolder = { [LOCK]?: Promise<unknown> };

function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const g = globalThis as LockHolder;
  const run = (g[LOCK] ?? Promise.resolve()).then(fn);
  g[LOCK] = run.catch(() => undefined);
  return run;
}

/** Every person, active ones first, then by name (service accounts of the API are managed elsewhere). */
export function listTeam(db: Db): TeamMember[] {
  return db
    .select(memberCols)
    .from(user)
    .where(eq(user.isService, false))
    .orderBy(desc(sql`coalesce(${user.banned}, 0) = 0`), asc(user.name))
    .all()
    .map(toMember);
}

function getMember(db: Db, id: string): TeamMember {
  // a service account is not a person: no role change, deactivation or password reset from the team page
  const r = db.select(memberCols).from(user).where(and(eq(user.id, id), eq(user.isService, false))).get();
  if (!r) throw userError(msg, "users.notFound");
  return toMember(r);
}

/**
 * Throws LAST_ADMIN when `targetId` is an active admin and no other active admin exists, i.e.
 * when demoting or deactivating it would leave nobody able to manage the CRM.
 */
export function assertKeepsActiveAdmin(db: Db, targetId: string): void {
  const target = db.select(memberCols).from(user).where(eq(user.id, targetId)).get();
  if (!target || target.role !== "admin" || target.banned) return;
  const others = db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.role, "admin"), activeCond, ne(user.id, targetId)))
    .all();
  if (others.length === 0) throw userError(msg, "users.lastAdmin");
}

/** Creates a user with a temporary password (the admin hands it over). */
export function createTeamUser(db: Db, api: AdminApi, input: NewUserInput): Promise<TeamMember> {
  return serialized(async () => {
    const v = newUserSchema.parse(input);
    const taken = db.select({ id: user.id }).from(user).where(eq(user.email, v.email)).get();
    if (taken) throw userError(msg, "users.emailTaken");
    const { id } = await api.createUser({
      email: v.email,
      password: v.password,
      name: v.name,
      role: v.role,
      data: { locale: v.locale },
    });
    // belt and braces: the column is the source of truth whatever the admin endpoint did with `data`
    db.update(user).set({ locale: v.locale }).where(eq(user.id, id)).run();
    // a new account starts up to date: "Novità" is about what changes from now on
    markNewsSeen(db, id, LATEST_NEWS);
    return getMember(db, id);
  });
}

const roleInput = z.object({ userId: z.string().min(1), role: z.enum(["admin", "user"], { error: vmsg(msg, "users.roleInvalid") }) });

/** Amministratore ↔ Operatore. Never on yourself; never demotes the last active admin. */
export function changeRole(
  db: Db,
  api: AdminApi,
  actorId: string,
  input: { userId: string; role: Role },
): Promise<TeamMember> {
  return serialized(async () => {
    const { userId, role } = roleInput.parse(input);
    const target = getMember(db, userId);
    if (userId === actorId) throw userError(msg, "users.selfRole");
    if (target.role === role) return target;
    if (role !== "admin") assertKeepsActiveAdmin(db, userId);
    await api.setRole({ userId, role });
    // an administrator's mailbox rows only hold the notification choice: as an operator they would
    // grant access to every mailbox the admin ever touched. Access is given again, by hand.
    if (role !== "admin") db.delete(mailAccountAccess).where(eq(mailAccountAccess.userId, userId)).run();
    return getMember(db, userId);
  });
}

/** Changes the interface language of any user (admin only: the caller checks). */
export function setUserLocale(db: Db, input: { userId: string; locale: Locale }): TeamMember {
  const locale = localeSchema.parse(input.locale);
  const target = getMember(db, input.userId);
  db.update(user).set({ locale, updatedAt: new Date() }).where(eq(user.id, target.id)).run();
  return getMember(db, target.id);
}

/**
 * Deactivate (Better Auth ban, permanent, which also deletes every session) or reactivate.
 * A deactivated user cannot log in, is not assignable (getActiveUserIds, listUsers) and gets no
 * team notifications. Never on yourself; never the last active admin.
 */
export function setUserActive(
  db: Db,
  api: AdminApi,
  actorId: string,
  input: { userId: string; active: boolean },
): Promise<TeamMember> {
  return serialized(async () => {
    const target = getMember(db, input.userId);
    if (input.active) {
      if (!target.active) await api.unbanUser({ userId: target.id });
      return getMember(db, target.id);
    }
    if (target.id === actorId) throw userError(msg, "users.selfDeactivate");
    if (!target.active) return target;
    assertKeepsActiveAdmin(db, target.id);
    await api.banUser({ userId: target.id, banReason: "Disattivato dall'amministratore" });
    await api.revokeUserSessions({ userId: target.id }); // banUser already does it; explicit on purpose
    return getMember(db, target.id);
  });
}

/** Sets a new temporary password and closes every session of that user. */
export function resetUserPassword(
  db: Db,
  api: AdminApi,
  input: { userId: string; password: string },
): Promise<void> {
  return serialized(async () => {
    const password = passwordSchema.parse(input.password);
    const target = getMember(db, input.userId);
    await api.setUserPassword({ userId: target.id, newPassword: password });
    await api.revokeUserSessions({ userId: target.id });
  });
}

// ------------------------------------------------------------------------------------------
// Own profile (any signed-in user): Better Auth endpoints with the user's own headers
// ------------------------------------------------------------------------------------------

export const WRONG_PASSWORD = renderRef(ref(msg, "users.wrongPassword"), "it");

/** Changes the signed-in user's display name. Returns the normalized name. */
export async function updateOwnName(api: Auth["api"], headers: Headers, rawName: string): Promise<string> {
  const name = personNameSchema.parse(rawName);
  await call(() => api.updateUser({ body: { name }, headers }));
  return name;
}

/**
 * Changes the signed-in user's password after checking the current one. With
 * `revokeOtherSessions` every other session is closed (this one gets a fresh cookie).
 */
export async function changeOwnPassword(api: Auth["api"], headers: Headers, input: PasswordChangeInput): Promise<void> {
  const v = passwordChangeSchema.parse(input);
  try {
    await api.changePassword({
      body: { currentPassword: v.currentPassword, newPassword: v.newPassword, revokeOtherSessions: v.revokeOtherSessions },
      headers,
    });
  } catch (e) {
    if (isApiError(e) && e.body?.code === "INVALID_PASSWORD") throw userError(msg, "users.wrongPassword");
    mapError(e);
  }
}
