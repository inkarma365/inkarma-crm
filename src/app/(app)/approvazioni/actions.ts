"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { apiAction } from "@/db/schema";
import { projectHref } from "@/domain/paths";
import messages from "@/i18n/messages/approvals";
import { getLocale } from "@/i18n/server";
import { tFor } from "@/i18n/translate";
import { requireUser } from "@/lib/session";
import { approveAction, rejectAction } from "@/server/api/approvals";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { localizeStoredError } from "@/server/stored-errors";

// A person decides. The session is checked here (requireUser redirects by throwing, so it stays
// outside the try); who may decide this request is checked again by the service, which also refuses
// service accounts. Next.js server actions only accept same-origin POSTs (the CSRF protection every
// action of the app relies on). Approving twice is impossible: the service takes the request with one
// conditional UPDATE.

export type DecisionResult =
  | { ok: true; outcome: "done" | "failed" | "rejected"; error: string | null; whatsappUrl: string | null }
  | { ok: false; error: string };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;

function revalidate(id: string) {
  revalidatePath("/approvazioni");
  revalidatePath(`/approvazioni/${id}`);
  revalidatePath("/", "layout"); // the navigation badge lives in the layout
  const a = getDb().select({ kind: apiAction.kind, targetType: apiAction.targetType, targetId: apiAction.targetId }).from(apiAction).where(eq(apiAction.id, id)).get();
  if (a?.targetType === "job") {
    revalidatePath(projectHref(a.targetId));
    revalidatePath("/progetti");
  }
  if (a?.kind === "share.create") revalidatePath("/file/condivisioni");
}

/** "Approva e invia": re-checks, runs the existing service as the signed-in person, answers with the outcome. */
export async function approveActionAction(id: string): Promise<DecisionResult> {
  const user = await requireUser();
  const locale = await getLocale();
  if (!isId(id)) return { ok: false, error: tFor(messages, locale)("buttons.invalid") };
  try {
    const out = await approveAction(getDb(), id, { id: user.id }, getDeps());
    revalidate(id);
    // the WhatsApp link is the person's own action to take now: it is returned, never stored
    return { ok: true, outcome: out.status, error: out.error && localizeStoredError(out.error, locale), whatsappUrl: out.whatsappUrl };
  } catch (e) {
    return { ok: false, error: userMessage(e, "approveAction", locale) };
  }
}

export async function rejectActionAction(id: string): Promise<DecisionResult> {
  const user = await requireUser();
  const locale = await getLocale();
  if (!isId(id)) return { ok: false, error: tFor(messages, locale)("buttons.invalid") };
  try {
    rejectAction(getDb(), id, { id: user.id });
    revalidate(id);
    return { ok: true, outcome: "rejected", error: null, whatsappUrl: null };
  } catch (e) {
    return { ok: false, error: userMessage(e, "rejectAction", locale) };
  }
}
