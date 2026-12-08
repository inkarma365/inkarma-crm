"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { SettingsResult } from "@/app/(app)/impostazioni/actions";
import { getDb } from "@/db/client";
import { getLocale } from "@/i18n/server";
import { monitoringSettingsSchema, paymentSettingsSchema, renewalSettingsSchema, renewalTemplateSchema } from "@/domain/settings-validation";
import { requireAdmin } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { sendTestEmail } from "@/server/email/test-send";
import { userMessage } from "@/server/errors";
import { saveRenewalsForm } from "@/server/settings";

const formSchema = z.strictObject({ renewals: renewalSettingsSchema, payments: paymentSettingsSchema, monitoring: monitoringSettingsSchema });

export async function saveRenewalsAction(input: unknown): Promise<SettingsResult> {
  await requireAdmin();
  try {
    saveRenewalsForm(getDb(), formSchema.parse(input), new Date());
  } catch (e) {
    return { ok: false, error: userMessage(e, "settings:renewals", await getLocale()) };
  }
  revalidatePath("/impostazioni/rinnovi");
  return { ok: true };
}

/** Test send of the renewal reminder or sollecito (unsaved subject/body) to the logged-in administrator. */
export async function sendRenewalsExampleAction(input: unknown, kind: "renewal" | "overdue" = "renewal"): Promise<SettingsResult> {
  const admin = await requireAdmin();
  try {
    const draft = renewalTemplateSchema.parse(input);
    await sendTestEmail(getDb(), getDeps(), { key: kind === "overdue" ? "overdue" : "renewal", draft, user: admin });
  } catch (e) {
    return { ok: false, error: userMessage(e, "settings:renewals-example", await getLocale()) };
  }
  return { ok: true };
}
