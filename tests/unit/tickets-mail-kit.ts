/** Shared setup of the Assistenza tests that need mail: an INBOX in the support mailbox and scripted deps. */
import { randomUUID } from "node:crypto";
import type { Db } from "@/db/client";
import { mailFolder, mailMessage, pushSubscription } from "@/db/schema";
import type { AiDeps } from "@/server/ai/deps";
import type { LlmPort } from "@/server/ai/openrouter";
import type { PushMessage } from "@/server/push";
import { NOW } from "./tickets-kit";

export const MIN = 60_000;
export const DAY = 86_400_000;
/** «Now» of the intake tests: ten minutes after the intake was switched on. */
export const T0 = new Date(NOW.getTime() + 10 * MIN);
export const at = (ms: number) => new Date(NOW.getTime() + ms);

/** An INBOX folder in the support mailbox, and a way to drop messages in it. */
export function supportInbox(db: Db) {
  const folders: Record<string, string> = {};
  for (const [use, name] of [["inbox", "INBOX"], ["sent", "Sent"]] as const) {
    const id = randomUUID();
    db.insert(mailFolder).values({ id, accountId: "sup", path: name, name, specialUse: use, uidValidity: 1 }).run();
    folders[use] = id;
  }
  let uid = 0;
  const mail = (extra: Partial<typeof mailMessage.$inferInsert> & { folder?: "inbox" | "sent" } = {}): string => {
    const { folder = "inbox", ...values } = extra;
    const id = randomUUID();
    uid++;
    db.insert(mailMessage)
      .values({
        id,
        accountId: "sup",
        folderId: folders[folder],
        uid,
        uidValidity: 1,
        threadId: `thread-${uid}`,
        messageId: `<c${uid}@cliente.example>`,
        subject: "Il sito non si apre",
        fromName: "Mario Rossi",
        fromAddress: "cliente@example.com",
        to: [{ name: "", address: "supporto@example.com" }],
        date: at(MIN),
        receivedAt: at(MIN),
        bodyText: "Da stamattina il sito mostra un errore.",
        bodyState: "testo",
        createdAt: at(MIN),
        ...values,
      })
      .run();
    return id;
  };
  return { folders, mail };
}

/** Deps that record every push; `llm` as given (null = assistant off). */
export function ticketDeps(llm: LlmPort | null = null, now: Date = T0, extra: Partial<AiDeps> = {}) {
  const pushed: PushMessage[] = [];
  const deps: AiDeps = {
    now: () => now,
    llm,
    sendPush: async (_s, m) => {
      pushed.push(m);
      return "ok";
    },
    ...extra,
  };
  return { deps, pushed };
}

/** Push subscriptions for the given users, so that `notifyTicket` has somebody to reach. */
export function subscribe(db: Db, ids: string[]) {
  for (const id of ids) {
    db.insert(pushSubscription).values({ id: `s-${id}`, userId: id, endpoint: `https://push.example.com/${id}`, p256dh: "p", auth: "a", createdAt: NOW }).run();
  }
}
