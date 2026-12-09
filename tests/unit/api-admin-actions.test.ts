import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { apiAudit, mailAccount, user } from "@/db/schema";
import { auditCsv, csvCell, listApiKeys, presetLabel, queryAudit, serviceMailAccess, setServiceMailAccess } from "@/server/api/admin";
import { createApiKey } from "@/server/api/keys";
import { PRESETS } from "@/server/api/scopes";
import { createServiceAccount } from "@/server/api/service-accounts";
import type { NotifyPayload } from "@/server/deps";
import { getAccountAccess, setAccountAccess } from "@/server/mail/accounts";
import { getSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";

const state = vi.hoisted(() => ({
  db: null as unknown,
  admin: true,
  session: null as null | { createdAt: Date; impersonatedBy?: string | null },
  notify: vi.fn<(p: unknown) => Promise<void>>(async () => {}),
}));
vi.mock("@/db/client", async (original) => ({ ...(await original<typeof import("@/db/client")>()), getDb: () => state.db as Db }));
vi.mock("@/lib/session", () => ({
  requireAdmin: async () => {
    if (!state.admin) throw new Error("FORBIDDEN");
    return { id: "admin1", name: "Admin", email: "a@x.it", role: "admin" };
  },
}));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => (state.session ? { session: state.session } : null) } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/deps", () => ({ getDeps: () => ({ notify: state.notify }) }));

import {
  createKeyAction,
  createServiceAccountAction,
  revokeKeyAction,
  setApiEnabledAction,
  setServiceAccountActiveAction,
  setServiceMailAccessAction,
  updateKeyAction,
} from "@/app/(app)/impostazioni/api/actions";
import { sessionWriteProblem } from "@/lib/recent-session";

let db: Db;
/** Italian title of every notification sent: admin notices are built per recipient language. */
const titles = () => state.notify.mock.calls.map(([p]) => (p as NotifyPayload).text!("it").title);
const fresh = () => ({ createdAt: new Date(Date.now() - 60_000) });

