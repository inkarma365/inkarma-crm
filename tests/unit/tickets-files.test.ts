import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { ticketMessage } from "@/db/schema";
import {
  deleteTicketUploads,
  isUploadId,
  moveTicketUploads,
  ticketUploadPath,
  ticketUploadsDir,
  ticketUploadsTotalBytes,
} from "@/server/tickets/files";
import { createTicket, addCustomerMessage } from "@/server/tickets/core";
import { emailInput, NOW, ticketDb } from "./tickets-kit";

const root = mkdtempSync(path.join(os.tmpdir(), "crm-ticket-files-"));
const saved = process.env.DATA_DIR;
beforeEach(() => {
  process.env.DATA_DIR = root;
});
afterEach(() => {
  if (saved === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = saved;
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("ticket upload paths", () => {
  it("lives under DATA_DIR/ticket-uploads/<ticketId>/<fileId>", () => {
    const t = randomUUID();
    const f = randomUUID();
    expect(ticketUploadsDir(t)).toBe(path.join(root, "ticket-uploads", t));
    expect(ticketUploadPath(t, f)).toBe(path.join(root, "ticket-uploads", t, f));
  });
  it("refuses anything that is not a UUID before touching the disk", async () => {
    const ok = randomUUID();
    for (const bad of ["", "..", "../x", "a/b", "a\\b", ok + "/..", "x".repeat(36), ok.toUpperCase() + "0"]) {
      expect(isUploadId(bad)).toBe(false);
      expect(() => ticketUploadsDir(bad)).toThrow("invalid ticket id");
      expect(() => ticketUploadPath(ok, bad)).toThrow("invalid file id");
    }
    await expect(deleteTicketUploads("..")).rejects.toThrow();
    await expect(moveTicketUploads(ok, randomUUID(), ["../etc/passwd"])).rejects.toThrow();
  });
});

describe("ticket upload files", () => {
  it("deletes a ticket's folder, and a missing one is fine", async () => {
    const t = randomUUID();
    await mkdir(ticketUploadsDir(t), { recursive: true });
    await writeFile(ticketUploadPath(t, randomUUID()), "x");
    await deleteTicketUploads(t);
    expect(existsSync(ticketUploadsDir(t))).toBe(false);
    await expect(deleteTicketUploads(randomUUID())).resolves.toBeUndefined();
  });
  it("moves files to another ticket, skipping missing ones", async () => {
    const from = randomUUID();
    const to = randomUUID();
    const [a, b, missing] = [randomUUID(), randomUUID(), randomUUID()];
    await mkdir(ticketUploadsDir(from), { recursive: true });
    await writeFile(ticketUploadPath(from, a), "A");
    await writeFile(ticketUploadPath(from, b), "B");
    expect(await moveTicketUploads(from, to, [a, missing, b])).toEqual([a, b]);
    expect(existsSync(ticketUploadPath(from, a))).toBe(false);
    expect(existsSync(ticketUploadPath(to, a))).toBe(true);
    expect(await moveTicketUploads(from, to, [])).toEqual([]);
    expect(await moveTicketUploads(from, from, [a])).toEqual([]);
  });
  it("sums the sizes stored in the messages", () => {
    const db = ticketDb();
    expect(ticketUploadsTotalBytes(db)).toBe(0);
    const a = createTicket(db, emailInput, { now: NOW }).ticket;
    const up = (size: number) => ({ id: randomUUID(), filename: "a.png", mime: "image/png", size });
    addCustomerMessage(db, a.id, { body: "uno", source: "web", attachments: [up(1000), up(2500)] }, { now: NOW });
    addCustomerMessage(db, a.id, { body: "due", source: "web", attachments: [up(40)] }, { now: NOW });
    addCustomerMessage(db, a.id, { body: "tre", source: "web" }, { now: NOW });
    expect(ticketUploadsTotalBytes(db)).toBe(3540);
    db.delete(ticketMessage).run();
    expect(ticketUploadsTotalBytes(db)).toBe(0);
  });
});
