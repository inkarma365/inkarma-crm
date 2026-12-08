import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { account, apiAction, apiKey, customer, session, user } from "@/db/schema";
import { DEFAULT_SETTINGS } from "@/domain/defaults";
import { createAuth } from "@/lib/auth-core";
import { getActiveUserIds } from "@/server/active-users";
import { UserError } from "@/server/errors";
import { listUsers } from "@/server/job-list";
import { assertPerson } from "@/server/mail/drafts";
import { notify } from "@/server/notify";
import {
  createServiceAccount,
  listServiceAccounts,
  renameServiceAccount,
  setServiceAccountActive,
} from "@/server/api/service-accounts";
import { getSettings, updateSettings } from "@/server/settings";
import { type AdminApi, listTeam, resetUserPassword, setUserActive } from "@/server/users";
import { createTestDb } from "../helpers/db";

vi.setConfig({ testTimeout: 30_000 });

const PW = "Password-123";
const now = new Date("2026-12-08T10:00:00Z");

function seedUser(db: ReturnType<typeof createTestDb>, id: string, role: "admin" | "user" = "user") {
  db.insert(user)
    .values({ id, name: id, email: `${id}@x.it`, role, createdAt: now, updatedAt: now })
    .run();
}

function seedAdmin(db: ReturnType<typeof createTestDb>) {
  seedUser(db, "admin1", "admin");
  return "admin1";
}

describe("service accounts: login block", () => {
  it("never creates a session for a service account, even one with a password", async () => {
    const db = createTestDb();
    const auth = createAuth(db);
    const mk = async (email: string) =>
      (await auth.api.createUser({ body: { email, name: email, password: PW, role: "user" } })).user.id;
    const humanId = await mk("human@x.it");
    const botId = await mk("bot@x.it");
    db.update(user).set({ isService: true }).where(eq(user.id, botId)).run();

    await expect(auth.api.signInEmail({ body: { email: "bot@x.it", password: PW } })).rejects.toThrow();
    expect(db.select().from(session).where(eq(session.userId, botId)).all()).toHaveLength(0);

    const ok = await auth.api.signInEmail({ body: { email: "human@x.it", password: PW } });
    expect(ok.user.id).toBe(humanId);
    expect(db.select().from(session).where(eq(session.userId, humanId)).all()).toHaveLength(1);
  });
});

describe("assertPerson", () => {
  it("rejects a service account and still accepts a person", () => {
    const db = createTestDb();
    seedUser(db, "p1");
    seedUser(db, "bot");
    db.update(user).set({ isService: true }).where(eq(user.id, "bot")).run();
    expect(() => assertPerson(db, { id: "p1", role: "user" })).not.toThrow();
    expect(() => assertPerson(db, { id: "bot", role: "user" })).toThrow(UserError);
  });
});

describe("service accounts service", () => {
  it("creates an account with a synthetic email, role user and no credentials", () => {
    const db = createTestDb();
    const admin = seedAdmin(db);
    const sa = createServiceAccount(db, { name: "Agente Posta" }, admin);
    expect(sa.name).toBe("Agente Posta");
    expect(sa.email).toMatch(/^agente-agente-posta-[a-z0-9]{4}@service\.invalid$/);
    expect(sa.active).toBe(true);
    const row = db.select().from(user).where(eq(user.id, sa.id)).get()!;
    expect(row.isService).toBe(true);
    expect(row.role).toBe("user");
    expect(db.select().from(account).where(eq(account.userId, sa.id)).all()).toHaveLength(0);
    expect(createServiceAccount(db, { name: "Agente Posta" }, admin).email).not.toBe(sa.email);
  });

  it("only an admin creates one; the name is validated", () => {
    const db = createTestDb();
    seedAdmin(db);
    seedUser(db, "op");
    expect(() => createServiceAccount(db, { name: "x" }, "op")).toThrow(UserError);
    expect(() => createServiceAccount(db, { name: "x" }, "ghost")).toThrow(UserError);
    expect(() => createServiceAccount(db, { name: "   " }, "admin1")).toThrow();
  });

  it("renames only service accounts", () => {
    const db = createTestDb();
    const admin = seedAdmin(db);
    const sa = createServiceAccount(db, { name: "Vecchio" }, admin);
    expect(renameServiceAccount(db, sa.id, { name: "Nuovo" }).name).toBe("Nuovo");
    expect(() => renameServiceAccount(db, admin, { name: "Hack" })).toThrow(UserError);
  });

  it("deactivation bans the account and cancels its pending approvals, reactivation unbans", () => {
    const db = createTestDb();
    const admin = seedAdmin(db);
    const sa = createServiceAccount(db, { name: "Bot" }, admin);
    const other = createServiceAccount(db, { name: "Altro" }, admin);
    db.insert(apiKey).values({
      id: "k1", name: "k", keyId: "abcdefghijkl", secretHash: "h", userId: sa.id, scopes: [], quotas: {
        approvals: 30, drafts: 100, ai_tokens: 200000, upload_bytes: 1, download_bytes: 1, costly: 100,
      }, createdById: admin, createdAt: now, expiresAt: now,
    }).run();
    const act = (id: string, userId: string, status: "pending" | "done") =>
      db.insert(apiAction).values({
        id, apiKeyId: "k1", userId, kind: "quote.send", status, targetType: "job", targetId: "j", payload: {}, recipients: [], createdAt: now,
      }).run();
    act("a1", sa.id, "pending");
    act("a2", sa.id, "done");
    act("a3", other.id, "pending");

    expect(setServiceAccountActive(db, sa.id, false, now).active).toBe(false);
    const status = (id: string) => db.select().from(apiAction).where(eq(apiAction.id, id)).get()!.status;
    expect(status("a1")).toBe("cancelled");
    expect(status("a2")).toBe("done");
    expect(status("a3")).toBe("pending");
    expect(db.select().from(user).where(eq(user.id, sa.id)).get()!.banned).toBe(true);

    expect(setServiceAccountActive(db, sa.id, true, now).active).toBe(true);
    expect(() => setServiceAccountActive(db, admin, false, now)).toThrow(UserError);
  });

  it("lists service accounts only, by name", () => {
    const db = createTestDb();
    const admin = seedAdmin(db);
    createServiceAccount(db, { name: "Zeta" }, admin);
    createServiceAccount(db, { name: "Alfa" }, admin);
    expect(listServiceAccounts(db).map((s) => s.name)).toEqual(["Alfa", "Zeta"]);
  });
});

