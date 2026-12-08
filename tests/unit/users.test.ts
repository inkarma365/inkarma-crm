import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { mailAccount, mailAccountAccess, session, user } from "@/db/schema";
import { generatePassword, newUserSchema, passwordChangeSchema, personNameSchema, PASSWORD_MIN } from "@/domain/users";
import { createAuth } from "@/lib/auth-core";
import { getActiveUserIds } from "@/server/active-users";
import { UserError } from "@/server/errors";
import { listUsers } from "@/server/job-list";
import {
  type AdminApi,
  adminApi,
  assertKeepsActiveAdmin,
  changeRole,
  createTeamUser,
  EMAIL_TAKEN,
  LAST_ADMIN,
  listTeam,
  resetUserPassword,
  SELF_DEACTIVATE,
  SELF_ROLE,
  setUserActive,
  setUserLocale,
} from "@/server/users";
import { createTestDb } from "../helpers/db";
import { LATEST_NEWS } from "@/domain/news";
import { lastSeenNews } from "@/server/news";

const PW = "Password-123";
// real password hashing (scrypt) for several users per test: slow on a busy machine
vi.setConfig({ testTimeout: 30_000 });

/** Real Better Auth on an in-memory DB: one admin (signed in) and one operator. */
async function setup() {
  const db = createTestDb();
  const auth = createAuth(db);
  const boot = async (email: string, name: string, role: "admin" | "user") =>
    (await auth.api.createUser({ body: { email, name, password: PW, role } })).user.id;
  const adminId = await boot("admin@x.it", "Admin", "admin");
  const opId = await boot("op@x.it", "Operatore", "user");
  const signIn = async (email: string, password = PW) => {
    const r = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
    const cookie = r.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    return new Headers({ cookie });
  };
  const api = adminApi(auth.api, await signIn("admin@x.it"));
  const sessionsOf = (id: string) => db.select().from(session).where(eq(session.userId, id)).all().length;
  return { db, auth, api, adminId, opId, signIn, sessionsOf };
}

async function rejection(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error("expected a rejection");
}

describe("users: create", () => {
  it("creates an operator who can sign in, with normalized email", async () => {
    const { db, api, signIn } = await setup();
    const m = await createTeamUser(db, api, { name: "  Giulia Bianchi ", email: " Giulia@X.it ", password: "Tempor-4567", role: "user" });
    expect(m).toMatchObject({ name: "Giulia Bianchi", email: "giulia@x.it", role: "user", active: true });
    await expect(signIn("giulia@x.it", "Tempor-4567")).resolves.toBeInstanceOf(Headers);
    expect(listTeam(db).map((u) => u.email)).toContain("giulia@x.it");
    expect(lastSeenNews(db, m.id)).toBe(LATEST_NEWS); // starts up to date: no "Novità" window
  });

  it("stores the chosen language (default Italian) and lets an admin change it", async () => {
    const { db, api } = await setup();
    const it1 = await createTeamUser(db, api, { name: "Italiana", email: "it@x.it", password: "Tempor-4567", role: "user" });
    expect(it1.locale).toBe("it");
    const hr = await createTeamUser(db, api, { name: "Hrvatica", email: "hr@x.it", password: "Tempor-4567", role: "user", locale: "hr" });
    expect(hr.locale).toBe("hr");
    expect(db.select({ locale: user.locale }).from(user).where(eq(user.id, hr.id)).get()?.locale).toBe("hr");
    expect(setUserLocale(db, { userId: it1.id, locale: "hr" }).locale).toBe("hr");
    expect(() => setUserLocale(db, { userId: it1.id, locale: "en" as never })).toThrow();
    expect(newUserSchema.safeParse({ name: "Xy", email: "x@y.it", password: "Tempor-4567", role: "user" }).data?.locale).toBe("it");
  });

  it("creates an admin when asked", async () => {
    const { db, api } = await setup();
    const m = await createTeamUser(db, api, { name: "Capo", email: "capo@x.it", password: "Tempor-4567", role: "admin" });
    expect(m.role).toBe("admin");
  });

  it("rejects a taken email, a short password, a bad email and a missing name", async () => {
    const { db, api } = await setup();
    const taken = await rejection(createTeamUser(db, api, { name: "Altro", email: "OP@x.it", password: "Tempor-4567", role: "user" }));
    expect(taken).toBeInstanceOf(UserError);
    expect(taken.message).toBe(EMAIL_TAKEN);
    await expect(createTeamUser(db, api, { name: "Altro", email: "a@x.it", password: "corta", role: "user" })).rejects.toThrow(
      `almeno ${PASSWORD_MIN} caratteri`,
    );
    await expect(createTeamUser(db, api, { name: "Altro", email: "non-email", password: "Tempor-4567", role: "user" })).rejects.toThrow(
      "Email non valida",
    );
    await expect(createTeamUser(db, api, { name: " ", email: "b@x.it", password: "Tempor-4567", role: "user" })).rejects.toThrow(
      "Inserisci il nome",
    );
    expect(listTeam(db)).toHaveLength(2);
  });

  it("an operator session cannot use the admin API", async () => {
    const { db, auth, signIn } = await setup();
    const opApi = adminApi(auth.api, await signIn("op@x.it"));
    await expect(createTeamUser(db, opApi, { name: "Intruso", email: "i@x.it", password: "Tempor-4567", role: "admin" })).rejects.toThrow();
    expect(db.select().from(user).where(eq(user.email, "i@x.it")).get()).toBeUndefined();
  });
});

