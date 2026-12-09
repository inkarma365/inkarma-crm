import { SENT } from "../helpers/deps";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { pushSubscription, user } from "@/db/schema";
import { notify, type NotifyDeps } from "@/server/notify";
import type { PushMessage, PushResult, PushTarget } from "@/server/push";
import type { Mailer } from "@/server/deps";
import { createTestDb } from "../helpers/db";

type Sent = Parameters<Mailer["send"]>[0];

let db: Db;

function addUser(id: string, extra: Partial<typeof user.$inferInsert> = {}) {
  db.insert(user).values({ id, name: id, email: `${id}@x.it`, role: "user", ...extra }).run();
}

function addSub(userId: string, endpoint: string) {
  db.insert(pushSubscription)
    .values({ id: endpoint, userId, endpoint, p256dh: "p", auth: "a", createdAt: new Date() })
    .run();
}

/** Fake deps: `results` maps endpoint → result (default "ok"); a function result throws. */
function fakeDeps(results: Record<string, PushResult | (() => never)> = {}) {
  const pushes: { sub: PushTarget; payload: PushMessage }[] = [];
  const mails: Sent[] = [];
  const deps: NotifyDeps = {
    async sendPush(sub, payload) {
      pushes.push({ sub, payload });
      const r = results[sub.endpoint] ?? "ok";
      if (typeof r === "function") return r();
      return r;
    },
    mailer: {
      async send(m) {
        mails.push(m);
        return SENT;
      },
    },
    baseUrl: "https://crm.example.it",
  };
  return { deps, pushes, mails };
}

const payload = { userIds: ["u1"], title: "Nuovo progetto WEB-2026-0001", body: "Sito vetrina · Mario Rossi", url: "/progetti/j1" };

