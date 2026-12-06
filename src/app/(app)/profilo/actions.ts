"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { userMessage } from "@/server/errors";
import { pushToUser } from "@/server/notify";
import { updateNotificationPrefs, type NotificationPrefs } from "@/server/profile";
import { sendPush } from "@/server/push";

/** Every action re-checks the session (the layout is not a data boundary). */

type Fail = { ok: false; error: string };

/** Changes the current user's own notification switches. */
export async function updateNotificationPrefsAction(
  patch: Partial<NotificationPrefs>,
): Promise<{ ok: true; prefs: NotificationPrefs } | Fail> {
  const user = await requireUser();
  try {
    const prefs = updateNotificationPrefs(getDb(), user.id, patch);
    revalidatePath("/profilo");
    return { ok: true, prefs };
  } catch (e) {
    return { ok: false, error: userMessage(e, "updateNotificationPrefs") };
  }
}

/** Test push to every device of the current user (even when "Notifiche push" is off: explicit request). */
export async function sendTestPushAction(): Promise<{ ok: true; sent: number } | Fail> {
  const user = await requireUser();
  const out = await pushToUser(
    getDb(),
    user.id,
    { title: "Notifiche attive", body: "Questa è una notifica di prova di inKarma CRM.", url: "/profilo", tag: "test" },
    sendPush,
  );
  if (out.sent === 0) {
    return { ok: false, error: "Notifica non inviata: riattiva le notifiche su questo dispositivo e riprova." };
  }
  return { ok: true, sent: out.sent };
}
