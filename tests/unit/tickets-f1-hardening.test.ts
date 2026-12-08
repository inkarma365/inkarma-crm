import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ticket, ticketMessage, ticketPowUsed } from "@/db/schema";
import { confirmTicket, createTicket, setStatus } from "@/server/tickets/core";
import { customerReply } from "@/server/tickets/public";
import {
  count,
  emailBucket,
  hit,
  ipBucket,
  issueChallenge,
  recordSubmission,
  takeAutoMailSlot,
  verifyChallenge,
} from "@/server/tickets/antibot";
import { moveTicketUploads, ticketUploadPath, ticketUploadsDir } from "@/server/tickets/files";
import { submitTicket } from "@/server/tickets/public";
import { NOW, webInput } from "./tickets-kit";
import { ctxFor, fakeSmtp, formFields, LATER, pngBytes, publicDb, solved } from "./tickets-public-kit";

vi.mock("@/server/tickets/files", async (orig) => {
  const actual = await orig<typeof import("@/server/tickets/files")>();
  return { ...actual, moveTicketUploads: vi.fn(actual.moveTicketUploads) };
});

vi.setConfig({ testTimeout: 120_000 });

let dir: string;
const previousData = process.env.DATA_DIR;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ticket-f1-"));
  process.env.DATA_DIR = dir;
});
afterAll(() => {
  if (previousData === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousData;
  rmSync(dir, { recursive: true, force: true });
});

const HOUR_MS = 3_600_000;
const spyFile = (bytes: Buffer, name = "a.png") => {
  const f = new File([new Uint8Array(bytes)], name, { type: "image/png" });
  const spy = vi.spyOn(f, "arrayBuffer");
  return { f, spy };
};

describe("K3: stateless proof-of-work check before reading the files", () => {
  it("a wrong nonce never makes the server read the uploads", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const pow = await solved(db);
    const { f, spy } = spyFile(pngBytes());
    const r = await submitTicket(db, { ...formFields, challenge: pow.challenge, nonce: "abc" }, [f], ctxFor(smtp));
    expect(r).toMatchObject({ ok: false, refresh: true });
    expect(spy).not.toHaveBeenCalled();
  });

  it("a file error does not burn a valid challenge: the same challenge works on the retry", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const pow = await solved(db);
    const bad = new File([new Uint8Array(Buffer.from("<html>"))], "x.png", { type: "image/png" });
    const first = await submitTicket(db, { ...formFields, ...pow }, [bad], ctxFor(smtp));
    expect(first).toMatchObject({ ok: false, fieldErrors: { attachments: expect.any(String) } });
    const second = await submitTicket(db, { ...formFields, ...pow }, [], ctxFor(smtp));
    expect(second).toMatchObject({ ok: true });
    // and now it is spent
    const third = await submitTicket(db, { ...formFields, ...pow, email: "altro@example.com" }, [], ctxFor(smtp));
    expect(third).toMatchObject({ ok: false, refresh: true });
  });

  it("failed challenges are limited per IP: 20 an hour, then «Troppe richieste» even with a valid one", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const good = await solved(db);
    for (let i = 0; i < 20; i++) {
      const r = await submitTicket(db, { ...formFields, challenge: "garbage", nonce: "0" }, [], ctxFor(smtp));
      expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/verifica antispam/) });
    }
    expect(count(db, ipBucket("powfail", "203.0.113.7"), 3_600_000, LATER)).toBe(20);
    const blocked = await submitTicket(db, { ...formFields, ...good }, [], ctxFor(smtp));
    expect(blocked).toMatchObject({ ok: false, error: expect.stringMatching(/Troppe richieste/) });
    // another address is not affected
    const other = await submitTicket(db, { ...formFields, ...(await solved(db)) }, [], ctxFor(smtp, { ip: "203.0.113.99" }));
    expect(other).toMatchObject({ ok: true });
  });

  it("the IP limit of the form is looked at before the files are read", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    for (let i = 0; i < 3; i++) hit(db, ipBucket("submit", "203.0.113.7"), LATER);
    const { f, spy } = spyFile(pngBytes());
    const r = await submitTicket(db, { ...formFields, ...(await solved(db)) }, [f], ctxFor(smtp));
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/Troppe richieste/) });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("O3: the minimum bits are the ones of the settings, not the load-raised ones", () => {
  it("a challenge issued before a burst of submissions is still accepted", async () => {
    const db = publicDb();
    const { challenge, nonce } = await solved(db); // 17 bits, calm
    for (let i = 0; i < 31; i++) recordSubmission(db, NOW);
    expect(issueChallenge(db, NOW).bits).toBe(20);
    expect(verifyChallenge(db, challenge, nonce, LATER)).toEqual({ ok: true });
  });
});