beforeEach(() => {
  db = createTestDb();
  const now = new Date();
  db.insert(user).values({ id: "admin1", name: "Admin", email: "a@x.it", role: "admin", createdAt: now, updatedAt: now }).run();
  db.insert(user).values({ id: "admin2", name: "Admin 2", email: "b@x.it", role: "admin", createdAt: now, updatedAt: now }).run();
  state.db = db;
  state.admin = true;
  state.session = fresh();
  state.notify.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const newKey = (userId: string, over: Record<string, unknown> = {}) => ({ name: "Agente", userId, scopes: ["customers:read", "jobs:read"], ...over });

function addMailbox(id: string) {
  db.insert(mailAccount)
    .values({
      id,
      name: id,
      email: `${id}@x.it`,
      color: "indaco",
      monogram: "I",
      imapHost: "h",
      imapPort: 993,
      imapSecurity: "tls",
      smtpHost: "h",
      smtpPort: 465,
      smtpSecurity: "tls",
      username: "u",
      passwordEnc: "x",
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
}

describe("sessionWriteProblem", () => {
  const now = new Date("2026-12-08T10:00:00Z");
  it("accepts a session younger than 15 minutes", () => {
    expect(sessionWriteProblem({ createdAt: new Date(now.getTime() - 14 * 60_000) }, now)).toBeNull();
  });
  it("refuses 15 minutes exactly, older, missing or malformed", () => {
    expect(sessionWriteProblem({ createdAt: new Date(now.getTime() - 15 * 60_000) }, now)).toMatch(/accedi di nuovo/);
    expect(sessionWriteProblem({ createdAt: new Date("2026-01-01") }, now)).toMatch(/accedi di nuovo/);
    expect(sessionWriteProblem(null, now)).toMatch(/accedi di nuovo/);
    expect(sessionWriteProblem({ createdAt: "boh" }, now)).toMatch(/accedi di nuovo/);
  });
  it("refuses an impersonated session even when it is new", () => {
    expect(sessionWriteProblem({ createdAt: now, impersonatedBy: "admin9" }, now)).toMatch(/impersonificazione/);
  });
});

describe("admin actions", () => {
  it("require an admin: a non-admin never reaches the database", async () => {
    state.admin = false;
    await expect(createServiceAccountAction({ name: "X" })).rejects.toThrow("FORBIDDEN");
    await expect(setApiEnabledAction(true)).rejects.toThrow("FORBIDDEN");
    expect(db.select().from(user).where(eq(user.isService, true)).all()).toHaveLength(0);
    expect(getSettings(db).api.enabled).toBe(false);
  });

  it("refuse an old session with the Italian message and change nothing", async () => {
    state.session = { createdAt: new Date(Date.now() - 16 * 60_000) };
    const r = await createServiceAccountAction({ name: "Agente" });
    expect(r).toEqual({ ok: false, error: expect.stringContaining("accedi di nuovo") });
    expect(db.select().from(user).where(eq(user.isService, true)).all()).toHaveLength(0);
    expect((await setApiEnabledAction(true)).ok).toBe(false);
    expect(getSettings(db).api.enabled).toBe(false);
  });

  it("refuse an impersonated session", async () => {
    state.session = { createdAt: new Date(), impersonatedBy: "admin2" };
    const acct = createServiceAccount(db, { name: "Agente" }, "admin1");
    const r = await createKeyAction(newKey(acct.id));
    expect(r).toEqual({ ok: false, error: expect.stringContaining("impersonificazione") });
    expect(listApiKeys(db, new Date())).toHaveLength(0);
    expect(await revokeKeyAction("qualsiasi")).toMatchObject({ ok: false });
    expect(state.notify).not.toHaveBeenCalled();
  });

  it("refuse without any session", async () => {
    state.session = null;
    expect((await createServiceAccountAction({ name: "A" })).ok).toBe(false);
  });

  it("create account and key (plaintext once), notify every admin; revoke notifies too", async () => {
    const a = await createServiceAccountAction({ name: "Agente CRM" });
    if (!a.ok) throw new Error(a.error);
    const k = await createKeyAction(newKey(a.id));
    if (!k.ok) throw new Error(k.error);
    expect(k.plaintext).toMatch(/^inkcrm_[a-z2-7]{12}_/);
    expect(state.notify).toHaveBeenCalledTimes(1);
    expect(state.notify).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: "/impostazioni/api", userIds: expect.arrayContaining(["admin1", "admin2"]) }),
    );
    expect(titles().at(-1)).toBe("Nuova chiave API");
    const row = listApiKeys(db, new Date())[0];
    expect(row).toMatchObject({ keyId: k.keyId, accountName: "Agente CRM", createdByName: "Admin", status: "active" });
    expect(JSON.stringify(row)).not.toContain("secretHash");
    expect((await revokeKeyAction(row.id)).ok).toBe(true);
    expect(titles().at(-1)).toBe("Chiave API revocata");
    expect(listApiKeys(db, new Date())[0].status).toBe("revoked");
  });

  it("notify admins when scopes shrink, not when only the name changes, and refuse widening", async () => {
    const acct = createServiceAccount(db, { name: "Agente" }, "admin1");
    const k = await createKeyAction(newKey(acct.id));
    if (!k.ok) throw new Error(k.error);
    state.notify.mockClear();
    const id = listApiKeys(db, new Date())[0].id;
    expect((await updateKeyAction(id, { name: "Nuovo nome" })).ok).toBe(true);
    expect(state.notify).not.toHaveBeenCalled();
    expect((await updateKeyAction(id, { scopes: ["customers:read"] })).ok).toBe(true);
    expect(titles()).toContain("Scope di una chiave API ridotti");
    expect(await updateKeyAction(id, { scopes: ["customers:read", "tasks:read"] })).toMatchObject({
      ok: false,
      error: expect.stringContaining("solo ridurre"),
    });
  });

  it("report the separation rule as a message", async () => {
    const acct = createServiceAccount(db, { name: "Agente" }, "admin1");
    const r = await createKeyAction(newKey(acct.id, { scopes: ["mail:read", "jobs:notify"] }));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("prompt injection") });
    expect((await createKeyAction(newKey(acct.id, { scopes: ["mail:read", "jobs:notify"], confirmSeparation: true }))).ok).toBe(true);
  });

  it("switch the kill switch and deactivate an account", async () => {
    expect((await setApiEnabledAction(true)).ok).toBe(true);
    expect(getSettings(db).api.enabled).toBe(true);
    const acct = createServiceAccount(db, { name: "Agente" }, "admin1");
    expect((await setServiceAccountActiveAction(acct.id, false)).ok).toBe(true);
    expect(db.select({ b: user.banned }).from(user).where(eq(user.id, acct.id)).get()?.b).toBe(true);
  });

  it("grant and remove a mailbox through the existing ACL, keeping the other rows", async () => {
    addMailbox("m1");
    addMailbox("m2");
    const acct = createServiceAccount(db, { name: "Agente" }, "admin1");
    const admin = { id: "admin1", role: "admin" as const };
    setAccountAccess(db, admin, "m1", ["admin2"], { admin2: false });
    expect((await setServiceMailAccessAction(acct.id, "m1", true)).ok).toBe(true);
    expect(getAccountAccess(db, admin, "m1")).toHaveLength(2);
    expect(getAccountAccess(db, admin, "m1")).toEqual(expect.arrayContaining([
      { userId: "admin2", notify: false },
      { userId: acct.id, notify: false },
    ]));
    expect(serviceMailAccess(db).get(acct.id)).toEqual(["m1"]);
    expect((await setServiceMailAccessAction(acct.id, "m1", false)).ok).toBe(true);
    expect(getAccountAccess(db, admin, "m1")).toEqual([{ userId: "admin2", notify: false }]);
    expect(serviceMailAccess(db).size).toBe(0);
  });

  it("refuse mailbox access for a person (not a service account)", () => {
    addMailbox("m1");
    expect(() => setServiceMailAccess(db, { id: "admin1", role: "admin" }, "admin2", "m1", true)).toThrow("Account di servizio non trovato");
  });
});

