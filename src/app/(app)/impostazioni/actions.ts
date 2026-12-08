"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { ZodError } from "zod";
import { getDb } from "@/db/client";
import type { Settings } from "@/domain/defaults";
import type { Role } from "@/domain/users";
import type { Locale } from "@/i18n/locales";
import { getLocale } from "@/i18n/server";
import { auth } from "@/lib/auth";
import { requireAdmin } from "@/lib/session";
import { UserError, userMessage } from "@/server/errors";
import { saveRules, type RuleInput } from "@/server/rules";
import { updateSettings } from "@/server/settings";
import {
  adminApi,
  changeRole,
  createTeamUser,
  resetUserPassword,
  setUserActive,
  setUserLocale,
  type TeamMember,
} from "@/server/users";

/** `path`: the first invalid field (dot-joined zod path), for inline errors. */
export type SettingsResult<T = object> = ({ ok: true } & T) | { ok: false; error: string; path?: string };

async function fail(e: unknown, context: string): Promise<{ ok: false; error: string; path?: string }> {
  const path =
    e instanceof ZodError ? e.issues[0]?.path.join(".") : e instanceof UserError && e.ref?.key === "users.emailTaken" ? "email" : undefined;
  return { ok: false, error: userMessage(e, context, await getLocale()), ...(path ? { path } : {}) };
}

async function save(patch: Parameters<typeof updateSettings>[1], context: string): Promise<SettingsResult> {
  try {
    updateSettings(getDb(), patch);
  } catch (e) {
    return fail(e, context);
  }
  revalidatePath("/impostazioni", "layout");
  return { ok: true };
}

export async function saveCompanyAction(input: { company: Settings["company"]; staleDays: number }): Promise<SettingsResult> {
  await requireAdmin();
  return save({ company: input.company, staleDays: input.staleDays }, "settings:company");
}

export async function saveConditionsAction(input: { conditions: Settings["conditions"] }): Promise<SettingsResult> {
  await requireAdmin();
  return save({ conditions: input.conditions }, "settings:conditions");
}

export async function saveMessagesAction(input: {
  templates: Settings["templates"];
  quoteTemplate: Settings["quoteTemplate"];
}): Promise<SettingsResult> {
  await requireAdmin();
  return save({ templates: input.templates, quoteTemplate: input.quoteTemplate }, "settings:messages");
}

export async function saveRulesAction(rules: RuleInput[]): Promise<SettingsResult> {
  await requireAdmin();
  try {
    saveRules(getDb(), rules);
  } catch (e) {
    return fail(e, "settings:rules");
  }
  revalidatePath("/impostazioni/regole");
  return { ok: true };
}

// ------------------------------------------------------------------------------------------
// Users (Better Auth admin API, called with the admin's own session headers)
// ------------------------------------------------------------------------------------------

async function api() {
  return adminApi(auth.api, await headers());
}

export async function createUserAction(input: {
  name: string;
  email: string;
  password: string;
  role: Role;
  locale?: Locale;
}): Promise<SettingsResult<{ member: TeamMember }>> {
  await requireAdmin();
  try {
    const member = await createTeamUser(getDb(), await api(), input);
    revalidatePath("/impostazioni/utenti");
    return { ok: true, member };
  } catch (e) {
    return fail(e, "users:create");
  }
}

export async function changeRoleAction(userId: string, role: Role): Promise<SettingsResult> {
  const me = await requireAdmin();
  try {
    await changeRole(getDb(), await api(), me.id, { userId, role });
  } catch (e) {
    return fail(e, "users:role");
  }
  revalidatePath("/impostazioni/utenti");
  return { ok: true };
}

export async function setUserActiveAction(userId: string, active: boolean): Promise<SettingsResult> {
  const me = await requireAdmin();
  try {
    await setUserActive(getDb(), await api(), me.id, { userId, active });
  } catch (e) {
    return fail(e, "users:active");
  }
  revalidatePath("/impostazioni/utenti");
  return { ok: true };
}

export async function resetPasswordAction(userId: string, password: string): Promise<SettingsResult> {
  await requireAdmin();
  try {
    await resetUserPassword(getDb(), await api(), { userId, password });
  } catch (e) {
    return fail(e, "users:password");
  }
  return { ok: true };
}

/** Admin only: the interface language of another (or one's own) account. */
export async function setUserLocaleAction(userId: string, locale: Locale): Promise<SettingsResult> {
  await requireAdmin();
  try {
    setUserLocale(getDb(), { userId, locale });
  } catch (e) {
    return fail(e, "users:locale");
  }
  revalidatePath("/impostazioni/utenti");
  return { ok: true };
}