describe("service accounts are excluded from people lists and flows", () => {
  function setup() {
    const db = createTestDb();
    const admin = seedAdmin(db);
    seedUser(db, "op");
    const sa = createServiceAccount(db, { name: "Bot" }, admin);
    return { db, admin, sa };
  }

  it("assignable users, filters and team list", () => {
    const { db, sa } = setup();
    expect(getActiveUserIds(db)).not.toContain(sa.id);
    expect(getActiveUserIds(db)).toContain("op");
    expect(listUsers(db).map((u) => u.id)).not.toContain(sa.id);
    expect(listTeam(db).map((u) => u.id)).not.toContain(sa.id);
  });

  it("no password reset or deactivation from the team page", async () => {
    const { db, sa } = setup();
    const api = {
      setUserPassword: vi.fn(), revokeUserSessions: vi.fn(), banUser: vi.fn(), unbanUser: vi.fn(), setRole: vi.fn(), createUser: vi.fn(),
    } satisfies AdminApi;
    await expect(resetUserPassword(db, api, { userId: sa.id, password: "Password-12345" })).rejects.toThrow(UserError);
    await expect(setUserActive(db, api, "admin1", { userId: sa.id, active: false })).rejects.toThrow(UserError);
    expect(api.setUserPassword).not.toHaveBeenCalled();
    expect(api.banUser).not.toHaveBeenCalled();
  });

  it("team notifications skip them (push and email)", async () => {
    const { db, sa } = setup();
    const send = vi.fn(async () => undefined);
    const sendPush = vi.fn(async () => "sent" as const);
    const deps = { baseUrl: "https://crm.test", mailer: { send }, sendPush } as never;
    await notify(db, { userIds: [sa.id], title: "t", body: "b", url: "/" }, deps);
    expect(send).not.toHaveBeenCalled();
    // control: the same call for a person does send the email
    await notify(db, { userIds: ["op"], title: "t", body: "b", url: "/" }, deps);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("api settings and customer marker", () => {
  it("api.enabled is off by default and can be switched on", () => {
    const db = createTestDb();
    expect(DEFAULT_SETTINGS.api).toEqual({ enabled: false });
    expect(getSettings(db).api.enabled).toBe(false);
    expect(updateSettings(db, { api: { enabled: true } }).api.enabled).toBe(true);
    expect(() => updateSettings(db, { api: { enabled: "yes" } as never })).toThrow();
  });

  it("customer.contactChangedByServiceAt is nullable and stores a timestamp", () => {
    const db = createTestDb();
    db.insert(customer).values({ id: "c1", kind: "privato", name: "Mario", createdAt: now }).run();
    expect(db.select().from(customer).get()!.contactChangedByServiceAt).toBeNull();
    db.update(customer).set({ contactChangedByServiceAt: now }).run();
    expect(db.select().from(customer).get()!.contactChangedByServiceAt).toEqual(now);
  });
});