describe("audit query and CSV", () => {
  it("neutralizes formulas and quotes", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("+39 333")).toBe("'+39 333");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell("@sum")).toBe("'@sum");
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(200)).toBe("200");
  });

  it("filters by key, status, operation and day; the CSV neutralizes the cells", () => {
    const acct = createServiceAccount(db, { name: "Agente" }, "admin1");
    const a = createApiKey(db, newKey(acct.id), "admin1").key;
    const b = createApiKey(db, newKey(acct.id, { name: "Altra" }), "admin1").key;
    const at = new Date("2026-12-05T10:00:00Z");
    const row = (apiKeyId: string, status: number, operationId: string, over: object = {}) => ({
      id: crypto.randomUUID(),
      apiKeyId,
      userId: acct.id,
      requestId: "r",
      method: "GET",
      operationId,
      status,
      durationMs: 3,
      at,
      ...over,
    });
    db.insert(apiAudit)
      .values([
        row(a.id, 200, "customers.get"),
        row(a.id, 403, "jobs.list"),
        row(b.id, 429, "customers.list", { at: new Date("2026-12-06T10:00:00Z") }),
        row(b.id, 200, "=cmd|' /C calc'!A0", { userAgent: "@evil" }),
      ])
      .run();
    const q = (f: object) => queryAudit(db, f, { limit: 50 }).map((r) => r.status).sort();
    expect(q({})).toHaveLength(4);
    expect(q({ keyId: a.id })).toEqual([200, 403]);
    expect(q({ status: "ok" })).toEqual([200, 200]);
    expect(q({ status: "403" })).toEqual([403]);
    expect(q({ operation: "customers." })).toEqual([200, 429]);
    expect(q({ from: "2026-12-06" })).toEqual([429]);
    expect(q({ to: "2026-12-05" })).toEqual([200, 200, 403]);
    expect(q({ operation: "100%" })).toEqual([]);
    const csv = auditCsv(db, { keyId: b.id });
    expect(csv).toContain("'=cmd|");
    expect(csv).toContain("'@evil");
    expect(csv.split("\r\n")).toHaveLength(4);
  });

  it("recognizes presets", () => {
    expect(presetLabel(PRESETS.readOnly.scopes)).toBe("Sola lettura");
    expect(presetLabel([...PRESETS.operational.scopes])).toBe("Operativo");
    expect(presetLabel(["jobs:read"])).toBe("Personalizzato");
  });
});
