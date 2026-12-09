"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { SettingsResult } from "@/app/(app)/impostazioni/actions";
import { getDb } from "@/db/client";
import { getLocale } from "@/i18n/server";
import { quickLinksSchema } from "@/domain/settings-validation";
import { requireAdmin } from "@/lib/session";
import { userMessage } from "@/server/errors";
import { updateSettings } from "@/server/settings";

const formSchema = z.strictObject({ links: quickLinksSchema });

export async function saveLinksAction(input: unknown): Promise<SettingsResult> {
  await requireAdmin();
  try {
    updateSettings(getDb(), formSchema.parse(input));
  } catch (e) {
    return { ok: false, error: userMessage(e, "settings:links", await getLocale()) };
  }
  // the links are in the menus of every page: refresh the whole app layout
  revalidatePath("/", "layout");
  return { ok: true };
}