describe("users: guards", () => {
  it("an admin cannot deactivate themselves", async () => {
    const { db, api, adminId } = await setup();
    const e = await rejection(setUserActive(db, api, adminId, { userId: adminId, active: false }));
    expect(e).toBeInstanceOf(UserError);
    expect(e.message).toBe(SELF_DEACTIVATE);
    expect(listTeam(db).find((u) => u.id === adminId)?.active).toBe(true);
  });

  it("an admin cannot change their own role", async () => {
    const { db, api, adminId } = await setup();
    const e = await rejection(changeRole(db, api, adminId, { userId: adminId, role: "user" }));
    expect(e.message).toBe(SELF_ROLE);
    expect(listTeam(db).find((u) => u.id === adminId)?.role).toBe("admin");
  });

  it("the last active admin can never be removed or demoted", () => {
    const db = createTestDb();
    db.insert(user).values({ id: "a1", name: "A", email: "a1@x.it", role: "admin" }).run();
    db.insert(user).values({ id: "a2", name: "B", email: "a2@x.it", role: "admin", banned: true }).run();
    db.insert(user).values({ id: "u1", name: "C", email: "u1@x.it", role: "user" }).run();
    expect(() => assertKeepsActiveAdmin(db, "a1")).toThrow(LAST_ADMIN);
    // a banned admin or an operator is not the last active admin
    expect(() => assertKeepsActiveAdmin(db, "a2")).not.toThrow();
    expect(() => assertKeepsActiveAdmin(db, "u1")).not.toThrow();
    db.update(user).set({ banned: false }).where(eq(user.id, "a2")).run();
    expect(() => assertKeepsActiveAdmin(db, "a1")).not.toThrow();
  });

  it("demoting or deactivating another admin works while one admin remains", async () => {
    const { db, api, adminId } = await setup();
    const other = await createTeamUser(db, api, { name: "Vice", email: "vice@x.it", password: "Tempor-4567", role: "admin" });
    await changeRole(db, api, adminId, { userId: other.id, role: "user" });
    expect(listTeam(db).find((u) => u.id === other.id)?.role).toBe("user");
    await changeRole(db, api, adminId, { userId: other.id, role: "admin" });
    await setUserActive(db, api, adminId, { userId: other.id, active: false });
    expect(listTeam(db).find((u) => u.id === other.id)).toMatchObject({ role: "admin", active: false });
  });

  it("a demoted admin loses the mailbox rows that only held notification choices", async () => {
    const { db, api, adminId } = await setup();
    const other = await createTeamUser(db, api, { name: "Vice", email: "vice@x.it", password: "Tempor-4567", role: "admin" });
    const now = new Date();
    db.insert(mailAccount)
      .values({
        id: "a1", name: "Info", email: "info@example.com", color: "indaco", monogram: "In",
        imapHost: "imap.example.com", imapPort: 993, imapSecurity: "tls",
        smtpHost: "smtp.example.com", smtpPort: 465, smtpSecurity: "tls",
        username: "info@example.com", passwordEnc: "x", createdAt: now, updatedAt: now,
      })
      .run();
    db.insert(mailAccountAccess).values({ accountId: "a1", userId: other.id, notify: false }).run();
    await changeRole(db, api, adminId, { userId: other.id, role: "user" });
    expect(db.select().from(mailAccountAccess).all()).toEqual([]);
  });

  it("rejects an unknown user and an invalid role", async () => {
    const { db, api, adminId, opId } = await setup();
    await expect(setUserActive(db, api, adminId, { userId: "nope", active: false })).rejects.toThrow("Utente non trovato");
    await expect(changeRole(db, api, adminId, { userId: opId, role: "root" as "admin" })).rejects.toThrow();
  });
});

