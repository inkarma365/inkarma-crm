import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { sendNotification, setVapidDetails } from "web-push";
import { z } from "zod";
import { getDb, type Db } from "@/db/client";
import { pushSubscription } from "@/db/schema";
import notifyErrors from "@/i18n/messages/notify-errors";
import { vmsg } from "@/lib/zod-it";
import { getSettings } from "./settings";

/** A stored subscription, as web-push needs it. */
export type PushTarget = { endpoint: string; p256dh: string; auth: string };

/**
 * What the service worker receives (keep it minimal: it lands on lock screens).
 * `badge` (optional) is the app icon badge count; 0 clears it.
 */
export type PushMessage = { title: string; body: string; url: string; tag?: string; badge?: number };

export type PushResult = "ok" | "gone" | "error";
export type SendPush = (sub: PushTarget, payload: PushMessage) => Promise<PushResult>;

/** 2xx → ok; 404/410 → the subscription no longer exists (delete it); anything else → error. */
export function pushResultForStatus(statusCode: number | undefined): PushResult {
  if (statusCode === 404 || statusCode === 410) return "gone";
  if (statusCode !== undefined && statusCode >= 200 && statusCode < 300) return "ok";
  return "error";
}

/**
 * Result for a rejected send (web-push throws a WebPushError with the push service's status and
 * body). Besides 404/410, a VAPID key mismatch means the subscription was made with other server
 * keys (keys rotated): it can never work again, so it is "gone" too. Other 4xx (e.g. Apple's
 * BadJwtToken for a bad subject) are server-config problems: keep the subscriptions.
 */
export function pushResultForError(statusCode: number | undefined, body: string): PushResult {
  if (statusCode === 404 || statusCode === 410) return "gone";
  if (
    (statusCode === 400 || statusCode === 401 || statusCode === 403) &&
    /do(?:es)? not correspond|VapidPkHashMismatch|key mismatch/i.test(body)
  ) {
    return "gone";
  }
  return "error";
}

export type VapidConfig = { subject: string; publicKey: string; privateKey: string };
type Env = Record<string, string | undefined>;

/** Server public key: `VAPID_PUBLIC_KEY`, else the build-time `NEXT_PUBLIC_VAPID_PUBLIC_KEY`. */
function publicKeyFrom(env: Env): string | undefined {
  return env.VAPID_PUBLIC_KEY?.trim() || env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || undefined;
}

/** VAPID subject: "mailto:" + company email, else the https PUBLIC_BASE_URL (both are valid per RFC 8292). */
function vapidSubject(env: Env, companyEmail: string): string | null {
  const email = companyEmail.trim();
  if (email) return `mailto:${email}`;
  const base = env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");
  return base && base.startsWith("https://") ? base : null;
}

/** VAPID details, or null when push is not configured (keys missing, or no valid subject). */
export function vapidConfig(env: Env, companyEmail: string): VapidConfig | null {
  const publicKey = publicKeyFrom(env);
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = vapidSubject(env, companyEmail);
  if (!publicKey || !privateKey || !subject) return null;
  return { subject, publicKey, privateKey };
}

/**
 * The key the browser subscribes with; null when the server cannot send push (keys or subject
 * missing), so the profile shows "non configurate" instead of a toggle that can never deliver.
 */
export function vapidPublicKey(db: Db = getDb(), env: Env = process.env): string | null {
  return vapidConfig(env, getSettings(db).company.email)?.publicKey ?? null;
}

const MAX_TITLE = 120;
const MAX_BODY = 300;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

let warnedUnconfigured = false;
let appliedVapid = "";

function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host; // the full endpoint is a capability URL: never log it
  } catch {
    return "?";
  }
}

/**
 * Sends one push with web-push. Never throws. Without VAPID keys push is disabled: "error" and a
 * single warning in the log (once per process). `opts` is for tests (defaults: process.env and the company email).
 */
