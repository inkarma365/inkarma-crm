import { and, eq, inArray, isNull, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { pushSubscription, user } from "@/db/schema";
import type { Mailer, NotifyPayload } from "./deps";
import { brandFromSettings } from "./email/brand";
import { teamNotificationEmail } from "./email/content";
import { sendTeamEmail } from "./email/send";
import type { PushMessage, SendPush } from "./push";
import { getSettings } from "./settings";

export type NotifyDeps = { sendPush: SendPush; mailer: Mailer; baseUrl: string };

/** Only app paths become links ("/progetti/…"); anything else points to the home page. */
function appPath(url: string): string {
  return url.startsWith("/") && !url.startsWith("//") && !url.startsWith("/\\") ? url : "/";
}

export type PushOutcome = { sent: number; gone: number; failed: number };

/**
 * Sends `message` to every subscription of `userId` and deletes the ones the push service says are
 * gone (404/410). A throwing `sendPush` counts as a failure; never throws itself.
 */
export async function pushToUser(db: Db, userId: string, message: PushMessage, sendPush: SendPush): Promise<PushOutcome> {
  const out: PushOutcome = { sent: 0, gone: 0, failed: 0 };
  const subs = db.select().from(pushSubscription).where(eq(pushSubscription.userId, userId)).all();
  await Promise.all(
    subs.map(async (s) => {
      let r: Awaited<ReturnType<SendPush>>;
      try {
        r = await sendPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, message);
      } catch (e) {
        console.error("[notify] push non riuscita", e);
        r = "error";
      }
      if (r === "ok") out.sent++;
      else if (r === "error") out.failed++;
      else {
        out.gone++;
        try {
          db.delete(pushSubscription).where(eq(pushSubscription.id, s.id)).run();
        } catch (e) {
          console.error("[notify] subscription scaduta non cancellata", e);
        }
      }
    }),
  );
  return out;
}

/**
 * Team notification: for each addressed *active* user (not banned) a push to every subscription
 * when `notifyPush`, and one email when `notifyEmail` (subject = title, body + absolute link).
 * Never throws: every failure goes to the log (callers fire and forget it, see `fireNotify`).
 */
export async function notify(db: Db, p: NotifyPayload, deps: NotifyDeps): Promise<void> {
  try {
    const ids = [...new Set(p.userIds)];
    if (ids.length === 0) return;
    const users = db
      .select({ id: user.id, email: user.email, notifyPush: user.notifyPush, notifyEmail: user.notifyEmail })
      .from(user)
      .where(and(inArray(user.id, ids), or(isNull(user.banned), eq(user.banned, false))))
      .all();
    const url = appPath(p.url);
    const message: PushMessage = {
      title: p.title,
      body: p.body,
      url,
      tag: p.tag || url, // by default a newer notification about the same job replaces the older one
      ...(p.badge !== undefined ? { badge: p.badge } : {}),
    };
    const baseUrl = deps.baseUrl.replace(/\/+$/, "");
    const mail = teamNotificationEmail(
      { title: p.title, body: p.body },
      `${baseUrl}${url}`,
      `Notifica automatica del CRM inKarma. Puoi disattivare le email dal tuo profilo: ${baseUrl}/profilo`,
    );
    const jobId = /^\/progetti\/([\w-]+)/.exec(url)?.[1] ?? null;
    await Promise.all(
      users.map(async (u) => {
        if (u.notifyPush) {
          try {
            await pushToUser(db, u.id, message, deps.sendPush);
          } catch (e) {
            console.error(`[notify] push a ${u.id} non riuscite`, e);
          }
        }
        if (u.notifyEmail) {
          try {
            await sendTeamEmail(deps, {
              to: u.email,
              ...mail,
              brand: brandFromSettings(getSettings(db)),
              meta: { kind: "notifica_team", jobId },
            });
          } catch (e) {
            console.error(`[notify] email a ${u.id} non inviata: ${(e as Error).message}`);
          }
        }
      }),
    );
  } catch (e) {
    console.error("[notify] failed", e);
  }
}
