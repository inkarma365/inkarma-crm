"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { getLocale, getT } from "@/i18n/server";
import shellCalendar from "@/i18n/messages/shell-calendar";
import shellPwa from "@/i18n/messages/shell-pwa";
import { tFor } from "@/i18n/translate";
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
    return { ok: false, error: userMessage(e, "updateNotificationPrefs", await getLocale()) };
  }
}

/** Test push to every device of the current user (even when "Notifiche push" is off: explicit request). */
export async function sendTestPushAction(): Promise<{ ok: true; sent: number } | Fail> {
  const user = await requireUser();
  // the test goes to the recipient's own devices, so it reads in the recipient's language
  const t = tFor(shellPwa, user.locale);
  const out = await pushToUser(
    getDb(),
    user.id,
    { title: t("push.testTitle"), body: t("push.testBody"), url: "/profilo", tag: "test" },
    sendPush,
  );
  if (out.sent === 0) {
    return { ok: false, error: t("push.testNotSent") };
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
    return { ok: false, error: userMessage(e, "disconnectGoogleCalendar", await getLocale()) };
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
    return { ok: false, error: userMessage(e, "updateGoogleReminders", await getLocale()) };
  }
}

/** "Sincronizza ora": runs the sync for this user and waits; the outcome is in the returned status. */
export async function syncGoogleCalendarNowAction(): Promise<{ ok: true; status: GoogleCalendarStatus | null } | Fail> {
  const user = await requireUser();
  try {
    const client = getGoogleCalendarClient();
    if (!client) return { ok: false, error: (await getT(shellCalendar))("google.notConfiguredAction") };
    const db = getDb();
    await syncGoogleCalendarUser(db, user.id, getDeps(), client);
    revalidatePath("/profilo");
    return { ok: true, status: getGoogleCalendarStatus(db, user.id) };
  } catch (e) {
    return { ok: false, error: userMessage(e, "syncGoogleCalendarNow", await getLocale()) };
  }
}
