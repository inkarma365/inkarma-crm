import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import type { MailUser } from "@/server/mail/access";
import { publishMailEvent } from "@/server/mail/events";
import { resetFakeImap, setFakeImapServer, type FakeFixture } from "@/server/mail/imap/fake";
import { admin, bySubject, grant, operator, secretsKey, sync, world, type World } from "./mail-sync-kit";

const current = vi.hoisted(() => ({ user: null as unknown, db: null as unknown }));
vi.mock("@/lib/session", () => ({ getSessionUser: async () => current.user as MailUser | null }));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => current.db as Db,
}));

const attachment = (filename: string, mime: string) => ({ filename, mime, text: "<svg onload=alert(1)>" });
const FIXTURE: FakeFixture = {
  folders: [
    {
      path: "INBOX",
      specialUse: "\\Inbox",
      messages: [
        {
          minutesAgo: 5,
          messageId: "<a@cliente.example>",
          from: "Mario <mario@cliente.example>",
          to: ["info@example.com"],
          subject: "Con allegati",
          html: '<p onclick="x()">Ciao</p><img src="https://cdn.example.com/a.png">',
          attachments: [
            attachment("foto.png", "image/png"),
            attachment("pagina.html", "text/html"),
            attachment("disegno.svg", "image/svg+xml"),
            attachment("doc.pdf", "application/pdf"),
          ],
        },
      ],
    },
  ],
};

let w: World;
let accountId: string;
let messageId: string;
let parts: Record<string, string>;

beforeEach(async () => {
  vi.stubEnv("MAIL_IMAP_TRANSPORT", "fake");
  vi.stubEnv("SECRETS_KEY", secretsKey);
  resetFakeImap();
  w = await world();
  const account = w.addAccount("info@example.com", FIXTURE);
  accountId = account.id;
  setFakeImapServer("info@example.com", account.server);
  await sync(w, accountId);
  const message = bySubject(w.db, accountId, "Con allegati");
  messageId = message.id;
  parts = Object.fromEntries(message.attachments.map((a) => [a.filename, a.partId]));
  current.db = w.db;
  current.user = admin;
});

const url = (path: string) => new Request(`https://crm.example.com${path}`);
const params = <T>(value: T) => ({ params: Promise.resolve(value) });

const routes = {
  list: async (query = "") => (await import("@/app/api/posta/messaggi/route")).GET(url(`/api/posta/messaggi${query}`)),
  counts: async () => (await import("@/app/api/posta/messaggi/conteggi/route")).GET(),
  thread: async (id: string) => (await import("@/app/api/posta/messaggi/[id]/route")).GET(url("/"), params({ id })),
  body: async (id: string, query = "") =>
    (await import("@/app/api/posta/messaggi/[id]/corpo/route")).GET(url(`/${query}`), params({ id })),
  eml: async (id: string) => (await import("@/app/api/posta/messaggi/[id]/eml/route")).GET(url("/"), params({ id })),
  headers: async (id: string) => (await import("@/app/api/posta/messaggi/[id]/intestazioni/route")).GET(url("/"), params({ id })),
  file: async (id: string, partId: string, query = "") =>
    (await import("@/app/api/posta/allegati/[messageId]/[partId]/route")).GET(url(`/${query}`), params({ messageId: id, partId })),
  recipients: async (q: string) => (await import("@/app/api/posta/destinatari/route")).GET(url(`/api/posta/destinatari?q=${q}`)),
  events: async (signal: AbortSignal) =>
    (await import("@/app/api/posta/eventi/route")).GET(new Request("https://crm.example.com/api/posta/eventi", { signal })),
};

const everyRoute = () => [
  routes.thread(messageId),
  routes.body(messageId),
  routes.eml(messageId),
  routes.headers(messageId),
  routes.file(messageId, parts["foto.png"]),
];

describe("access", () => {
  it("asks for a session everywhere", async () => {
    current.user = null;
    const all = [...everyRoute(), routes.list(), routes.counts(), routes.recipients("ma"), routes.events(new AbortController().signal)];
    for (const response of await Promise.all(all)) expect(response.status).toBe(401);
  });

  it("answers 404 for the messages of a mailbox the user may not see", async () => {
    current.user = operator;
    for (const response of await Promise.all(everyRoute())) expect(response.status).toBe(404);
    expect((await routes.list(`?casella=${accountId}`)).status).toBe(404);
    expect((await (await routes.list()).json()).items).toEqual([]);
    expect((await (await routes.recipients("mario")).json()).items).toEqual([]);
    grant(w.db, accountId);
    for (const response of await Promise.all(everyRoute())) expect(response.status).toBe(200);
  });
});

