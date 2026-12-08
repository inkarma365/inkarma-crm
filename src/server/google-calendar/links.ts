import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { googleCalendarLink, googleEventLink } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/domain/crypto";
import notifyErrors from "@/i18n/messages/notify-errors";
import { userError } from "@/server/errors";
import { getSecretsKey } from "@/server/secrets";
import type { GoogleCalendarClient } from "./api";

export type GoogleCalendarStatus = {
  googleEmail: string;
  status: "active" | "error" | "revoked";
  lastError: string | null;
  lastSyncAt: Date | null;
  timedReminderMin: number | null;
  allDayReminderMin: number | null;
};

/** Minutes before a timed event: none, 10 min, 30 min, 1 h, 2 h, 1 day. */
export const TIMED_REMINDER_CHOICES: readonly (number | null)[] = [null, 10, 30, 60, 120, 1440];
/** Minutes before the midnight a day starts: none, 9:00 the day before, 18:00 the day before, 9:00 two days before. */
export const ALL_DAY_REMINDER_CHOICES: readonly (number | null)[] = [null, 900, 360, 2340];

/** AAD binds the ciphertext to the user: a token copied to another row does not decrypt. */
export const refreshTokenAad = (userId: string) => `google-calendar:${userId}`;

export function encryptRefreshToken(userId: string, token: string): string {
  return encryptSecret(token, getSecretsKey(), refreshTokenAad(userId));
}

export function decryptRefreshToken(userId: string, enc: string): string {
  return decryptSecret(enc, getSecretsKey(), refreshTokenAad(userId));
}

export function getGoogleCalendarStatus(db: Db, userId: string): GoogleCalendarStatus | null {
  const l = db.select().from(googleCalendarLink).where(eq(googleCalendarLink.userId, userId)).get();
  if (!l) return null;
  return {
    googleEmail: l.googleEmail,
    status: l.status,
    lastError: l.lastError,
    lastSyncAt: l.lastSyncAt,
    timedReminderMin: l.timedReminderMin,
    allDayReminderMin: l.allDayReminderMin,
  };
}

/**
 * Stores the connection after the OAuth callback. Same Google account: keeps calendar, sync
 * state and preferences (a reconnect after "revoked"). A different account: the old calendar
 * and mappings mean nothing there, so they are reset.
 */
export function saveGoogleCalendarLink(
  db: Db,
  userId: string,
  p: { googleEmail: string; refreshToken: string },
  now: Date,
): void {
  const refreshTokenEnc = encryptRefreshToken(userId, p.refreshToken);
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    const prev = t.select().from(googleCalendarLink).where(eq(googleCalendarLink.userId, userId)).get();
    if (!prev) {
      t.insert(googleCalendarLink).values({ userId, googleEmail: p.googleEmail, refreshTokenEnc, connectedAt: now }).run();
      return;
    }
    const sameAccount = prev.googleEmail.toLowerCase() === p.googleEmail.toLowerCase();
    t.update(googleCalendarLink)
      .set({
        googleEmail: p.googleEmail,
        refreshTokenEnc,
        status: "active",
        lastError: null,
        connectedAt: now,
        ...(sameAccount ? {} : { calendarId: null, syncToken: null }),
      })
      .where(eq(googleCalendarLink.userId, userId))
      .run();
    if (!sameAccount) t.delete(googleEventLink).where(eq(googleEventLink.userId, userId)).run();
  });
}

/** Saves the reminder choices; every event link is marked "to re-send" so Google gets the new reminders. */
export function updateGoogleReminders(
  db: Db,
  userId: string,
  raw: { timedReminderMin: number | null; allDayReminderMin: number | null },
): void {
  if (!TIMED_REMINDER_CHOICES.includes(raw.timedReminderMin) || !ALL_DAY_REMINDER_CHOICES.includes(raw.allDayReminderMin)) {
    throw userError(notifyErrors, "google.reminderInvalid");
  }
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    const r = t
      .update(googleCalendarLink)
      .set({ timedReminderMin: raw.timedReminderMin, allDayReminderMin: raw.allDayReminderMin })
      .where(eq(googleCalendarLink.userId, userId))
      .returning({ userId: googleCalendarLink.userId })
      .get();
    if (!r) throw userError(notifyErrors, "google.notLinked");
    t.update(googleEventLink).set({ hash: null }).where(eq(googleEventLink.userId, userId)).run();
  });
}

/**
 * Removes the connection. Google steps are best effort (calendar deleted, then the token
 * revoked): any Google error is swallowed, the local rows are always removed.
 */
export async function disconnectGoogleCalendar(db: Db, userId: string, client: GoogleCalendarClient | null): Promise<void> {
  const l = db.select().from(googleCalendarLink).where(eq(googleCalendarLink.userId, userId)).get();
  if (!l) return;
  if (client) {
    try {
      const refreshToken = decryptRefreshToken(userId, l.refreshTokenEnc);
      if (l.calendarId) await client.deleteCalendar({ userId, refreshToken }, l.calendarId).catch(() => undefined);
      await client.revoke(refreshToken).catch(() => undefined);
    } catch {
      // undecryptable token or client failure: nothing more to clean up remotely
    }
    client.forget(userId);
  }
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    t.delete(googleEventLink).where(eq(googleEventLink.userId, userId)).run();
    t.delete(googleCalendarLink).where(eq(googleCalendarLink.userId, userId)).run();
  });
}
