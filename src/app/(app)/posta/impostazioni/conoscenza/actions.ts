"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/mail/settings/logic";
import { getDb } from "@/db/client";
import type { KbDocInput } from "@/domain/mail/validation";
import { getLocale } from "@/i18n/server";
import { requireAdmin } from "@/lib/session";
import { z } from "@/lib/zod-it";
import { createKbDoc, deleteKbDoc, reorderKbDocs, updateKbDoc } from "@/server/ai/kb";
import { userMessage } from "@/server/errors";

const id = z.string().min(1).max(64);

async function failed(e: unknown, context: string) {
  return { ok: false as const, error: userMessage(e, context, await getLocale()) };
}

/** A null id creates the document. */
export async function saveKbDocAction(docId: string | null, input: KbDocInput): Promise<ActionState<{ id: string }>> {
  const admin = await requireAdmin();
  try {
    const db = getDb();
    const doc = docId === null ? createKbDoc(db, admin, input) : updateKbDoc(db, admin, id.parse(docId), input);
    revalidatePath("/posta", "layout");
    return { ok: true, id: doc.id };
  } catch (e) {
    return failed(e, "kb:save");
  }
}

export async function deleteKbDocAction(docId: string): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    deleteKbDoc(getDb(), admin, id.parse(docId));
    revalidatePath("/posta", "layout");
    return { ok: true };
  } catch (e) {
    return failed(e, "kb:delete");
  }
}

export async function reorderKbDocsAction(ids: string[]): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    reorderKbDocs(getDb(), admin, z.array(id).max(1000).parse(ids));
    revalidatePath("/posta", "layout");
    return { ok: true };
  } catch (e) {
    return failed(e, "kb:order");
  }
}
