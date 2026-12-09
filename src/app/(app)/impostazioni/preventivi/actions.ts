"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { SettingsResult } from "@/app/(app)/impostazioni/actions";
import { getDb } from "@/db/client";
import { getLocale } from "@/i18n/server";
import { quoteSettingsSchema } from "@/domain/settings-validation";
import { requireAdmin } from "@/lib/session";
import { userMessage } from "@/server/errors";
import { updateSettings } from "@/server/settings";

const formSchema = z.strictObject({ quote: quoteSettingsSchema });

export async function saveQuoteSettingsAction(input: unknown): Promise<SettingsResult> {
  await requireAdmin();
  try {
    updateSettings(getDb(), formSchema.parse(input));
  } catch (e) {
    return { ok: false, error: userMessage(e, "settings:quote", await getLocale()) };
  }
  revalidatePath("/impostazioni", "layout");
  return { ok: true };
}