export async function sendPush(
  sub: PushTarget,
  payload: PushMessage,
  opts: { env?: Env; companyEmail?: string } = {},
): Promise<PushResult> {
  try {
    const env = opts.env ?? process.env;
    const config = vapidConfig(env, opts.companyEmail ?? getSettings(getDb()).company.email);
    if (!config) {
      if (!warnedUnconfigured) {
        console.warn("[push] notifiche push disattivate: VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY o email aziendale (o PUBLIC_BASE_URL https) mancanti");
        warnedUnconfigured = true;
      }
      return "error";
    }
    const key = `${config.subject}|${config.publicKey}|${config.privateKey}`;
    if (appliedVapid !== key) {
      setVapidDetails(config.subject, config.publicKey, config.privateKey); // validates the keys
      appliedVapid = key;
    }
    const body: PushMessage = {
      title: clip(payload.title, MAX_TITLE),
      body: clip(payload.body, MAX_BODY),
      url: payload.url,
      ...(payload.tag ? { tag: payload.tag } : {}),
      ...(payload.badge !== undefined ? { badge: payload.badge } : {}),
    };
    const res = await sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(body),
      { TTL: 24 * 60 * 60, urgency: "high", timeout: 10_000 },
    );
    return pushResultForStatus(res.statusCode);
  } catch (e) {
    const { statusCode: status, body } = e as { statusCode?: number; body?: unknown };
    const result = pushResultForError(status, typeof body === "string" ? body : "");
    if (result === "error") {
      console.error(`[push] invio a ${hostOf(sub.endpoint)} non riuscito${status ? ` (${status})` : ""}: ${(e as Error).message}`);
    }
    return result;
  }
}

// ── Subscriptions ────────────────────────────────────────────────────────────

/** Push services of the supported browsers (Chromium/FCM, Firefox, Safari, Edge/WNS). */
const PUSH_HOSTS = new Set(["fcm.googleapis.com", "android.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"]);
const PUSH_HOST_SUFFIXES = [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"];

/**
 * Only https URLs of a known push service on the default port: the server POSTs to every stored
 * endpoint, so anything else (localhost, LAN IPs, other hosts) would be a blind SSRF.
 */
export function isAllowedPushEndpoint(v: string): boolean {
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.port !== "" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  return PUSH_HOSTS.has(host) || PUSH_HOST_SUFFIXES.some((s) => host.endsWith(s));
}
const b64url = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9_-]+={0,2}$/);

/** `PushSubscription.toJSON()` from the browser (push services are always https). */
export const pushSubscriptionInput = z.object({
  endpoint: z.string().max(2048).refine(isAllowedPushEndpoint, vmsg(notifyErrors, "push.unsupported")),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ p256dh: b64url(128), auth: b64url(64) }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInput>;

export const pushUnsubscribeInput = z.object({ endpoint: z.string().min(1).max(2048) });

/**
 * Upsert by endpoint. An endpoint already stored for someone else is reassigned to `userId`: the
 * browser profile is shared (bench device) and only the last person who enabled push gets it.
 */
export function savePushSubscription(db: Db, userId: string, raw: PushSubscriptionInput, now: Date): void {
  const input = pushSubscriptionInput.parse(raw);
  db.insert(pushSubscription)
    .values({
      id: randomUUID(),
      userId,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: pushSubscription.endpoint,
      set: { userId, p256dh: input.keys.p256dh, auth: input.keys.auth, createdAt: now },
    })
    .run();
}

/** Deletes the caller's own subscription for `endpoint`; returns how many rows went. */
export function deletePushSubscription(db: Db, userId: string, endpoint: string): number {
  const res = db
    .delete(pushSubscription)
    .where(and(eq(pushSubscription.endpoint, endpoint), eq(pushSubscription.userId, userId)))
    .run();
  return Number((res as { changes?: number | bigint }).changes ?? 0);
}