describe("JSON routes", () => {
  it("serves list, thread, counts and recipients", async () => {
    const list = await (await routes.list("?vista=arrivo")).json();
    expect(list.items[0]).toMatchObject({ id: messageId, subject: "Con allegati" });
    expect((await routes.list("?vista=inesistente")).status).toBe(400);
    const thread = await (await routes.thread(messageId)).json();
    expect(thread).toMatchObject({ customer: null, customerAddress: "mario@cliente.example" });
    expect(thread.thread.messages[0]).toMatchObject({ id: messageId, hasHtml: true });
    expect((await (await routes.counts()).json()).views.arrivo).toBe(1);
    expect((await (await routes.recipients("mario")).json()).items[0].address).toBe("mario@cliente.example");
    expect((await (await routes.headers(messageId)).json()).headers).toContain("Subject: Con allegati");
  });
});

describe("message body", () => {
  it("is a locked-down document, with remote images only on request", async () => {
    const hidden = await routes.body(messageId, "?immagini=0");
    expect(hidden.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(hidden.headers.get("content-security-policy")).toBe(
      "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
    );
    expect(hidden.headers.get("x-content-type-options")).toBe("nosniff");
    expect(hidden.headers.get("referrer-policy")).toBe("no-referrer");
    expect(hidden.headers.get("cache-control")).toBe("private, no-store");
    expect(hidden.headers.get("x-immagini-bloccate")).toBe("1");
    const html = await hidden.text();
    expect(html).not.toMatch(/onclick|cdn\.example\.com/);

    const shown = await routes.body(messageId, "?immagini=1");
    expect(shown.headers.get("content-security-policy")).toContain("img-src 'self' data: https:");
    expect(await shown.text()).toContain("https://cdn.example.com/a.png");
  });
});

describe("downloads", () => {
  it("shows only images and PDF inline, and only when asked", async () => {
    const disposition = async (name: string, query = "") => {
      const response = await routes.file(messageId, parts[name], query);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      await response.arrayBuffer();
      return [response.headers.get("content-disposition")!.split(";")[0], response.headers.get("content-type")];
    };
    expect(await disposition("foto.png")).toEqual(["attachment", "image/png"]);
    expect(await disposition("foto.png", "?inline=1")).toEqual(["inline", "image/png"]);
    expect(await disposition("doc.pdf", "?inline=1")).toEqual(["inline", "application/pdf"]);
    expect(await disposition("pagina.html", "?inline=1")).toEqual(["attachment", "application/octet-stream"]);
    expect(await disposition("disegno.svg", "?inline=1")).toEqual(["attachment", "application/octet-stream"]);
  });

  it("refuses parts that are not attachments and streams the .eml", async () => {
    expect((await routes.file(messageId, "99")).status).toBe(404);
    const eml = await routes.eml(messageId);
    expect(eml.headers.get("content-type")).toBe("message/rfc822");
    expect(eml.headers.get("content-disposition")).toMatch(/^attachment; filename="con allegati\.eml"/);
    expect(await eml.text()).toContain("Subject: Con allegati");
  });

  it("answers 502 in Italian when the mail server fails", async () => {
    w.servers.get("info@example.com")!.failure = new (await import("@/server/mail/imap/types")).ImapError("unreachable");
    const response = await routes.file(messageId, parts["foto.png"]);
    expect(response.status).toBe(502);
    expect((await response.json()).error).toMatch(/server/i);
  });
});

describe("events", () => {
  it("sends only the events of the user's mailboxes", async () => {
    const other = w.addAccount("altra@example.com").id;
    grant(w.db, accountId);
    current.user = operator;
    const controller = new AbortController();
    const response = await routes.events(controller.signal);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("x-accel-buffering")).toBe("no");

    publishMailEvent({ type: "message:new", accountId: other, ids: ["segreto"] });
    publishMailEvent({ type: "message:new", accountId, ids: ["mio"] });
    controller.abort();
    publishMailEvent({ type: "message:new", accountId, ids: ["dopo"] });

    const text = await response.text();
    expect(text).toContain(`data: {"type":"message:new","accountId":"${accountId}","ids":["mio"]}`);
    expect(text).not.toMatch(/segreto|dopo/);
  });
});