describe("users: deactivate, reactivate, reset password", () => {
  it("deactivation bans, revokes sessions and removes the user from assignment and pickers", async () => {
    const { db, api, adminId, opId, signIn, sessionsOf } = await setup();
    await signIn("op@x.it");
    expect(sessionsOf(opId)).toBeGreaterThan(0);
    await setUserActive(db, api, adminId, { userId: opId, active: false });
    expect(sessionsOf(opId)).toBe(0);
    expect(getActiveUserIds(db)).not.toContain(opId);
    expect(listUsers(db).map((u) => u.id)).not.toContain(opId);
    await expect(signIn("op@x.it")).rejects.toThrow();
    expect(listTeam(db).find((u) => u.id === opId)?.active).toBe(false);

    await setUserActive(db, api, adminId, { userId: opId, active: true });
    expect(getActiveUserIds(db)).toContain(opId);
    await expect(signIn("op@x.it")).resolves.toBeInstanceOf(Headers);
  });

  it("reset password: the old one stops working and other sessions are closed", async () => {
    const { db, api, opId, signIn, sessionsOf } = await setup();
    await signIn("op@x.it");
    await resetUserPassword(db, api, { userId: opId, password: "Nuova-Pass-99" });
    expect(sessionsOf(opId)).toBe(0);
    await expect(signIn("op@x.it")).rejects.toThrow();
    await expect(signIn("op@x.it", "Nuova-Pass-99")).resolves.toBeInstanceOf(Headers);
    await expect(resetUserPassword(db, api, { userId: opId, password: "x" })).rejects.toThrow(`almeno ${PASSWORD_MIN} caratteri`);
  });

  it("lists active users first, then by name, with Italian role labels available", async () => {
    const { db, api, adminId, opId } = await setup();
    await createTeamUser(db, api, { name: "Bruno", email: "bruno@x.it", password: "Tempor-4567", role: "user" });
    await setUserActive(db, api, adminId, { userId: opId, active: false });
    expect(listTeam(db).map((u) => u.name)).toEqual(["Admin", "Bruno", "Operatore"]);
  });
});

describe("domain/users", () => {
  it("generatePassword gives readable passwords long enough and different each time", () => {
    const a = generatePassword();
    const b = generatePassword();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(12);
    expect(a).toMatch(/^[A-Za-z0-9-]+$/);
    expect(a).not.toMatch(/[0O1lI]/);
    expect(newUserSchema.safeParse({ name: "Ok", email: "o@x.it", password: a, role: "user" }).success).toBe(true);
  });

  it("personNameSchema trims and bounds the name", () => {
    expect(personNameSchema.parse("  Anna  Rossi ")).toBe("Anna Rossi");
    expect(personNameSchema.safeParse("A").success).toBe(false);
    expect(personNameSchema.safeParse("x".repeat(81)).success).toBe(false);
  });

  it("passwordChangeSchema checks confirmation, length and difference", () => {
    const ok = { currentPassword: "Vecchia-123", newPassword: "Nuova-12345", confirm: "Nuova-12345", revokeOtherSessions: true };
    expect(passwordChangeSchema.safeParse(ok).success).toBe(true);
    const mismatch = passwordChangeSchema.safeParse({ ...ok, confirm: "Altra-12345" });
    expect(mismatch.error?.issues[0]?.message).toBe("Le due password non coincidono");
    expect(passwordChangeSchema.safeParse({ ...ok, newPassword: "corta", confirm: "corta" }).success).toBe(false);
    const same = passwordChangeSchema.safeParse({ ...ok, newPassword: "Vecchia-123", confirm: "Vecchia-123" });
    expect(same.error?.issues[0]?.message).toBe("La nuova password deve essere diversa da quella attuale");
    expect(passwordChangeSchema.safeParse({ ...ok, currentPassword: "" }).success).toBe(false);
  });
});

