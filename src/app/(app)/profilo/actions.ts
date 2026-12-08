"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import {
  disconnectGoogleCalendar,
  getGoogleCalendarStatus,
  updateGoogleReminders,
  type GoogleCalendarStatus,
} from "@/server/google-calendar/links";
import { getGoogleCalendarClient, kickGoogleCalendarSync, syncGoogleCalendarUser } from "@/server/google-calendar/sync";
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

/** Disconnects Google Calendar: revokes the token and removes the "inKarma CRM" calendar (best effort), then the local link. */
export async function disconnectGoogleCalendarAction(): Promise<{ ok: true } | Fail> {
  const user = await requireUser();
  try {
    await disconnectGoogleCalendar(getDb(), user.id, getGoogleCalendarClient());
    revalidatePath("/profilo");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "disconnectGoogleCalendar") };
  }
}

/** Saves the two reminder choices; the sync resends every event with the new reminders. */
export async function updateGoogleRemindersAction(input: {
  timedReminderMin: number | null;
  allDayReminderMin: number | null;
}): Promise<{ ok: true } | Fail> {
  const user = await requireUser();
  try {
    updateGoogleReminders(getDb(), user.id, input);
    kickGoogleCalendarSync([user.id]);
    revalidatePath("/profilo");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "updateGoogleReminders") };
  }
}

/** "Sincronizza ora": runs the sync for this user and waits; the outcome is in the returned status. */
export async function syncGoogleCalendarNowAction(): Promise<{ ok: true; status: GoogleCalendarStatus | null } | Fail> {
  const user = await requireUser();
  try {
    const client = getGoogleCalendarClient();
    if (!client) return { ok: false, error: "Google Calendar non è configurato" };
    const db = getDb();
    await syncGoogleCalendarUser(db, user.id, getDeps(), client);
    revalidatePath("/profilo");
    return { ok: true, status: getGoogleCalendarStatus(db, user.id) };
  } catch (e) {
    return { ok: false, error: userMessage(e, "syncGoogleCalendarNow") };
  }
}