beforeEach(() => {
  db = createTestDb();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("notify", () => {
  it("a user with 2 subscriptions gets 2 pushes and 1 email", async () => {
    addUser("u1");
    addSub("u1", "https://push.example/a");
    addSub("u1", "https://push.example/b");
    const { deps, pushes, mails } = fakeDeps();
    await notify(db, payload, deps);
    expect(pushes.map((p) => p.sub.endpoint).sort()).toEqual(["https://push.example/a", "https://push.example/b"]);
    expect(pushes[0].payload).toEqual({ title: payload.title, body: payload.body, url: payload.url, tag: payload.url });
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe("u1@x.it");
    expect(mails[0].subject).toBe(payload.title);
    expect(mails[0].text).toContain("Sito vetrina · Mario Rossi");
    expect(mails[0].text).toContain("https://crm.example.it/progetti/j1");
    expect(mails[0].html).toContain("Apri nel CRM");
    expect(mails[0].html).toContain('href="https://crm.example.it/progetti/j1"');
    expect(mails[0].text).toContain("Notifica automatica del CRM inKarma");
  });

  it("an explicit tag replaces the url as push tag", async () => {
    addUser("u1");
    addSub("u1", "https://push.example/a");
    const { deps, pushes } = fakeDeps();
    await notify(db, { ...payload, url: "/", tag: "task-t1" }, deps);
    expect(pushes[0].payload).toMatchObject({ url: "/", tag: "task-t1" });
  });

  it("notifyPush=false → no push (email still sent)", async () => {
    addUser("u1", { notifyPush: false });
    addSub("u1", "https://push.example/a");
    const { deps, pushes, mails } = fakeDeps();
    await notify(db, payload, deps);
    expect(pushes).toHaveLength(0);
    expect(mails).toHaveLength(1);
  });

  it("notifyEmail=false → no email (push still sent)", async () => {
    addUser("u1", { notifyEmail: false });
    addSub("u1", "https://push.example/a");
    const { deps, pushes, mails } = fakeDeps();
    await notify(db, payload, deps);
    expect(pushes).toHaveLength(1);
    expect(mails).toHaveLength(0);
  });

  it("channels.email=false → push only, even for a user with notifyEmail", async () => {
    addUser("u1");
    addSub("u1", "https://push.example/a");
    const { deps, pushes, mails } = fakeDeps();
    await notify(db, { ...payload, channels: { email: false } }, deps);
    expect(pushes).toHaveLength(1);
    expect(mails).toHaveLength(0);
  });

  it("channels.push=false → email only; an empty channels object keeps both", async () => {
    addUser("u1");
    addSub("u1", "https://push.example/a");
    const a = fakeDeps();
    await notify(db, { ...payload, channels: { push: false } }, a.deps);
    expect(a.pushes).toHaveLength(0);
    expect(a.mails).toHaveLength(1);
    const b = fakeDeps();
    await notify(db, { ...payload, channels: {} }, b.deps);
    expect(b.pushes).toHaveLength(1);
    expect(b.mails).toHaveLength(1);
  });

  it("a gone subscription is deleted, the others are kept", async () => {
    addUser("u1");
    addSub("u1", "https://push.example/gone");
    addSub("u1", "https://push.example/ok");
    addSub("u1", "https://push.example/err");
    const { deps } = fakeDeps({ "https://push.example/gone": "gone", "https://push.example/err": "error" });
    await notify(db, payload, deps);
    const left = db.select().from(pushSubscription).all().map((s) => s.endpoint).sort();
    expect(left).toEqual(["https://push.example/err", "https://push.example/ok"]);
  });

  it("sendPush throwing does not stop the emails", async () => {
    addUser("u1");
    addUser("u2");
    addSub("u1", "https://push.example/boom");
    const { deps, mails } = fakeDeps({
      "https://push.example/boom": () => {
        throw new Error("network down");
      },
    });
    await expect(notify(db, { ...payload, userIds: ["u1", "u2"] }, deps)).resolves.toBeUndefined();
    expect(mails.map((m) => m.to).sort()).toEqual(["u1@x.it", "u2@x.it"]);
    expect(db.select().from(pushSubscription).all()).toHaveLength(1); // an error is not "gone"
  });

  it("a deactivated (banned) user is skipped", async () => {
    addUser("u1", { banned: true });
    addUser("u2");
    addSub("u1", "https://push.example/a");
    const { deps, pushes, mails } = fakeDeps();
    await notify(db, { ...payload, userIds: ["u1", "u2"] }, deps);
    expect(pushes).toHaveLength(0);
    expect(mails.map((m) => m.to)).toEqual(["u2@x.it"]);
  });

  it("a failing mailer (production without SMTP) is swallowed and logged", async () => {
    addUser("u1");
    addSub("u1", "https://push.example/a");
    const { deps, pushes } = fakeDeps();
    deps.mailer = {
      async send() {
        throw new Error("Email non configurata sul server (manca SMTP_HOST)");
      },
    };
    await expect(notify(db, payload, deps)).resolves.toBeUndefined();
    expect(pushes).toHaveLength(1);
    expect(console.error).toHaveBeenCalled();
  });

  it("never throws, even when the database fails", async () => {
    const { deps } = fakeDeps();
    const broken = { select: () => { throw new Error("db closed"); } } as unknown as Db;
    await expect(notify(broken, payload, deps)).resolves.toBeUndefined();
  });

  it("each user is notified once even when listed twice; unknown ids are ignored", async () => {
    addUser("u1");
    addSub("u1", "https://push.example/a");
    const { deps, pushes, mails } = fakeDeps();
    await notify(db, { ...payload, userIds: ["u1", "u1", "ghost"] }, deps);
    expect(pushes).toHaveLength(1);
    expect(mails).toHaveLength(1);
  });

  it("passes the optional badge count through to the push payload", async () => {
    addUser("u1");
    addSub("u1", "https://push.example/a");
    const { deps, pushes } = fakeDeps();
    await notify(db, { ...payload, badge: 3 }, deps);
    expect(pushes[0].payload.badge).toBe(3);
  });

  it("only links to app paths: an absolute url falls back to the home page", async () => {
    addUser("u1");
    const { deps, mails } = fakeDeps();
    await notify(db, { ...payload, url: "https://evil.example/x" }, deps);
    expect(mails[0].text).not.toContain("evil.example");
    expect(mails[0].text).toContain("https://crm.example.it/");
  });

  it("renders the text once per recipient language (it + hr) and keeps legacy payloads Italian", async () => {
    addUser("u1");
    addUser("u2", { locale: "hr" });
    addSub("u1", "https://push.example/it");
    addSub("u2", "https://push.example/hr");
    const { deps, pushes, mails } = fakeDeps();
    const calls: string[] = [];
    await notify(
      db,
      {
        userIds: ["u1", "u2"],
        url: "/progetti/j1",
        text: (locale) => {
          calls.push(locale);
          return locale === "hr" ? { title: "Novi projekt", body: "Pojedinosti" } : { title: "Nuovo progetto", body: "Dettagli" };
        },
      },
      deps,
    );
    expect([...calls].sort()).toEqual(["hr", "it"]);
    const byEndpoint = Object.fromEntries(pushes.map((p) => [p.sub.endpoint, p.payload.title]));
    expect(byEndpoint).toEqual({ "https://push.example/it": "Nuovo progetto", "https://push.example/hr": "Novi projekt" });
    const bySubject = Object.fromEntries(mails.map((m) => [m.to, m]));
    expect(bySubject["u1@x.it"].subject).toBe("Nuovo progetto");
    expect(bySubject["u1@x.it"].text).toContain("Apri nel CRM");
    expect(bySubject["u2@x.it"].subject).toBe("Novi projekt");
    expect(bySubject["u2@x.it"].text).toContain("Otvori u CRM-u");
    expect(bySubject["u2@x.it"].text).toContain("https://crm.example.it/profilo");

    pushes.length = 0;
    await notify(db, { ...payload, userIds: ["u2"] }, deps);
    expect(pushes[0].payload.title).toBe(payload.title); // legacy: Italian to everyone
  });
});
