"use server";

import { revalidatePath } from "next/cache";
import type { SettingsResult } from "@/app/(app)/impostazioni/actions";
import { getDb } from "@/db/client";
import { healthSettingsSchema, healthTargetSchema } from "@/domain/settings-validation";
import { requireAdmin } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { clearPublicHealthCache, probeTarget, type CheckResult } from "@/server/health";
import { updateSettings } from "@/server/settings";

export async function saveHealthAction(input: unknown): Promise<SettingsResult> {
  await requireAdmin();
  try {
    updateSettings(getDb(), { health: healthSettingsSchema.parse(input) });
  } catch (e) {
    return { ok: false, error: userMessage(e, "settings:health") };
  }
  clearPublicHealthCache();
  revalidatePath("/impostazioni/stato-server");
  revalidatePath("/health");
  return { ok: true };
}

const probing = new Set<string>();

/** «Prova ora»: runs the checks of one (possibly unsaved) server once and returns the raw results. Stores nothing. */
export async function probeHealthTargetAction(input: unknown): Promise<SettingsResult<{ results: CheckResult[] }>> {
  const admin = await requireAdmin();
  if (probing.has(admin.id)) return { ok: false, error: "Una prova è già in corso" };
  probing.add(admin.id);
  try {
    const target = healthTargetSchema.parse(input);
    return { ok: true, results: await probeTarget(target, { now: getDeps().now }) };
  } catch (e) {
    return { ok: false, error: userMessage(e, "settings:health-probe") };
  } finally {
    probing.delete(admin.id);
  }
}
