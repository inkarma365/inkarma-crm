import type { Deps, Mailer, NotifyPayload, SendResult } from "@/server/deps";

type SentMail = Parameters<Mailer["send"]>[0];

/** What a fake mailer answers. */
export const SENT: SendResult = { messageId: null, accepted: [], rejected: [], transport: "outbox", logId: null };

/**
 * Test dependencies. `now` is fixed at 2026-12-02T09:00:00Z; the mailer and
 * notify record every call into `sent` / `notified`.
 * Usage: `const { deps, sent, notified } = testDeps({ baseUrl: "..." })`.
 */
export function testDeps(overrides: Partial<Deps> = {}): {
  deps: Deps;
  sent: SentMail[];
  notified: NotifyPayload[];
} {
  const sent: SentMail[] = [];
  const notified: NotifyPayload[] = [];
  const now = overrides.now ?? (() => new Date("2026-12-02T09:00:00Z"));
  const deps: Deps = {
    now,
    mailer: {
      async send(msg) {
        sent.push(msg);
        return { ...SENT, accepted: [msg.to] };
      },
    },
    notify: async (p) => {
      notified.push(p);
    },
    baseUrl: "http://localhost:3000",
    places: null,
    ...overrides,
  };
  return { deps, sent, notified };
}
