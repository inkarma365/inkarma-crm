import type { Deps, Mailer, NotifyPayload } from "@/server/deps";

type SentMail = Parameters<Mailer["send"]>[0];

/** A recorded notification with its Italian text always readable as `title` / `body`. */
export type RecordedNotify = Omit<NotifyPayload, "title" | "body"> & { title: string; body: string };

/**
 * Test dependencies. `now` is fixed at 2026-12-02T09:00:00Z; the mailer and
 * notify record every call into `sent` / `notified`.
 * Usage: `const { deps, sent, notified } = testDeps({ baseUrl: "..." })`.
 */
export function testDeps(overrides: Partial<Deps> = {}): {
  deps: Deps;
  sent: SentMail[];
  notified: RecordedNotify[];
} {
  const sent: SentMail[] = [];
  const notified: RecordedNotify[] = [];
  const now = overrides.now ?? (() => new Date("2026-12-02T09:00:00Z"));
  const deps: Deps = {
    now,
    mailer: {
      async send(msg) {
        sent.push(msg);
      },
    },
    notify: async (p) => {
      const text = p.text ? p.text("it") : { title: p.title, body: p.body };
      const recorded = { ...p, title: text.title, body: text.body };
      delete recorded.text; // existing tests compare the recorded payload as a whole
      notified.push(recorded);
    },
    baseUrl: "http://localhost:3000",
    places: null,
    ...overrides,
  };
  return { deps, sent, notified };
}
