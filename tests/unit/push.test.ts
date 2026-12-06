import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { pushSubscription, user } from "@/db/schema";
import { getNotificationPrefs, updateNotificationPrefs } from "@/server/profile";
import {
  deletePushSubscription,
  isAllowedPushEndpoint,
  pushResultForError,
  pushResultForStatus,
  pushSubscriptionInput,
  savePushSubscription,
  sendPush,
  vapidConfig,
} from "@/server/push";
import { createTestDb } from "../helpers/db";

let db: Db;
const now = new Date("2026-12-02T09:00:00Z");

beforeEach(() => {
  db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  db.insert(user).values({ id: "u2", name: "Bruno", email: "bruno@x.it", role: "user" }).run();
});

const sub = (endpoint = "https://fcm.googleapis.com/fcm/send/abc") => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
});

describe("pushResultForStatus", () => {
  it.each([
    [201, "ok"],
    [200, "ok"],
    [404, "gone"],
    [410, "gone"],
    [400, "error"],
    [413, "error"],
    [429, "error"],
    [500, "error"],
    [undefined, "error"],
  ] as const)("%s → %s", (code, expected) => expect(pushResultForStatus(code)).toBe(expected));
});

describe("pushResultForError (rejected sends)", () => {
  it("404/410 → gone", () => {
    expect(pushResultForError(404, "")).toBe("gone");
    expect(pushResultForError(410, "push subscription has unsubscribed or expired")).toBe("gone");
  });
  it("a VAPID key mismatch (server keys rotated) → gone", () => {
    expect(
      pushResultForError(
        403,
        "the key in the authorization header does not correspond to the sender ID used to subscribe this user. Please ensure you use the correct sender ID and server key from the Firebase console.",
      ),
    ).toBe("gone");
    expect(
      pushResultForError(403, "The VAPID credentials in the authorization header do not correspond to the credentials used to create the subscriptions."),
    ).toBe("gone");
    expect(pushResultForError(403, '{"reason":"VapidPkHashMismatch"}')).toBe("gone");
    expect(pushResultForError(400, "VAPID public key mismatch")).toBe("gone");
  });
  it("other rejections stay errors (a bad server config must not wipe every subscription)", () => {
    expect(pushResultForError(403, '{"reason":"BadJwtToken"}')).toBe("error");
    expect(pushResultForError(400, "UnauthorizedRegistration")).toBe("error");
    expect(pushResultForError(429, "")).toBe("error");
    expect(pushResultForError(500, "mismatch")).toBe("error");
    expect(pushResultForError(undefined, "")).toBe("error");
  });
});

describe("isAllowedPushEndpoint (only real push services: no SSRF)", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc:def",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
    "https://web.push.apple.com/QGhkd",
    "https://api.push.apple.com/3/device/x",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
    "https://fcm.googleapis.com:443/fcm/send/abc",
  ])("accepts %s", (u) => expect(isAllowedPushEndpoint(u)).toBe(true));
  it.each([
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://127.0.0.1:8443/x",
    "https://localhost/x",
    "https://10.0.0.5/x",
    "https://[::1]/x",
    "https://evil.example/x",
    "https://fcm.googleapis.com.evil.example/x",
    "https://evilnotify.windows.com/x",
    "https://fcm.googleapis.com:8443/x",
    "https://user:pw@fcm.googleapis.com/x",
    "not a url",
  ])("rejects %s", (u) => expect(isAllowedPushEndpoint(u)).toBe(false));
});

