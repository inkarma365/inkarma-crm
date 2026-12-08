import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import type { MailUser } from "@/server/mail/access";
import { operator, setup } from "./mail-drafts-kit";

const current = vi.hoisted(() => ({ db: null as unknown, user: null as unknown }));
vi.mock("@/lib/session", () => ({ getSessionUser: async () => current.user as MailUser | null }));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => current.db as Db,
}));
vi.mock("@/server/deps", async (original) => ({
  ...(await original<typeof import("@/server/deps")>()),
  getDeps: () => ({ now: () => new Date("2026-12-02T09:00:00Z") }),
}));

const { POST } = await import("@/app/api/posta/bozze/genera/route");

const call = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://localhost:3000/api/posta/bozze/genera", {
      method: "POST",
      headers: { "content-type": "application/json", host: "localhost:3000", ...headers },
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/posta/bozze/genera", () => {
  beforeAll(() => {
    vi.stubEnv("OPENROUTER_TRANSPORT", "fake");
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("checks origin, session, body and mailbox access before streaming", async () => {
    const { db, support, message } = setup();
    current.db = db;
    const mine = { messageId: message(), kind: "risposta" };
    current.user = null;
    expect((await call(mine)).status).toBe(401);
    current.user = operator;
    expect((await call(mine, { origin: "https://altrove.example" })).status).toBe(403);
    expect((await call({ kind: "risposta" })).status).toBe(400);
    const foreign = await call({ messageId: message({ accountId: support }), kind: "risposta" });
    expect(foreign.status).toBe(404);
    expect((await foreign.json()).error).toMatch(/non trovat/);
  });

  it("streams steps, text and the saved draft as events", async () => {
    const { db, message } = setup();
    current.db = db;
    current.user = operator;
    const res = await call({ messageId: message(), kind: "risposta", instructions: "Proponi lunedì" });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    const events = (await res.text())
      .split("\n\n")
      .filter((block) => block.startsWith("event: "))
      .map((block) => {
        const [name, data] = block.split("\n");
        return { name: name.slice(7), data: JSON.parse(data.slice(6)) as { type: string; text?: string; body?: string } };
      });
    expect(events.every((e) => e.name === e.data.type)).toBe(true);
    expect(events[0].name).toBe("step");
    expect(events.at(-1)?.name).toBe("done");
    expect(events.map((e) => (e.name === "delta" ? e.data.text : "")).join("")).toBe(events.at(-1)?.data.body);
  });
});
