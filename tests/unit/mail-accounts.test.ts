import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { mailAccount, mailFolder, setting, user } from "@/db/schema";
import { decryptSecret } from "@/domain/crypto";
import { DEFAULT_SETTINGS } from "@/domain/defaults";
import type { AccountCreateInput } from "@/domain/mail/validation";
import {
  accessibleAccountIds,
  assertAccountAccess,
  canManageMail,
  mailNotifyUserIds,
  type MailUser,
} from "@/server/mail/access";
import {
  createAccount,
  deleteAccount,
  getAccount,
  getAccountAccess,
  getAccountCredentials,
  listAccounts,
  reorderAccounts,
  setAccountAccess,
  updateAccount,
} from "@/server/mail/accounts";
import { publishMailEvent, subscribeMailEvents, type MailEvent } from "@/server/mail/events";
import { getSettings, updateSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";

const secretsKey = Buffer.alloc(32, 3).toString("base64");
const opts = { secretsKey };
const admin: MailUser = { id: "admin", role: "admin" };
const operator: MailUser = { id: "op", role: "user" };

function db0(): Db {
  const db = createTestDb();
  for (const [id, role] of [["admin", "admin"], ["admin2", "admin"], ["op", "user"], ["op2", "user"]] as const) {
    db.insert(user).values({ id, name: id, email: `${id}@example.com`, role }).run();
  }
  return db;
}

const input = (extra: Partial<AccountCreateInput> = {}): AccountCreateInput => ({
  name: "Amministrazione",
  email: "Admin@Example.com",
  color: "mare",
  imapHost: "imap.example.com",
  imapPort: 993,
  imapSecurity: "tls",
  smtpHost: "smtp.example.com",
  smtpPort: 587,
  smtpSecurity: "starttls",
  username: "admin@example.com",
  password: "pa ss-segreta",
  ...extra,
});

describe("mailboxes", () => {
  it("stores the password encrypted, bound to the mailbox", () => {
    const db = db0();
    const created = createAccount(db, admin, input(), opts);
    expect(created).toMatchObject({ email: "admin@example.com", monogram: "Am", syncDays: 60, autoDraft: "importanti", draftModel: null });
    const row = db.select().from(mailAccount).get()!;
    expect(row.passwordEnc).not.toContain("segreta");
    expect(getAccountCredentials(db, created.id, opts)).toMatchObject({ password: "pa ss-segreta", smtpSecurity: "starttls" });
    expect(() => decryptSecret(row.passwordEnc, secretsKey, "mail_account:altra")).toThrow();
    // the same ciphertext copied to another mailbox does not decrypt
    const other = createAccount(db, admin, input({ email: "x@example.com" }), opts);
    db.update(mailAccount).set({ passwordEnc: row.passwordEnc }).where(eq(mailAccount.id, other.id)).run();
    expect(() => getAccountCredentials(db, other.id, opts)).toThrow("Password della casella illeggibile");
  });

  it("never returns the password or the lease", () => {
    const db = db0();
    const created = createAccount(db, admin, input(), opts);
    for (const shape of [created, listAccounts(db, admin)[0], getAccount(db, admin, created.id)]) {
      expect(Object.keys(shape)).not.toContain("passwordEnc");
      expect(Object.keys(shape)).not.toContain("syncLeaseOwner");
      expect(JSON.stringify(shape)).not.toContain("segreta");
    }
  });

  it("an operator sees only the mailboxes assigned to them", () => {
    const db = db0();
    const a = createAccount(db, admin, input(), opts);
    const b = createAccount(db, admin, input({ email: "b@example.com", name: "Supporto" }), opts);
    expect(listAccounts(db, operator)).toEqual([]);
    expect(() => assertAccountAccess(db, operator, a.id)).toThrow("Casella non trovata");
    expect(() => getAccount(db, operator, a.id)).toThrow("Casella non trovata");
    expect(() => assertAccountAccess(db, operator, "non-esiste")).toThrow("Casella non trovata");
    expect(() => assertAccountAccess(db, admin, "non-esiste")).toThrow("Casella non trovata");

    setAccountAccess(db, admin, b.id, ["op"]);
    expect(accessibleAccountIds(db, operator)).toEqual([b.id]);
    expect(listAccounts(db, operator).map((x) => x.name)).toEqual(["Supporto"]);
    expect(accessibleAccountIds(db, admin)).toEqual([a.id, b.id]);
    expect(canManageMail(admin)).toBe(true);
    expect(canManageMail(operator)).toBe(false);
  });

  it("only administrators manage mailboxes", () => {
    const db = db0();
    const a = createAccount(db, admin, input(), opts);
    setAccountAccess(db, admin, a.id, ["op"]);
    for (const attempt of [
      () => createAccount(db, operator, input({ email: "z@example.com" }), opts),
      () => updateAccount(db, operator, a.id, { name: "x" }, opts),
      () => deleteAccount(db, operator, a.id),
      () => setAccountAccess(db, operator, a.id, []),
      () => getAccountAccess(db, operator, a.id),
      () => reorderAccounts(db, operator, [a.id]),
    ]) {
      expect(attempt).toThrow("riservata agli amministratori");
    }
  });

  it("validates with Italian messages and refuses a duplicate address", () => {
    const db = db0();
    createAccount(db, admin, input(), opts);
    expect(() => createAccount(db, admin, input(), opts)).toThrow("Esiste già una casella");
    for (const [bad, message] of [
      [{ imapHost: "https://imap.example.com" }, "Server non valido"],
      [{ imapHost: "imap.example.com:993" }, "Server non valido"],
      [{ smtpPort: 70000 }, "La porta va da 1 a 65535"],
      [{ syncDays: 3 }, "Almeno 7 giorni"],
      [{ monogram: "abc" }, "uno o due caratteri"],
      [{ draftModel: "gemini" }, "Modello non valido"],
      [{ password: "" }, "Inserisci la password"],
    ] as const) {
      expect(() => createAccount(db, admin, input({ email: "n@example.com", ...bad }), opts), message).toThrow(message);
    }
  });

  it("updates only what is given; an empty password keeps the stored one", () => {
    const db = db0();
    const a = createAccount(db, admin, input({ purpose: "Fatture", draftModel: "vendor/model" }), opts);
    db.update(mailAccount).set({ syncState: { status: "errore", error: "Password rifiutata dal server", failures: 3 } }).run();

    const renamed = updateAccount(db, admin, a.id, { name: "Contabilità", password: "" }, opts);
    expect(renamed).toMatchObject({ name: "Contabilità", purpose: "Fatture", draftModel: "vendor/model", syncDays: 60 });
    expect(renamed.syncState.status).toBe("errore");
    expect(getAccountCredentials(db, a.id, opts).password).toBe("pa ss-segreta");

    const changed = updateAccount(db, admin, a.id, { password: "nuova", draftModel: "" }, opts);
    expect(changed.draftModel).toBeNull();
    expect(changed.syncState).toEqual({ status: "mai" });
    expect(getAccountCredentials(db, a.id, opts).password).toBe("nuova");
  });

  it("a new server needs the password again: the saved one is not sent to another host", () => {
    const db = db0();
    const a = createAccount(db, admin, input(), opts);
    for (const patch of [{ imapHost: "imap.altro.example" }, { smtpHost: "smtp.altro.example", password: "" }]) {
      expect(() => updateAccount(db, admin, a.id, patch, opts)).toThrow("inserisci di nuovo la password");
    }
    expect(updateAccount(db, admin, a.id, { imapHost: "imap.altro.example", password: "nuova" }, opts).imapHost).toBe("imap.altro.example");
  });

  it("access: keeps the notification choice, refuses unknown users, notifies the right people", () => {
    const db = db0();
    const a = createAccount(db, admin, input(), opts);
    setAccountAccess(db, admin, a.id, ["op", "op2"], { op2: false });
    setAccountAccess(db, admin, a.id, ["op", "op2"]);
    expect(getAccountAccess(db, admin, a.id).sort((x, y) => x.userId.localeCompare(y.userId))).toEqual([
      { userId: "op", notify: true },
      { userId: "op2", notify: false },
    ]);
    expect(() => setAccountAccess(db, admin, a.id, ["nessuno"])).toThrow("Uno degli utenti non esiste");
    expect(mailNotifyUserIds(db, a.id).sort()).toEqual(["admin", "admin2", "op"]);
    setAccountAccess(db, admin, a.id, ["op", "admin2"], { admin2: false });
    expect(mailNotifyUserIds(db, a.id).sort()).toEqual(["admin", "op"]);
    db.update(user).set({ banned: true }).where(eq(user.id, "op")).run();
    expect(mailNotifyUserIds(db, a.id)).toEqual(["admin"]);
  });

  it("reorders and deletes", () => {
    const db = db0();
    const a = createAccount(db, admin, input(), opts);
    const b = createAccount(db, admin, input({ email: "b@example.com" }), opts);
    reorderAccounts(db, admin, [b.id, a.id]);
    expect(listAccounts(db, admin).map((x) => x.id)).toEqual([b.id, a.id]);
    expect(() => reorderAccounts(db, admin, [a.id])).toThrow("ricarica la pagina");
    db.insert(mailFolder).values({ id: "f", accountId: a.id, path: "INBOX", name: "Arrivo" }).run();
    deleteAccount(db, admin, a.id);
    expect(db.select().from(mailFolder).all()).toEqual([]);
    expect(() => deleteAccount(db, admin, a.id)).toThrow("Casella non trovata");
  });
});

describe("mail events", () => {
  it("delivers to every subscriber until it unsubscribes, whatever the others do", () => {
    const seen: MailEvent[] = [];
    const quiet = console.error;
    console.error = () => {};
    const offBroken = subscribeMailEvents(() => {
      throw new Error("boom");
    });
    const off = subscribeMailEvents((e) => seen.push(e));
    publishMailEvent({ type: "message:new", accountId: "a1", ids: ["m1"] });
    off();
    publishMailEvent({ type: "account:sync", accountId: "a1" });
    offBroken();
    console.error = quiet;
    expect(seen).toEqual([{ type: "message:new", accountId: "a1", ids: ["m1"] }]);
  });
});

describe("ai and mail settings", () => {
  it("a stored settings JSON without the new blocks still gets the defaults", () => {
    const db = createTestDb();
    db.insert(setting).values({ key: "staleDays", value: 12 }).run();
    const s = getSettings(db);
    expect(s.ai).toEqual(DEFAULT_SETTINGS.ai);
    expect(s.mail).toEqual(DEFAULT_SETTINGS.mail);
    expect(s.ai.baseInstructions.split("\n").length).toBeGreaterThanOrEqual(12);
  });

  it("patches one field at a time and validates", () => {
    const db = createTestDb();
    updateSettings(db, { ai: { monthlyBudgetUsd: 12.5 }, mail: { presetHost: "mail.example.com" } });
    updateSettings(db, { mail: { undoSeconds: 0 } });
    const s = getSettings(db);
    expect(s.ai).toEqual({ ...DEFAULT_SETTINGS.ai, monthlyBudgetUsd: 12.5 });
    expect(s.mail).toEqual({ ...DEFAULT_SETTINGS.mail, presetHost: "mail.example.com", undoSeconds: 0 });
    for (const patch of [
      { mail: { undoSeconds: 31 } },
      { mail: { presetHost: "https://mail.example.com" } },
      { ai: { defaultDraftModel: "gemini" } },
      { ai: { monthlyBudgetUsd: -1 } },
      { ai: { baseInstructions: "  " } },
    ]) {
      expect(() => updateSettings(db, patch), JSON.stringify(patch)).toThrow();
    }
  });
});
