import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { customer, emailLog } from "@/db/schema";
import { emailOutcome } from "@/domain/email-log";
import type { Mailer, MailMessage, SendResult } from "@/server/deps";
import {
  cleanError,
  EMAIL_INTERRUPTED,
  emailSummary,
  getEmail,
  listEmails,
  parseEmailFilter,
  recipientRefused,
  resendEmail,
  sweepEmailLog,
  withEmailLog,
} from "@/server/email-log";
import { createTestDb } from "../helpers/db";
import { SENT } from "../helpers/deps";

const NOW = new Date("2026-12-08T09:00:00Z");
const now = () => NOW;
const admin = { id: "admin", role: "admin" };
const OK: SendResult = { ...SENT, messageId: "<1@smtp>", accepted: ["a@example.it"], transport: "smtp" };

const message = (o: Partial<MailMessage> = {}): MailMessage => ({
  to: "a@example.it",
  subject: "Oggetto",
  text: "Testo",
  html: "<p>Testo</p>",
  meta: { kind: "stato_progetto", customerId: "c1", jobId: "j1", byUserId: "u1", ref: "status_event:e1" },
  ...o,
});

const mailer = (send: Mailer["send"] = async () => OK): Mailer => ({ transport: "smtp", send });
const rows = (db: ReturnType<typeof createTestDb>) => db.select().from(emailLog).all();

afterEach(() => vi.restoreAllMocks());

