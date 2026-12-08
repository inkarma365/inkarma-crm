import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ticketMessage } from "@/db/schema";
import { TICKET_LIMITS as L } from "@/domain/tickets/types";
import { createTicket } from "@/server/tickets/core";
import { ticketUploadPath, ticketUploadsDir } from "@/server/tickets/files";
import { readUploads, removeUploads, sanitizeFilename, saveUploads, sniffType } from "@/server/tickets/uploads";
import { NOW, ticketDb, webInput } from "./tickets-kit";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const GIF = Buffer.from("GIF89a");
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([1, 2, 3, 4]), Buffer.from("WEBP")]);
const PDF = Buffer.from("%PDF-1.7\n");
const file = (name: string, head: Buffer, size = 100) => new File([Buffer.concat([head, randomBytes(Math.max(0, size - head.length))])], name);

let dir: string;
const previous = process.env.DATA_DIR;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ticket-uploads-"));
  process.env.DATA_DIR = dir;
});
afterAll(() => {
  if (previous === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previous;
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => rmSync(path.join(dir, "ticket-uploads"), { recursive: true, force: true }));

describe("type sniffing", () => {
  it("recognises PNG, JPEG, GIF, WEBP and PDF from the bytes", () => {
    expect(sniffType(PNG)?.mime).toBe("image/png");
    expect(sniffType(JPEG)?.mime).toBe("image/jpeg");
    expect(sniffType(GIF)?.mime).toBe("image/gif");
    expect(sniffType(Buffer.from("GIF87a"))?.mime).toBe("image/gif");
    expect(sniffType(WEBP)?.mime).toBe("image/webp");
    expect(sniffType(PDF)?.mime).toBe("application/pdf");
  });
  it("refuses everything else: HTML, SVG, scripts, executables, a RIFF that is not WEBP, empty", () => {
    for (const head of ["<!doctype html>", "<html><script>", "<?xml version", "<svg xmlns", "MZ\x90\x00", "#!/bin/sh", "RIFF\0\0\0\0WAVE", "GIF90a", ""]) {
      expect(sniffType(Buffer.from(head, "latin1"))).toBeNull();
    }
  });
});

describe("file names", () => {
  const png = sniffType(PNG)!;
  it("keeps only the base name, without markup or control characters", () => {
    expect(sanitizeFilename("../../etc/passwd.png", png)).toBe("passwd.png");
    expect(sanitizeFilename("C:\\Users\\x\\foto.png", png)).toBe("foto.png");
    expect(sanitizeFilename('a<b>"c|d?.png', png)).toBe("a_b__c_d_.png");
    expect(sanitizeFilename("ev\u0000il\u202E.png", png)).toBe("evil.png");
    expect(sanitizeFilename("", png)).toBe("allegato.png");
    expect(sanitizeFilename("...", png)).toBe("allegato.png");
  });
  it("makes the extension match the real type", () => {
    expect(sanitizeFilename("page.html", png)).toBe("page.png");
    expect(sanitizeFilename("foto", png)).toBe("foto.png");
    expect(sanitizeFilename("foto.JPG", sniffType(JPEG)!)).toBe("foto.jpg");
    expect(sanitizeFilename("foto.jpeg", sniffType(JPEG)!)).toBe("foto.jpeg");
    expect(sanitizeFilename("foto.png", sniffType(PDF)!)).toBe("foto.pdf");
  });
  it("caps the length at 120 characters", () => {
    const name = sanitizeFilename(`${"x".repeat(300)}.png`, png);
    expect(name).toHaveLength(120);
    expect(name.endsWith(".png")).toBe(true);
  });
});

describe("readUploads", () => {
  it("accepts up to 3 allowed files and reports their real type and size", async () => {
    const db = ticketDb();
    const r = await readUploads([file("a.png", PNG), file("b.pdf", PDF, 500), file("c.webp", WEBP)], db);
    expect(r.error).toBeUndefined();
    expect(r.uploads.map((u) => [u.filename, u.mime, u.size])).toEqual([
      ["a.png", "image/png", 100],
      ["b.pdf", "application/pdf", 500],
      ["c.webp", "image/webp", 100],
    ]);
    expect(new Set(r.uploads.map((u) => u.id)).size).toBe(3);
  });
  it("ignores the empty file part a browser sends when nothing was chosen", async () => {
    const db = ticketDb();
    expect(await readUploads([new File([], "")], db)).toEqual({ uploads: [] });
    expect(await readUploads([], db)).toEqual({ uploads: [] });
  });
  it("refuses a .png that is really HTML, and a polyglot SVG", async () => {
    const db = ticketDb();
    const html = new File(["<html><script>alert(1)</script></html>"], "fake.png", { type: "image/png" });
    const r = await readUploads([html], db);
    expect(r.error).toMatch(/immagini .* PDF/);
    expect(r.uploads).toEqual([]);
    expect((await readUploads([new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "x.svg", { type: "image/svg+xml" })], db)).error).toBeTruthy();
  });
  it("one bad file refuses the whole batch", async () => {
    const r = await readUploads([file("a.png", PNG), new File(["plain text"], "n.txt")], ticketDb());
    expect(r.error).toBeTruthy();
    expect(r.uploads).toEqual([]);
  });
  it("limits count, size per file and total", async () => {
    const db = ticketDb();
    expect((await readUploads([1, 2, 3, 4].map((i) => file(`${i}.png`, PNG)), db)).error).toMatch(/al massimo 3 file/);
    expect((await readUploads([file("big.png", PNG, L.files.perFileBytes + 1)], db)).error).toMatch(/4 MB/);
    expect((await readUploads([file("ok.png", PNG, L.files.perFileBytes)], db)).uploads).toHaveLength(1);
    const three = [file("a.png", PNG, L.files.perFileBytes), file("b.png", PNG, L.files.perFileBytes), file("c.png", PNG, 1000)];
    expect((await readUploads(three, db)).error).toMatch(/8 MB in tutto/);
  });
  it("does not read a file over the limit (the declared size is enough)", async () => {
    let read = false;
    const big = file("big.png", PNG, L.files.perFileBytes + 10);
    Object.defineProperty(big, "arrayBuffer", { value: async () => { read = true; return new ArrayBuffer(0); } });
    expect((await readUploads([big], ticketDb())).error).toBeTruthy();
    expect(read).toBe(false);
  });
  it("drops the files, without an error, when the disk quota would be exceeded", async () => {
    const db = ticketDb();
    const t = createTicket(db, webInput, { now: NOW }).ticket;
    db.update(ticketMessage)
      .set({ attachments: [{ id: randomUUID(), filename: "huge.pdf", mime: "application/pdf", size: L.quotaBytes - 50 }] })
      .run();
    expect(t.id).toBeTruthy();
    const r = await readUploads([file("a.png", PNG, 100)], db);
    expect(r).toEqual({ uploads: [], droppedForQuota: true });
    expect((await readUploads([file("a.png", PNG, 50)], db)).uploads).toHaveLength(1);
  });
});

describe("saveUploads", () => {
  it("writes each file under its ticket with the file id as name, leaving no temp files", async () => {
    const db = ticketDb();
    const ticketId = randomUUID();
    const { uploads } = await readUploads([file("a.png", PNG), file("b.pdf", PDF)], db);
    const meta = await saveUploads(ticketId, uploads);
    expect(meta).toEqual(uploads.map((u) => ({ id: u.id, filename: u.filename, mime: u.mime, size: u.size })));
    for (const u of uploads) expect(readFileSync(ticketUploadPath(ticketId, u.id)).equals(u.bytes)).toBe(true);
    expect(readdirSync(ticketUploadsDir(ticketId)).sort()).toEqual(uploads.map((u) => u.id).sort());
  });
  it("saves nothing for no files, and cleans up when one write fails", async () => {
    expect(await saveUploads(randomUUID(), [])).toEqual([]);
    const db = ticketDb();
    const ticketId = randomUUID();
    const { uploads } = await readUploads([file("a.png", PNG), file("b.png", PNG)], db);
    const broken = [uploads[0], { ...uploads[1], id: "not-a-uuid" }];
    await expect(saveUploads(ticketId, broken)).rejects.toThrow();
    expect(existsSync(ticketUploadPath(ticketId, uploads[0].id))).toBe(false);
  });
  it("refuses a ticket id that could escape the folder", async () => {
    const { uploads } = await readUploads([file("a.png", PNG)], ticketDb());
    await expect(saveUploads("../../x", uploads)).rejects.toThrow();
  });
  it("removeUploads deletes the given files only and ignores bad ids", async () => {
    const ticketId = randomUUID();
    const { uploads } = await readUploads([file("a.png", PNG), file("b.png", PNG)], ticketDb());
    await saveUploads(ticketId, uploads);
    await removeUploads(ticketId, [uploads[0].id, "../nope"]);
    expect(existsSync(ticketUploadPath(ticketId, uploads[0].id))).toBe(false);
    expect(existsSync(ticketUploadPath(ticketId, uploads[1].id))).toBe(true);
  });
});