describe("vapidConfig", () => {
  const keys = { VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv" };
  it("is null without both keys (push disabled)", () => {
    expect(vapidConfig({}, "info@x.it")).toBeNull();
    expect(vapidConfig({ VAPID_PUBLIC_KEY: "pub" }, "info@x.it")).toBeNull();
    expect(vapidConfig({ VAPID_PRIVATE_KEY: "priv" }, "info@x.it")).toBeNull();
  });
  it("uses mailto: + the company email as subject", () => {
    expect(vapidConfig(keys, "cliente@example.com")).toEqual({
      subject: "mailto:cliente@example.com",
      publicKey: "pub",
      privateKey: "priv",
    });
  });
  it("falls back to NEXT_PUBLIC_VAPID_PUBLIC_KEY for the public key", () => {
    expect(vapidConfig({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "pub2", VAPID_PRIVATE_KEY: "priv" }, "a@b.it")?.publicKey).toBe("pub2");
  });
  it("without a company email falls back to the https PUBLIC_BASE_URL as subject", () => {
    expect(vapidConfig({ ...keys, PUBLIC_BASE_URL: "https://crm.example.com/" }, " ")?.subject).toBe("https://crm.example.com");
  });
  it("is null when there is no email and no https base URL (no valid subject)", () => {
    expect(vapidConfig(keys, " ")).toBeNull();
    expect(vapidConfig({ ...keys, PUBLIC_BASE_URL: "http://localhost:3000" }, "")).toBeNull();
  });
});

describe("sendPush", () => {
  it("returns 'error' with one log line when VAPID keys are missing", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await sendPush(
      { endpoint: "https://push.example/a", p256dh: "p", auth: "a" },
      { title: "t", body: "b", url: "/" },
      { env: {}, companyEmail: "info@x.it" },
    );
    expect(r).toBe("error");
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});

describe("pushSubscriptionInput", () => {
  it("accepts a browser PushSubscription JSON", () => {
    expect(pushSubscriptionInput.safeParse(sub()).success).toBe(true);
  });
  it.each([
    ["http endpoint", { ...sub("http://fcm.googleapis.com/fcm/send/a") }],
    ["not a url", { ...sub("nope") }],
    ["too long endpoint", { ...sub(`https://fcm.googleapis.com/fcm/send/${"a".repeat(2100)}`) }],
    ["missing keys", { endpoint: "https://fcm.googleapis.com/fcm/send/a" }],
    ["missing auth", { endpoint: "https://fcm.googleapis.com/fcm/send/a", keys: { p256dh: "x".repeat(20) } }],
    ["huge key", { endpoint: "https://fcm.googleapis.com/fcm/send/a", keys: { p256dh: "x".repeat(500), auth: "abc" } }],
    ["non base64url key", { endpoint: "https://fcm.googleapis.com/fcm/send/a", keys: { p256dh: "<script>", auth: "abc" } }],
    ["not a push service", { ...sub("https://127.0.0.1:8443/x") }],
  ])("rejects %s", (_name, value) => expect(pushSubscriptionInput.safeParse(value).success).toBe(false));
});

describe("savePushSubscription / deletePushSubscription", () => {
  it("upserts by endpoint and updates the keys", () => {
    savePushSubscription(db, "u1", sub(), now);
    savePushSubscription(db, "u1", { ...sub(), keys: { p256dh: "NEWKEY", auth: "NEWAUTH" } }, now);
    const rows = db.select().from(pushSubscription).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: "u1", p256dh: "NEWKEY", auth: "NEWAUTH" });
  });

  it("reassigns an endpoint to the current user (shared device)", () => {
    savePushSubscription(db, "u1", sub(), now);
    savePushSubscription(db, "u2", sub(), now);
    const rows = db.select().from(pushSubscription).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe("u2");
  });

  it("deletes only the caller's own subscription", () => {
    savePushSubscription(db, "u1", sub(), now);
    expect(deletePushSubscription(db, "u2", sub().endpoint)).toBe(0);
    expect(db.select().from(pushSubscription).all()).toHaveLength(1);
    expect(deletePushSubscription(db, "u1", sub().endpoint)).toBe(1);
    expect(db.select().from(pushSubscription).all()).toHaveLength(0);
  });
});

describe("notification preferences", () => {
  it("default to both on and can be changed one at a time", () => {
    expect(getNotificationPrefs(db, "u1")).toEqual({ notifyPush: true, notifyEmail: true });
    updateNotificationPrefs(db, "u1", { notifyEmail: false });
    expect(getNotificationPrefs(db, "u1")).toEqual({ notifyPush: true, notifyEmail: false });
    updateNotificationPrefs(db, "u1", { notifyPush: false });
    expect(getNotificationPrefs(db, "u1")).toEqual({ notifyPush: false, notifyEmail: false });
    expect(getNotificationPrefs(db, "u2")).toEqual({ notifyPush: true, notifyEmail: true });
  });
});
