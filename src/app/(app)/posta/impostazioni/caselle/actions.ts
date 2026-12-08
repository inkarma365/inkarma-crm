"use server";

import { getLocale, getT } from "@/i18n/server";
import accounts from "@/i18n/messages/mailset-accounts";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { ActionState } from "@/components/mail/settings/logic";
import { accessAfterNotify, accessAfterOperators } from "@/components/mail/settings/logic";
import { getDb, type Db } from "@/db/client";
import { mailDraft, mailFolder } from "@/db/schema";
import type { SkillMode } from "@/domain/mail/types";
import { accountUpdateSchema, type AccountCreateInput, type AccountUpdateInput } from "@/domain/mail/validation";
import { mailSettingsSchema } from "@/domain/settings-validation";
import { requireAdmin } from "@/lib/session";
import { z } from "@/lib/zod-it";
import { setAccountKbDocs } from "@/server/ai/kb";
import { assertModelAvailable } from "@/server/ai/models";
import { setAccountSkills } from "@/server/ai/skills";
import { userError, userMessage } from "@/server/errors";
import {
  createAccount,
  deleteAccount,
  getAccount,
  getAccountAccess,
  reorderAccounts,
  setAccountAccess,
  updateAccount,
} from "@/server/mail/accounts";
import type { MailUser } from "@/server/mail/access";
import { deleteDraftUploads } from "@/server/mail/send/files";
import { syncAccount } from "@/server/mail/sync";
import { getSettings, updateSettings } from "@/server/settings";
import { listTeam } from "@/server/users";
import { testAccountConnection, type ConnectionInput, type ConnectionTest } from "./test-connection";

const ids = z.array(z.string().min(1).max(64)).max(500);
const id = z.string().min(1).max(64);

function refresh() {
  revalidatePath("/posta", "layout");
}

async function attempt<T extends object = object>(context: string, fn: (admin: MailUser, db: Db) => T | Promise<T>): Promise<ActionState<T>> {
  const admin = await requireAdmin();
  try {
    const data = await fn(admin, getDb());
    refresh();
    return { ok: true, ...data };
  } catch (e) {
    return { ok: false, error: userMessage(e, context, await getLocale()) };
  }
}

const adminIdsOf = (db: Db) => listTeam(db).filter((u) => u.role === "admin").map((u) => u.id);

const writeAccess = (db: Db, admin: MailUser, accountId: string, rows: { userId: string; notify: boolean }[]) =>
  setAccountAccess(
    db,
    admin,
    accountId,
    rows.map((r) => r.userId),
    Object.fromEntries(rows.map((r) => [r.userId, r.notify])),
  );

/** The first synchronization starts at once, after the answer (unless `MAIL_SYNC=off`). */
function syncLater(accountId: string) {
  if (process.env.MAIL_SYNC === "off") return;
  after(async () => {
    await syncAccount(getDb(), accountId);
  });
}

const testing = new Set<string>();

export async function testConnectionAction(input: ConnectionInput): Promise<ActionState<{ test: ConnectionTest }>> {
  const admin = await requireAdmin();
  // repeated failed logins get an address banned by the mail server
  if (testing.has(admin.id)) return { ok: false, error: (await getT(accounts))("test.busy") };
  testing.add(admin.id);
  try {
    return { ok: true, test: await testAccountConnection(getDb(), input, {}, await getLocale()) };
  } catch (e) {
    return { ok: false, error: userMessage(e, "mail:test-connection", await getLocale()) };
  } finally {
    testing.delete(admin.id);
  }
}

export async function createAccountAction(input: AccountCreateInput, operatorIds: string[]): Promise<ActionState<{ id: string }>> {
  return attempt("mail:account-create", (admin, db) => {
    const operators = ids.parse(operatorIds);
    const account = createAccount(db, admin, input);
    if (operators.length) writeAccess(db, admin, account.id, accessAfterOperators([], operators, adminIdsOf(db)));
    syncLater(account.id);
    return { id: account.id };
  });
}

export async function updateAccountAction(accountId: string, patch: AccountUpdateInput): Promise<ActionState> {
  return attempt("mail:account-update", (admin, db) => {
    const account = updateAccount(db, admin, id.parse(accountId), patch);
    if (patch.enabled === true || patch.password) syncLater(account.id);
    return {};
  });
}

/** «Generale»: the mailbox's identity and which operators see it. */
export async function saveGeneralAction(accountId: string, patch: AccountUpdateInput, operatorIds: string[]): Promise<ActionState> {
  return attempt("mail:account-general", (admin, db) => {
    const operators = ids.parse(operatorIds);
    updateAccount(db, admin, id.parse(accountId), patch);
    writeAccess(db, admin, accountId, accessAfterOperators(getAccountAccess(db, admin, accountId), operators, adminIdsOf(db)));
    return {};
  });
}