describe("O4: separate limits per kind of automatic email", () => {
  it("confirmations, receipts and the rest each have their own 3 an hour (up to the overall cap of 6)", () => {
    const db = publicDb();
    const a = "cliente@example.com";
    for (const kind of ["conferma", "recupero"] as const) {
      expect([1, 2, 3].map(() => takeAutoMailSlot(db, a, NOW, kind))).toEqual([true, true, true]);
      expect(takeAutoMailSlot(db, a, NOW, kind)).toBe(false);
    }
    // the overall cap (6) is reached: a receipt (own bucket, outside the cap) still goes out
    expect(takeAutoMailSlot(db, a, NOW, "conferma")).toBe(false);
    expect(takeAutoMailSlot(db, a, NOW, "ricevuta")).toBe(true);
  });

  it("when the confirmation limit blocks the email of a new web ticket the form says so honestly", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    for (let i = 0; i < 3; i++) takeAutoMailSlot(db, formFields.email, LATER, "conferma");
    const r = await submitTicket(db, { ...formFields, ...(await solved(db)) }, [], ctxFor(smtp));
    expect(r).toEqual({ ok: false, refresh: true, error: "Abbiamo già inviato diverse email a questo indirizzo: riprovi tra un'ora." });
    expect(db.select().from(ticket).all()).toHaveLength(0);
    expect(smtp.sent).toHaveLength(0);
  });

  it("receipts filling their own bucket do not stop the confirmation", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    for (let i = 0; i < 3; i++) takeAutoMailSlot(db, formFields.email, LATER, "ricevuta");
    const r = await submitTicket(db, { ...formFields, ...(await solved(db)) }, [], ctxFor(smtp));
    expect(r).toMatchObject({ ok: true });
    expect(smtp.sent).toHaveLength(1);
  });
});

describe("K9: moveTicketUploads is all-or-nothing on the disk", () => {
  it("puts back the files already moved and throws when one move fails", async () => {
    const from = randomUUID();
    const to = randomUUID();
    const [a, b] = [randomUUID(), randomUUID()];
    await mkdir(ticketUploadsDir(from), { recursive: true });
    await writeFile(ticketUploadPath(from, a), "A");
    await writeFile(ticketUploadPath(from, b), "B");
    // the target of `b` is a non-empty folder: renaming a file onto it fails with something other than ENOENT
    await mkdir(ticketUploadPath(to, b), { recursive: true });
    await writeFile(path.join(ticketUploadPath(to, b), "x"), "x");
    await expect(moveTicketUploads(from, to, [a, b])).rejects.toThrow();
    expect(existsSync(ticketUploadPath(from, a))).toBe(true);
    expect(existsSync(ticketUploadPath(from, b))).toBe(true);
    expect(existsSync(ticketUploadPath(to, a))).toBe(false);
  });
});


describe("G1: a spent challenge is refused before the files and the silent drops (#1, M1)", () => {
  it("a spent challenge is «già usata» with refresh and never reads the uploads", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const pow = await solved(db);
    expect(verifyChallenge(db, pow.challenge, pow.nonce, LATER)).toEqual({ ok: true });
    const { f, spy } = spyFile(pngBytes());
    const r = await submitTicket(db, { ...formFields, ...pow }, [f], ctxFor(smtp));
    expect(r).toMatchObject({ ok: false, refresh: true, error: expect.stringMatching(/verifica antispam/) });
    expect(spy).not.toHaveBeenCalled();
  });

  it("a silent drop spends the challenge like a creation: replaying it gives no oracle", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const pow = await solved(db);
    // 5 submissions a day already: the address is silently dropped
    for (let i = 0; i < 5; i++) hit(db, emailBucket("submit", formFields.email), LATER);
    const drop = await submitTicket(db, { ...formFields, ...pow }, [], ctxFor(smtp));
    expect(drop).toMatchObject({ ok: true });
    expect(db.select().from(ticketPowUsed).all()).toHaveLength(1);
    const replay = await submitTicket(db, { ...formFields, ...pow }, [], ctxFor(smtp));
    expect(replay).toMatchObject({ ok: false, refresh: true });
    expect(db.select().from(ticket).all()).toHaveLength(0);
  });
});

describe("G1: the honest limit message asks for a new challenge (#4)", () => {
  it("carries refresh: true", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    for (let i = 0; i < 3; i++) takeAutoMailSlot(db, formFields.email, LATER, "conferma");
    const r = await submitTicket(db, { ...formFields, ...(await solved(db)) }, [], ctxFor(smtp));
    expect(r).toMatchObject({ ok: false, refresh: true, error: expect.stringMatching(/già inviato diverse email/) });
  });
});

