"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import type { PasswordChangeInput } from "@/domain/users";
import { getLocale } from "@/i18n/server";
import { LOCALE_COOKIE, isLocale, type Locale } from "@/i18n/locales";
import { auth } from "@/lib/auth";
import { requireUser } from "@/lib/session";
import { getDb } from "@/db/client";
import { UserError, userMessage } from "@/server/errors";
import { updateOwnLocale } from "@/server/profile";
import { changeOwnPassword, updateOwnName } from "@/server/users";

export type ProfileResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** Changes the signed-in user's own name (shown in the shell, assignments, timeline). */
export async function updateProfileNameAction(name: string): Promise<ProfileResult<{ name: string }>> {
  await requireUser();
  try {
    const saved = await updateOwnName(auth.api, await headers(), name);
    revalidatePath("/", "layout");
    return { ok: true, name: saved };
  } catch (e) {
    return { ok: false, error: userMessage(e, "profile:name", await getLocale()) };
  }
}

/** Changes the signed-in user's own password (current password required). */
export async function changePasswordAction(
  input: PasswordChangeInput,
): Promise<{ ok: true } | { ok: false; error: string; path: "currentPassword" | "newPassword" }> {
  await requireUser();
  try {
    await changeOwnPassword(auth.api, await headers(), input);
    return { ok: true };
  } catch (e) {
    const path = e instanceof UserError && e.ref?.key === "users.wrongPassword" ? "currentPassword" : "newPassword";
    return { ok: false, error: userMessage(e, "profile:password", await getLocale()), path };
  }
}

/** Changes the signed-in user's own interface language, remembered on the account and in a cookie. */
export async function updateLocaleAction(locale: Locale): Promise<ProfileResult<{ locale: Locale }>> {
  const me = await requireUser();
  if (!isLocale(locale)) return { ok: false, error: userMessage(new Error("invalid locale"), "profile:locale", await getLocale()) };
  try {
    updateOwnLocale(getDb(), me.id, locale);
    (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: 31536000, sameSite: "lax" });
    revalidatePath("/", "layout");
    return { ok: true, locale };
  } catch (e) {
    return { ok: false, error: userMessage(e, "profile:locale", locale) };
  }
}
