"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { resendEmail } from "@/server/email-log";
import { userMessage } from "@/server/errors";

export type ResendEmailResult = { ok: true } | { ok: false; error: string };

export async function resendEmailAction(id: unknown): Promise<ResendEmailResult> {
  const admin = await requireAdmin();
  if (typeof id !== "string" || !id || id.length > 100) return { ok: false, error: "Richiesta non valida" };
  try {
    await resendEmail(getDb(), id, getDeps(), admin);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "email:resend") };
  } finally {
    revalidatePath("/email");
  }
}