describe("G1: overall cap of automatic emails per address (M5)", () => {
  it("6 an hour across kinds; a full kind or a full total consumes nothing", () => {
    const db = publicDb();
    const a = "tetto@example.com";
    const kinds = ["conferma", "recupero"] as const;
    const ok = [0, 1, 2, 3, 4, 5].map((i) => takeAutoMailSlot(db, a, NOW, kinds[i % 2]));
    expect(ok).toEqual([true, true, true, true, true, true]);
    // 6 taken across the two capped kinds: the total is full
    expect(takeAutoMailSlot(db, a, NOW, "recupero")).toBe(false);
    expect(count(db, emailBucket("automail:recupero", a), HOUR_MS, NOW)).toBe(3);
    // a full kind does not eat a total slot
    const b = "tipo@example.com";
    for (let i = 0; i < 3; i++) takeAutoMailSlot(db, b, NOW, "conferma");
    expect(takeAutoMailSlot(db, b, NOW, "conferma")).toBe(false);
    expect(count(db, emailBucket("automail:totale", b), HOUR_MS, NOW)).toBe(3);
  });

  it("15 a day", () => {
    const db = publicDb();
    const a = "giorno@example.com";
    const kinds = ["conferma", "recupero"] as const;
    let taken = 0;
    for (let h = 0; h < 6; h++) {
      const at = new Date(NOW.getTime() + h * 3_700_000);
      for (let i = 0; i < 6; i++) if (takeAutoMailSlot(db, a, at, kinds[i % 2])) taken++;
    }
    expect(taken).toBe(15);
  });
});

describe("H: the overall cap spares receipts and «resolved» notices (B)", () => {
  it("a full total cap refuses confirmations and recovery but not receipts nor resolved notices", () => {
    const db = publicDb();
    const a = "cliente@example.com";
    for (const k of ["conferma", "recupero", "conferma", "recupero", "conferma", "recupero"] as const) expect(takeAutoMailSlot(db, a, NOW, k)).toBe(true);
    expect(takeAutoMailSlot(db, a, NOW, "conferma")).toBe(false);
    expect(takeAutoMailSlot(db, a, NOW, "ricevuta")).toBe(true);
    expect(takeAutoMailSlot(db, a, NOW, "risolta")).toBe(true);
    // each of them still has its own 3 an hour
    for (let i = 0; i < 2; i++) takeAutoMailSlot(db, a, NOW, "ricevuta");
    expect(takeAutoMailSlot(db, a, NOW, "ricevuta")).toBe(false);
    expect(count(db, emailBucket("automail:totale", a), HOUR_MS, NOW)).toBe(6);
  });

  it("the honest message does not say «tra un'ora» when the daily cap is what is full", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    // 15 today, none in the last hour for the kind of the form: only the daily cap is full
    for (let h = 5; h >= 1; h--) for (let i = 0; i < 3; i++) takeAutoMailSlot(db, formFields.email, new Date(LATER.getTime() - h * 3_700_000), i % 2 ? "recupero" : "conferma");
    const r = await submitTicket(db, { ...formFields, ...(await solved(db)) }, [], ctxFor(smtp));
    expect(r).toMatchObject({ ok: false, refresh: true, error: "Abbiamo già inviato diverse email a questo indirizzo: riprovi più tardi." });
  });
});

describe("G1: customerReply when moving the attachments fails (M8)", () => {
  it("the new ticket keeps the message without attachments, the files are removed and the customer is told", async () => {
    const db = publicDb({ reopenDays: 30 });
    const smtp = fakeSmtp();
    const t = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    setStatus(db, t.id, "chiuso", { kind: "staff", userId: "op1" }, { now: NOW });
    const files = await import("@/server/tickets/files");
    vi.mocked(files.moveTicketUploads).mockRejectedValueOnce(new Error("disco pieno"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await customerReply(db, { token: t.publicToken, body: "Salve, ho ancora un problema." }, [new File([new Uint8Array(pngBytes())], "n.png")], ctxFor(smtp, { now: new Date(NOW.getTime() + 40 * 86_400_000) }));
    err.mockRestore();
    expect(r).toMatchObject({ ok: true, createdNew: true, attachmentsDropped: true });
    const next = db.select().from(ticket).all().find((x) => x.id !== t.id)!;
    expect(db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, next.id)).get()!.attachments).toEqual([]);
  });
});
