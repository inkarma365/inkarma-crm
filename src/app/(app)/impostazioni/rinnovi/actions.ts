"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { SettingsResult } from "@/app/(app)/impostazioni/actions";
import { getDb } from "@/db/client";
import { getLocale } from "@/i18n/server";
import { monitoringSettingsSchema, renewalSettingsSchema, renewalTemplateSchema } from "@/domain/settings-validation";
import { requireAdmin } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { sendTestEmail } from "@/server/email/test-send";
import { userMessage } from "@/server/errors";
import { updateSettings } from "@/server/settings";

const formSchema = z.strictObject({ renewals: renewalSettingsSchema, monitoring: monitoringSettingsSchema });

export async function saveRenewalsAction(input: unknown): Promise<SettingsResult> {
  await requireAdmin();
  try {
    updateSettings(getDb(), formSchema.parse(input));
  } catch (e) {
    return { ok: false, error: userMessage(e, "settings:renewals", await getLocale()) };
  }
  revalidatePath("/impostazioni/rinnovi");
  return { ok: true };
}

/** Test send of the renewal reminder (unsaved subject/body) to the logged-in administrator. */
export async function sendRenewalsExampleAction(input: unknown): Promise<SettingsResult> {
  const admin = await requireAdmin();
  try {
    const draft = renewalTemplateSchema.parse(input);
    await sendTestEmail(getDb(), getDeps(), { key: "renewal", draft, user: admin });
  } catch (e) {
    return { ok: false, error: userMessage(e, "settings:renewals-example", await getLocale()) };
  }
  return { ok: true };
}