describe("own profile", () => {
  it("updateOwnName trims and saves the signed-in user's name", async () => {
    const { db, auth, opId, signIn } = await setup();
    const { updateOwnName } = await import("@/server/users");
    expect(await updateOwnName(auth.api, await signIn("op@x.it"), "  Ope   Ratore ")).toBe("Ope Ratore");
    expect(listTeam(db).find((u) => u.id === opId)?.name).toBe("Ope Ratore");
    await expect(updateOwnName(auth.api, await signIn("op@x.it"), "x")).rejects.toThrow("Il nome è troppo corto");
  });

  it("changeOwnPassword checks the current password and can close the other sessions", async () => {
    const { auth, opId, signIn, sessionsOf } = await setup();
    const { changeOwnPassword, WRONG_PASSWORD } = await import("@/server/users");
    const other = await signIn("op@x.it");
    const mine = await signIn("op@x.it");
    expect(sessionsOf(opId)).toBe(2);
    await expect(
      changeOwnPassword(auth.api, mine, { currentPassword: "sbagliata", newPassword: "Nuova-12345", confirm: "Nuova-12345", revokeOtherSessions: true }),
    ).rejects.toThrow(WRONG_PASSWORD);
    await changeOwnPassword(auth.api, mine, { currentPassword: PW, newPassword: "Nuova-12345", confirm: "Nuova-12345", revokeOtherSessions: true });
    expect(sessionsOf(opId)).toBe(1); // a fresh session for this device only
    await expect(auth.api.getSession({ headers: other })).resolves.toBeNull();
    await expect(signIn("op@x.it", "Nuova-12345")).resolves.toBeInstanceOf(Headers);
  });
});

describe("users: concurrent admin changes", () => {
  /** Admin API that writes straight to the DB after a delay, like a slow Better Auth round trip. */
  function slowApi(db: ReturnType<typeof createTestDb>): AdminApi {
    const later = () => new Promise((r) => setTimeout(r, 30));
    return {
      createUser: async () => ({ id: "unused" }),
      setRole: async ({ userId, role }) => {
        await later();
        db.update(user).set({ role }).where(eq(user.id, userId)).run();
      },
      banUser: async ({ userId }) => {
        await later();
        db.update(user).set({ banned: true }).where(eq(user.id, userId)).run();
      },
      unbanUser: async ({ userId }) => {
        await later();
        db.update(user).set({ banned: false }).where(eq(user.id, userId)).run();
      },
      setUserPassword: async () => {
        await later();
      },
      revokeUserSessions: async () => undefined,
    };
  }

  it("two admins demoting each other at once leave exactly one admin", async () => {
    const { db, adminId, opId } = await setup();
    db.update(user).set({ role: "admin" }).where(eq(user.id, opId)).run(); // two admins
    const api = slowApi(db);
    const results = await Promise.allSettled([
      changeRole(db, api, adminId, { userId: opId, role: "user" }),
      changeRole(db, api, opId, { userId: adminId, role: "user" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason.message).toBe(LAST_ADMIN);
    expect(db.select().from(user).where(eq(user.role, "admin")).all()).toHaveLength(1);
  });

  it("a demotion racing a deactivation keeps one active admin, and the queue survives errors", async () => {
    const { db, adminId, opId } = await setup();
    db.update(user).set({ role: "admin" }).where(eq(user.id, opId)).run();
    const api = slowApi(db);
    const results = await Promise.allSettled([
      setUserActive(db, api, adminId, { userId: opId, active: false }),
      changeRole(db, api, opId, { userId: adminId, role: "user" }),
    ]);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    const activeAdmins = listTeam(db).filter((u) => u.role === "admin" && u.active);
    expect(activeAdmins).toHaveLength(1);
    // the next queued change still runs after a rejection
    await expect(setUserActive(db, api, activeAdmins[0].id, { userId: opId, active: true })).resolves.toMatchObject({
      active: true,
    });
  });
});