describe("withEmailLog", () => {
  it("records a successful send with its links, bodies and attachment metadata only", async () => {
    const db = createTestDb();
    const seen: unknown[] = [];
    const logged = withEmailLog(
      mailer(async () => {
        seen.push(...rows(db).map((r) => r.status));
        return OK;
      }),
      db,
      now,
    );
    const result = await logged.send(message({ bcc: "copia@example.it", attachments: [{ filename: "s.pdf", content: Buffer.from("PDF!") }] }));
    expect(seen).toEqual(["in_invio"]);
    const [row] = rows(db);
    expect(result).toEqual({ ...OK, logId: row.id });
    expect(row).toMatchObject({
      status: "inviata", transport: "smtp", kind: "stato_progetto", to: "a@example.it", bcc: "copia@example.it",
      subject: "Oggetto", text: "Testo", html: "<p>Testo</p>", truncated: false,
      attachments: [{ filename: "s.pdf", size: 4 }], messageId: "<1@smtp>", accepted: ["a@example.it"], rejected: [],
      customerId: "c1", jobId: "j1", byUserId: "u1", ref: "status_event:e1", error: null, createdAt: NOW, sentAt: NOW,
    });
  });

  it("records a failure and rethrows the original error", async () => {
    const db = createTestDb();
    const boom = new Error("Invalid login: AUTH PLAIN AGNybQBzZWdyZXRv\n535 rejected");
    const logged = withEmailLog(mailer(async () => { throw boom; }), db, now);
    await expect(logged.send(message())).rejects.toBe(boom);
    expect(rows(db)).toMatchObject([{ status: "errore", error: "Invalid login: AUTH PLAIN *** 535 rejected", sentAt: null }]);
  });

  it("sends anyway when the register cannot be written", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const send = vi.fn(async () => OK);
    const logged = withEmailLog(mailer(send), () => { throw new Error("database bloccato"); }, now);
    await expect(logged.send(message())).resolves.toEqual({ ...OK, logId: null });
    expect(send).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalled();
  });

  it("every recipient rejected is an error, a partial rejection is not", async () => {
    const db = createTestDb();
    await withEmailLog(mailer(async () => ({ ...OK, accepted: [], rejected: ["a@example.it"] })), db, now).send(message());
    expect(rows(db)).toMatchObject([{ status: "errore", error: "rifiutata dal server: a@example.it", sentAt: null }]);
    db.delete(emailLog).run();
    await withEmailLog(mailer(async () => ({ ...OK, rejected: ["x@example.it"] })), db, now).send(message());
    expect(rows(db)).toMatchObject([{ status: "inviata", rejected: ["x@example.it"] }]);
  });

  it("a refused recipient is an error even when the hidden copy is accepted", async () => {
    const db = createTestDb();
    const result = { ...OK, accepted: ["copia@example.it"], rejected: ["A@Example.it"] };
    await withEmailLog(mailer(async () => result), db, now).send(message({ bcc: "copia@example.it" }));
    expect(rows(db)).toMatchObject([{ status: "errore", error: "rifiutata dal server: A@Example.it", rejected: ["A@Example.it"], sentAt: null }]);
    db.delete(emailLog).run();
    await withEmailLog(mailer(async () => ({ ...OK, rejected: ["copia@example.it"] })), db, now).send(message({ bcc: "copia@example.it" }));
    expect(rows(db)).toMatchObject([{ status: "inviata", rejected: ["copia@example.it"], error: null }]);
  });

  it("matches the refused address by its mailbox, display name and IDN apart", () => {
    const result = (rejected: string) => ({ accepted: ["copia@example.it"], rejected: [rejected] });
    expect(recipientRefused("Mario <mario@città.it>", result("mario@xn--citt-3na.it"))).toBe(true);
    expect(recipientRefused("a@example.it, b@example.it", result("b@example.it"))).toBe(true);
    expect(recipientRefused("a@example.it", result("copia@example.it"))).toBe(false);
  });

  it.each([
    ["success", async () => OK, "inviata", null],
    ["failure", async () => { throw new Error("timeout"); }, "errore", "timeout"],
  ])("writes the real outcome (%s) over a row the sweep called unknown meanwhile", async (_label, outcome, status, error) => {
    const db = createTestDb();
    const logged = withEmailLog(
      mailer(async () => {
        sweepEmailLog(db, new Date(NOW.getTime() + 2 * 3_600_000));
        expect(rows(db)[0].status).toBe("sconosciuto");
        return outcome();
      }),
      db,
      now,
    );
    await logged.send(message()).catch(() => {});
    expect(rows(db)).toMatchObject([{ status, error }]);
  });

  it("truncates huge bodies and marks the row", async () => {
    const db = createTestDb();
    await withEmailLog(mailer(), db, now).send(message({ html: "x".repeat(200_001), text: "y".repeat(50_001) }));
    const [row] = rows(db);
    expect(row.truncated).toBe(true);
    expect(row.html).toHaveLength(200_000);
    expect(row.text).toHaveLength(50_000);
  });

  it("removes the SMTP credentials from errors", () => {
    expect(cleanError(new Error("login crm@example.it / s3gr3t0 refused smtp://crm:s3gr3t0@mail"), ["s3gr3t0", "crm@example.it"]))
      .toBe("login *** / *** refused smtp://***@mail");
    expect(cleanError("z".repeat(2000), [])).toHaveLength(1000);
  });
});

function insert(db: ReturnType<typeof createTestDb>, id: string, o: Partial<typeof emailLog.$inferInsert> = {}) {
  db.insert(emailLog).values({
    id, kind: "stato_progetto", to: "a@example.it", subject: "Oggetto", text: "Testo",
    status: "inviata", transport: "smtp", createdAt: NOW, ...o,
  }).run();
}

const ago = (ms: number) => new Date(NOW.getTime() - ms);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe("sweepEmailLog", () => {
  it("marks stuck sends unknown after one hour and deletes rows older than a year", () => {
    const db = createTestDb();
    insert(db, "stuck", { status: "in_invio", createdAt: ago(HOUR + 1) });
    insert(db, "running", { status: "in_invio", createdAt: ago(HOUR) });
    insert(db, "old", { createdAt: ago(365 * DAY + 1) });
    insert(db, "edge", { createdAt: ago(365 * DAY) });
    expect(sweepEmailLog(db, NOW)).toEqual({ unknown: 1, emptied: 1, deleted: 1 });
    const after = Object.fromEntries(rows(db).map((r) => [r.id, r.status]));
    expect(after).toEqual({ stuck: "sconosciuto", running: "in_invio", edge: "inviata" });
    expect(db.select().from(emailLog).where(eq(emailLog.id, "stuck")).get()?.error).toBe(EMAIL_INTERRUPTED);
  });
});