export async function saveNotificationsAction(
  accountId: string,
  notifyLevel: AccountUpdateInput["notifyLevel"],
  notify: Record<string, boolean>,
): Promise<ActionState> {
  return attempt("mail:account-notify", (admin, db) => {
    const choices = z.record(z.string(), z.boolean()).parse(notify);
    updateAccount(db, admin, id.parse(accountId), { notifyLevel });
    writeAccess(db, admin, accountId, accessAfterNotify(getAccountAccess(db, admin, accountId), choices, adminIdsOf(db)));
    return {};
  });
}

const assistantExtras = z.object({
  kbDocIds: ids,
  skills: z.array(z.object({ skillId: id, mode: z.enum(["sempre", "su_richiesta"]) })).max(200),
});

/** «Assistente»: models and behaviour, the knowledge base documents and the skills of the mailbox. */
export async function saveAssistantAction(
  accountId: string,
  patch: AccountUpdateInput,
  extras: { kbDocIds: string[]; skills: { skillId: string; mode: SkillMode }[] },
): Promise<ActionState> {
  return attempt("mail:account-assistant", async (admin, db) => {
    const { kbDocIds, skills } = assistantExtras.parse(extras);
    const data = accountUpdateSchema.parse(patch);
    getAccount(db, admin, accountId);
    const settings = getSettings(db);
    const needTools = skills.some((s) => s.mode === "su_richiesta");
    // everything is checked before anything is written
    if (data.draftModel) await assertModelAvailable(data.draftModel, { needTools });
    else if (needTools) await assertModelAvailable(settings.ai.defaultDraftModel, { needTools });
    if (data.triageModel) await assertModelAvailable(data.triageModel);
    updateAccount(db, admin, accountId, patch);
    setAccountKbDocs(db, admin, accountId, kbDocIds);
    setAccountSkills(db, admin, accountId, skills);
    return {};
  });
}

export async function setFolderSyncAction(accountId: string, folderId: string, enabled: boolean): Promise<ActionState> {
  return attempt("mail:folder-sync", (admin, db) => {
    getAccount(db, admin, id.parse(accountId));
    const folder = db
      .select()
      .from(mailFolder)
      .where(and(eq(mailFolder.id, id.parse(folderId)), eq(mailFolder.accountId, accountId)))
      .get();
    if (!folder) throw userError(accounts, "folders.notFound");
    if (folder.specialUse === "inbox" && !enabled) throw userError(accounts, "folders.inboxAlways");
    db.update(mailFolder).set({ syncEnabled: !!enabled }).where(eq(mailFolder.id, folder.id)).run();
    return {};
  });
}

/** How long «Sincronizza ora» waits before leaving the round to finish on its own. */
const SYNC_WAIT_MS = 20_000;

export async function syncNowAction(accountId: string): Promise<ActionState<{ message: string }>> {
  const admin = await requireAdmin();
  const t = await getT(accounts);
  try {
    const db = getDb();
    getAccount(db, admin, id.parse(accountId));
    let timer: NodeJS.Timeout | undefined;
    const result = await Promise.race([
      syncAccount(db, accountId),
      new Promise<null>((resolve) => (timer = setTimeout(resolve, SYNC_WAIT_MS, null))),
    ]);
    clearTimeout(timer);
    refresh();
    if (!result) return { ok: true, message: t("sync.started") };
    if (result.status === "errore") return { ok: false, error: result.error ?? t("sync.failed") };
    if (result.status === "occupata") return { ok: true, message: t("sync.busy") };
    if (result.status === "spenta") return { ok: false, error: t("sync.disabledAction") };
    const n = result.added;
    return { ok: true, message: n === 0 ? t("sync.none") : t.plural("sync.added", n) };
  } catch (e) {
    return { ok: false, error: userMessage(e, "mail:sync-now", await getLocale()) };
  }
}

export async function reorderAccountsAction(accountIds: string[]): Promise<ActionState> {
  return attempt("mail:account-order", (admin, db) => {
    reorderAccounts(db, admin, ids.parse(accountIds));
    return {};
  });
}

/** Removes the mailbox from the CRM (the mail server is not touched), with the files of its drafts. */
export async function deleteAccountAction(accountId: string): Promise<ActionState> {
  return attempt("mail:account-delete", async (admin, db) => {
    const drafts = db.select({ id: mailDraft.id }).from(mailDraft).where(eq(mailDraft.accountId, id.parse(accountId))).all();
    deleteAccount(db, admin, accountId);
    await Promise.allSettled(drafts.map((d) => deleteDraftUploads(d.id)));
    return {};
  });
}

export async function saveMailSettingsAction(input: unknown): Promise<ActionState> {
  return attempt("settings:mail", (_admin, db) => {
    updateSettings(db, { mail: mailSettingsSchema.parse(input) });
    return {};
  });
}
