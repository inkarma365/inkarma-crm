"use server";

import { getDb } from "@/db/client";
import { getLocale, getT } from "@/i18n/server";
import shellNews from "@/i18n/messages/shell-news";
import { requireUser } from "@/lib/session";
import { userMessage } from "@/server/errors";
import { markNewsSeen } from "@/server/news";

/** "Ho capito": the signed-in account has read the news up to release `n`. */
export async function markNewsSeenAction(n: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  if (!Number.isSafeInteger(n) || n < 1) {
    const t = await getT(shellNews);
    return { ok: false, error: t("errors.badRequest") };
  }
  try {
    markNewsSeen(getDb(), user.id, n);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "markNewsSeen", await getLocale()) };
  }
}
