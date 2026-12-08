import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { isPublicPath } from "@/lib/public-paths";
import type { MailUser } from "@/server/mail/access";
import { createTicket } from "@/server/tickets/core";
import { ticketUploadPath } from "@/server/tickets/files";
import { admin, emailInput, NOW, op1, outsider, ticketDb } from "./tickets-kit";

const current = vi.hoisted(() => ({ user: null as unknown, db: null as unknown }));
vi.mock("@/lib/session", () => ({ getSessionUser: async () => current.user as MailUser | null }));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => current.db as Db,
}));

const root = mkdtempSync(path.join(os.tmpdir(), "crm-ticket-route-"));
const saved = process.env.DATA_DIR;
process.env.DATA_DIR = root;
afterAll(() => {
  if (saved === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = saved;
  rmSync(root, { recursive: true, force: true });
});

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const files = {
  png: { id: randomUUID(), filename: "foto è.png", mime: "image/png", size: PNG.length },
  pdf: { id: randomUUID(), filename: "preventivo.pdf", mime: "application/pdf", size: 5 },
  svg: { id: randomUUID(), filename: "disegno.svg", mime: "image/svg+xml", size: 24 },
  gone: { id: randomUUID(), filename: "perso.png", mime: "image/png", size: 3 },
};
let ticketId: string;
let otherId: string;

beforeEach(async () => {
  const db = ticketDb();
  current.db = db;
  current.user = op1;
  ticketId = createTicket(db, { ...emailInput, attachments: Object.values(files) }, { now: NOW }).ticket.id;
  otherId = createTicket(db, { ...emailInput, subject: "Un'altra richiesta" }, { now: NOW }).ticket.id;
  await mkdir(path.dirname(ticketUploadPath(ticketId, files.png.id)), { recursive: true });
  await writeFile(ticketUploadPath(ticketId, files.png.id), PNG);
  await writeFile(ticketUploadPath(ticketId, files.pdf.id), "%PDF-");
  await writeFile(ticketUploadPath(ticketId, files.svg.id), '<svg onload="alert(1)"></svg>');
  // a stray file of the same name under another ticket is never served for this one
  await mkdir(path.dirname(ticketUploadPath(otherId, files.png.id)), { recursive: true });
  await writeFile(ticketUploadPath(otherId, files.png.id), "stray");
});

const get = async (t: string, f: string, query = "") => {
  const { GET } = await import("@/app/api/assistenza/allegati/[ticketId]/[fileId]/route");
  return GET(new Request(`https://crm.example.com/api/assistenza/allegati/${t}/${f}${query}`), { params: Promise.resolve({ ticketId: t, fileId: f }) });
};

// the first test loads the whole route module graph: slow when the whole suite runs in parallel
vi.setConfig({ testTimeout: 30_000 });

describe("GET /api/assistenza/allegati/[ticketId]/[fileId]", () => {
  it("answers 401 without a session and 403 without access to the support mailbox", async () => {
    current.user = null;
    expect((await get(ticketId, files.png.id)).status).toBe(401);
    current.user = outsider;
    const res = await get(ticketId, files.png.id);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("foto");
  });
  it("sends a download with the exact security headers", async () => {
    const res = await get(ticketId, files.png.id);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      "content-type": "image/png",
      "content-length": String(PNG.length),
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    });
    const disposition = res.headers.get("content-disposition")!;
    expect(disposition).toMatch(/^attachment; filename="foto _\.png"; filename\*=UTF-8''foto%20%C3%A8\.png$/);
  });
  it("shows raster images and PDFs inline only on request", async () => {
    expect((await get(ticketId, files.png.id, "?inline=1")).headers.get("content-disposition")).toMatch(/^inline;/);
    expect((await get(ticketId, files.pdf.id, "?inline=1")).headers.get("content-disposition")).toMatch(/^inline;/);
    expect((await get(ticketId, files.pdf.id, "?inline=0")).headers.get("content-disposition")).toMatch(/^attachment;/);
    expect((await get(ticketId, files.pdf.id)).headers.get("content-disposition")).toMatch(/^attachment;/);
  });
  it("never lets a browser run an SVG or anything unknown", async () => {
    const res = await get(ticketId, files.svg.id, "?inline=1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
  it("answers 404 for a file that is not listed in a message of that ticket", async () => {
    // the id of a real file of another ticket, a made-up id, a listed file missing on disk
    expect((await get(otherId, files.png.id)).status).toBe(404);
    expect((await get(ticketId, randomUUID())).status).toBe(404);
    expect((await get(ticketId, files.gone.id)).status).toBe(404);
    expect((await get(randomUUID(), files.png.id)).status).toBe(404);
    expect(await (await get(otherId, files.png.id)).text()).not.toContain("stray");
  });
  it("answers 404 for ids that are not UUIDs, before touching the disk", async () => {
    for (const bad of ["..", "../etc/passwd", "T-1000", "a b", "%2e%2e", ticketId.toUpperCase() + "x"]) {
      expect((await get(bad, files.png.id)).status).toBe(404);
      expect((await get(ticketId, bad)).status).toBe(404);
    }
  });
  it("serves administrators too, and an upload id in capitals", async () => {
    current.user = admin;
    expect((await get(ticketId, files.png.id.toUpperCase())).status).toBe(200);
  });
  it("is not a public path: the proxy sends a visitor without a session to the login", () => {
    expect(isPublicPath(`/api/assistenza/allegati/${randomUUID()}/${randomUUID()}`)).toBe(false);
    expect(isPublicPath("/api/assistenza/conteggio")).toBe(false);
  });
});

describe("GET /api/assistenza/conteggio", () => {
  it("returns the badge for staff, 0 for others, 401 without a session", async () => {
    const { GET } = await import("@/app/api/assistenza/conteggio/route");
    expect(await (await GET()).json()).toEqual({ badge: 2 });
    current.user = outsider;
    expect(await (await GET()).json()).toEqual({ badge: 0 });
    current.user = null;
    expect((await GET()).status).toBe(401);
  });
});
