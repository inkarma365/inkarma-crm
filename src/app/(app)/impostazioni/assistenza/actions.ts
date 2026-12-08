"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import type { SettingsResult } from "@/app/(app)/impostazioni/actions";
import { getDb } from "@/db/client";
import { getLocale } from "@/i18n/server";
import type { TicketBlockKind, TicketSettings } from "@/domain/tickets/types";
import { requireAdmin } from "@/lib/session";
import { userMessage } from "@/server/errors";
import { updateSettings } from "@/server/settings";
import { addBlock, createCanned, deleteCanned, removeBlock, reorderCanned, updateCanned } from "@/server/tickets/staff";

async function fail(e: unknown, context: string): Promise<{ ok: false; error: string; path?: string }> {
  const path = e instanceof ZodError ? e.issues[0]?.path.join(".") : undefined;
  return { ok: false, error: userMessage(e, context, await getLocale()), ...(path ? { path } : {}) };
}

const done = (): { ok: true } => {
  revalidatePath("/impostazioni/assistenza");
  revalidatePath("/assistenza", "layout");
  return { ok: true };
};

/** The whole `tickets` block (nested objects are replaced, so the form sends them whole). */
export async function saveTicketSettingsAction(input: TicketSettings): Promise<SettingsResult> {
  await requireAdmin();
  try {
    updateSettings(getDb(), { tickets: input });
  } catch (e) {
    return fail(e, "settings:assistenza");
  }
  return done();
}

export async function saveCannedAction(input: { id?: string; title: string; body: string; category?: string | null }): Promise<SettingsResult> {
  const admin = await requireAdmin();
  try {
    const { id, ...data } = input;
    if (id) updateCanned(getDb(), admin, id, data);
    else createCanned(getDb(), admin, data);
  } catch (e) {
    return fail(e, "settings:assistenza-pronte");
  }
  return done();
}

export async function deleteCannedAction(id: string): Promise<SettingsResult> {
  const admin = await requireAdmin();
  try {
    deleteCanned(getDb(), admin, id);
  } catch (e) {
    return fail(e, "settings:assistenza-pronte");
  }
  return done();
}

export async function reorderCannedAction(ids: string[]): Promise<SettingsResult> {
  const admin = await requireAdmin();
  try {
    reorderCanned(getDb(), admin, ids);
  } catch (e) {
    return fail(e, "settings:assistenza-pronte");
  }
  return done();
}

export async function addBlockAction(input: { kind: TicketBlockKind; value: string; note?: string }): Promise<SettingsResult> {
  const admin = await requireAdmin();
  try {
    addBlock(getDb(), admin, input);
  } catch (e) {
    return fail(e, "settings:assistenza-blocchi");
  }
  return done();
}

export async function removeBlockAction(id: string): Promise<SettingsResult> {
  const admin = await requireAdmin();
  try {
    removeBlock(getDb(), admin, id);
  } catch (e) {
    return fail(e, "settings:assistenza-blocchi");
  }
  return done();
}