describe("sweepEmailLog: bodies", () => {
  it("empties text and html after 90 days, keeps the rest and refuses the resend", async () => {
    const db = createTestDb();
    insert(db, "aged", { status: "errore", html: "<p>link personale</p>", createdAt: ago(90 * DAY + 1) });
    insert(db, "recent", { status: "errore", html: "<p>x</p>", createdAt: ago(90 * DAY) });
    expect(sweepEmailLog(db, NOW)).toEqual({ unknown: 0, emptied: 1, deleted: 0 });
    expect(sweepEmailLog(db, NOW).emptied).toBe(0);
    expect(getEmail(db, "aged")).toMatchObject({ text: null, html: null, subject: "Oggetto", resendBlock: "scaduta" });
    expect(getEmail(db, "recent")).toMatchObject({ text: "Testo", resendBlock: null });
    const send = vi.fn<Mailer["send"]>(async () => OK);
    await expect(resendEmail(db, "aged", { mailer: mailer(send), now }, admin)).rejects.toThrow("non è più conservato");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("listEmails", () => {
  function fixture() {
    const db = createTestDb();
    db.insert(customer).values({ id: "c1", kind: "azienda", name: "Mario", companyName: "Rossi S.r.l.", createdAt: NOW }).run();
    insert(db, "a", { createdAt: ago(3 * DAY), subject: "Sconto 100%", customerId: "c1" });
    insert(db, "b", { createdAt: ago(2 * DAY), status: "errore", kind: "rinnovo", to: "b_c@example.it" });
    insert(db, "c", { createdAt: ago(DAY), transport: "outbox" });
    insert(db, "d", { createdAt: ago(DAY), status: "sconosciuto", subject: "Sconto 1000" });
    insert(db, "e", { createdAt: ago(10 * DAY), status: "errore" });
    return db;
  }
  const ids = (db: ReturnType<typeof createTestDb>, params: Record<string, string>) =>
    listEmails(db, parseEmailFilter(params)).rows.map((r) => r.id);

  it("filters by outcome, kind, text, customer and Rome days", () => {
    const db = fixture();
    expect(ids(db, {})).toEqual(["d", "c", "b", "a", "e"]);
    expect(ids(db, { stato: "inviata" })).toEqual(["a"]);
    expect(ids(db, { stato: "outbox" })).toEqual(["c"]);
    expect(ids(db, { stato: "errore" })).toEqual(["b", "e"]);
    expect(ids(db, { stato: "sconosciuta" })).toEqual(["d"]);
    expect(ids(db, { tipo: "rinnovo" })).toEqual(["b"]);
    expect(ids(db, { q: "100%" })).toEqual(["a"]); // % is literal
    expect(ids(db, { q: "b_c@" })).toEqual(["b"]);
    expect(ids(db, { cliente: "c1" })).toEqual(["a"]);
    expect(ids(db, { dal: "2026-12-06", al: "2026-12-06" })).toEqual(["b"]);
    expect(ids(db, { stato: "boh", tipo: "boh", dal: "boh", prima: "boh" })).toHaveLength(5);
    expect(listEmails(db, { cliente: "c1" }).rows[0].customerLabel).toBe("Rossi S.r.l.");
  });

  it("pages with a cursor, rows with the same instant included once", () => {
    const db = fixture();
    const seen: string[] = [];
    let prima: string | undefined;
    do {
      const page = listEmails(db, parseEmailFilter({ ...(prima ? { prima } : {}) }), 2);
      seen.push(...page.rows.map((r) => r.id));
      prima = page.next ?? undefined;
    } while (prima);
    expect(seen).toEqual(["d", "c", "b", "a", "e"]);
    expect(listEmails(db, {}, 5).next).toBeNull();
  });

  it("summarizes the last 7 Rome days", () => {
    expect(emailSummary(fixture(), "2026-12-02")).toEqual({ inviata: 1, errore: 1, sconosciuta: 1, outbox: 1 });
  });

  it("shows an outbox send as not sent", () => {
    expect(emailOutcome("inviata", "outbox")).toBe("outbox");
    expect(emailOutcome("inviata", "smtp")).toBe("inviata");
    expect(emailOutcome("sconosciuto", "smtp")).toBe("sconosciuta");
  });
});

describe("resendEmail", () => {
  function fixture(o: Partial<typeof emailLog.$inferInsert> = {}) {
    const db = createTestDb();
    insert(db, "failed", { status: "errore", html: "<p>Testo</p>", bcc: "copia@example.it", kind: "preventivo", jobId: "j1", ...o });
    const send = vi.fn<Mailer["send"]>(async () => OK);
    const deps = { mailer: withEmailLog(mailer(send), db, now), now };
    return { db, deps, send };
  }

  it("sends the same message with the original kind, linked to the first attempt, once", async () => {
    const { db, deps, send } = fixture();
    await resendEmail(db, "failed", deps, admin);
    expect(send.mock.calls[0][0]).toMatchObject({
      to: "a@example.it", bcc: "copia@example.it", subject: "Oggetto", text: "Testo", html: "<p>Testo</p>",
      meta: { kind: "preventivo", jobId: "j1", resendOfId: "failed", byUserId: "admin" },
    });
    expect(rows(db).find((r) => r.id !== "failed")).toMatchObject({ status: "inviata", resendOfId: "failed" });
    await expect(resendEmail(db, "failed", deps, admin)).rejects.toThrow("già stata reinviata");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("after a failed resend only the new attempt can be sent again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, deps, send } = fixture();
    send.mockRejectedValueOnce(new Error("SMTP giù"));
    await expect(resendEmail(db, "failed", deps, admin)).rejects.toThrow("Reinvio non riuscito");
    await expect(resendEmail(db, "failed", deps, admin)).rejects.toThrow("già stata reinviata");
    const attempt = rows(db).find((r) => r.id !== "failed")!;
    expect(attempt).toMatchObject({ status: "errore", resendOfId: "failed", resentAt: null });
    await resendEmail(db, attempt.id, deps, admin);
    expect(rows(db).filter((r) => r.status === "inviata")).toMatchObject([{ resendOfId: "failed" }]);
  });

  it("does not send twice on a double click", async () => {
    const { db, deps, send } = fixture();
    const results = await Promise.allSettled([resendEmail(db, "failed", deps, admin), resendEmail(db, "failed", deps, admin)]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["inviata", { status: "inviata" as const }, "solo le email non partite"],
    ["with attachments", { attachments: [{ filename: "a.pdf", size: 1 }] }, "Contiene allegati"],
    ["truncated", { truncated: true }, "incompleto"],
    ["a renewal reminder", { ref: "renewal_reminder:r1" }, "scheda del cliente"],
  ])("refuses a row that is %s", async (_label, o, expected) => {
    const { db, deps, send } = fixture(o);
    await expect(resendEmail(db, "failed", deps, admin)).rejects.toThrow(expected);
    expect(send).not.toHaveBeenCalled();
    expect(getEmail(db, "failed")?.resendBlock).toBeTruthy();
  });

  it("allows an unknown outcome and refuses who is not an administrator", async () => {
    const { db, deps, send } = fixture({ status: "sconosciuto" });
    await expect(resendEmail(db, "failed", deps, { id: "u", role: "user" })).rejects.toThrow("Solo un amministratore");
    await expect(resendEmail(db, "missing", deps, admin)).rejects.toThrow("Email non trovata");
    expect(send).not.toHaveBeenCalled();
    await resendEmail(db, "failed", deps, admin);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
