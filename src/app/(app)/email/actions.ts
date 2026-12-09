"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import messages from "@/i18n/messages/email-log";
import { getLocale } from "@/i18n/server";
import { tFor } from "@/i18n/translate";
import { requireAdmin } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { resendEmail } from "@/server/email-log";
import { userMessage } from "@/server/errors";

export type ResendEmailResult = { ok: true } | { ok: false; error: string };

export async function resendEmailAction(id: unknown): Promise<ResendEmailResult> {
  const admin = await requireAdmin();
  const locale = await getLocale();
  if (typeof id !== "string" || !id || id.length > 100) return { ok: false, error: tFor(messages, locale)("resend.invalid") };
  try {
    await resendEmail(getDb(), id, getDeps(), admin);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "email:resend", locale) };
  } finally {
    revalidatePath("/email");
  }
}
