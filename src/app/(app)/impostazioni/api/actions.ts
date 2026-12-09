"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, type Db } from "@/db/client";
import { API_QUOTA_BUCKETS, apiKey } from "@/db/schema";
import messages from "@/i18n/messages/api-settings";
import { getLocale } from "@/i18n/server";
import { tFor } from "@/i18n/translate";
import { IMPERSONATION_MESSAGE, recentSessionProblem } from "@/lib/recent-session";
import { requireAdmin, type SessionUser } from "@/lib/session";
import { notifyAdmins, setServiceMailAccess } from "@/server/api/admin";
import { createApiKey, revokeApiKey, updateApiKey } from "@/server/api/keys";
import { createServiceAccount, renameServiceAccount, setServiceAccountActive } from "@/server/api/service-accounts";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { updateSettings } from "@/server/settings";

export type ApiActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const PAGE = "/impostazioni/api";
const id = z.string().min(1).max(64);
const nameInput = z.object({ name: z.string().max(200) });
const quotas = z.partialRecord(z.enum(API_QUOTA_BUCKETS), z.number().int().min(0)).optional();

const createKeySchema = z.object({
  name: z.string().max(200),
  note: z.string().max(1000).optional(),
  userId: id,
  scopes: z.array(z.string().max(64)).max(100),
  expiresInDays: z.number().int().optional(),
  allowedCidrs: z.array(z.string().max(100)).max(50).nullable().optional(),
  quotas,
  confirmSeparation: z.boolean().optional(),
});

const updateKeySchema = z.object({
  name: z.string().max(200).optional(),
  note: z.string().max(1000).optional(),
  scopes: z.array(z.string().max(64)).max(100).optional(),
  allowedCidrs: z.array(z.string().max(100)).max(50).nullable().optional(),
  quotas,
});

/**
 * Every write: admin (requireAdmin redirects or answers 403), then a login younger than 15 minutes
 * that is not an impersonation (answered as a message, no redirect), then `fn`.
 */
async function write<T extends object = object>(
  context: string,
  fn: (admin: SessionUser, db: Db) => T | Promise<T>,
): Promise<ApiActionResult<T>> {
  const admin = await requireAdmin();
  const problem = await recentSessionProblem();
  const locale = await getLocale();
  if (problem) return { ok: false, error: tFor(messages, locale)(problem === IMPERSONATION_MESSAGE ? "error.impersonation" : "error.recentLogin") };
  try {
    const data = await fn(admin, getDb());
    revalidatePath(PAGE, "layout");
    return { ok: true, ...data };
  } catch (e) {
    return { ok: false, error: userMessage(e, context, locale) };
  }
}

export async function createServiceAccountAction(input: { name: string }): Promise<ApiActionResult<{ id: string }>> {
  return write("api:account", (admin, db) => ({ id: createServiceAccount(db, { name: nameInput.parse(input).name }, admin.id).id }));
}

export async function renameServiceAccountAction(accountId: string, input: { name: string }): Promise<ApiActionResult> {
  return write("api:account", (_admin, db) => {
    renameServiceAccount(db, id.parse(accountId), { name: nameInput.parse(input).name });
    return {};
  });
}

export async function setServiceAccountActiveAction(accountId: string, active: boolean): Promise<ApiActionResult> {
  return write("api:account", (_admin, db) => {
    setServiceAccountActive(db, id.parse(accountId), z.boolean().parse(active));
    return {};
  });
}

export async function setServiceMailAccessAction(accountId: string, mailAccountId: string, allowed: boolean): Promise<ApiActionResult> {
  return write("api:mail-access", (admin, db) => {
    setServiceMailAccess(db, admin, id.parse(accountId), id.parse(mailAccountId), z.boolean().parse(allowed));
    return {};
  });
}

/** The plaintext comes back once, in the result: it is not stored and cannot be read again. */
export async function createKeyAction(input: unknown): Promise<ApiActionResult<{ plaintext: string; keyId: string }>> {
  return write("api:key-create", async (admin, db) => {
    const { key, plaintext } = createApiKey(db, createKeySchema.parse(input), admin.id);
    await notifyAdmins(db, getDeps().notify, {
      text: (locale) => {
        const t = tFor(messages, locale);
        return { title: t("notify.createdTitle"), body: t("notify.createdBody", { admin: admin.name, name: key.name, scopes: key.scopes.length }) };
      },
      tag: `api-key-created-${key.id}`,
    });
    return { plaintext, keyId: key.keyId };
  });
}

export async function updateKeyAction(keyId: string, input: unknown): Promise<ApiActionResult> {
  return write("api:key-update", async (admin, db) => {
    const patch = updateKeySchema.parse(input);
    const kid = id.parse(keyId);
    const before = db.select({ scopes: apiKey.scopes }).from(apiKey).where(eq(apiKey.id, kid)).get();
    const key = updateApiKey(db, kid, patch, admin.id);
    if (before && key.scopes.length < before.scopes.length) {
      await notifyAdmins(db, getDeps().notify, {
        text: (locale) => {
          const t = tFor(messages, locale);
          return { title: t("notify.shrunkTitle"), body: t("notify.shrunkBody", { admin: admin.name, name: key.name, before: before.scopes.length, after: key.scopes.length }) };
        },
        tag: `api-key-scopes-${key.id}`,
      });
    }
    return {};
  });
}

export async function revokeKeyAction(keyId: string): Promise<ApiActionResult> {
  return write("api:key-revoke", async (admin, db) => {
    const key = revokeApiKey(db, id.parse(keyId), admin.id);
    await notifyAdmins(db, getDeps().notify, {
      text: (locale) => {
        const t = tFor(messages, locale);
        return { title: t("notify.revokedTitle"), body: t("notify.revokedBody", { admin: admin.name, name: key.name }) };
      },
      tag: `api-key-revoked-${key.id}`,
    });
    return {};
  });
}

export async function setApiEnabledAction(enabled: boolean): Promise<ApiActionResult> {
  return write("api:enabled", (_admin, db) => {
    updateSettings(db, { api: { enabled: z.boolean().parse(enabled) } });
    return {};
  });
}
