import { describe, expect, it } from "vitest";
import { mailDraft } from "@/db/schema";
import { heuristicSignals, isAuthFailed } from "@/domain/mail/heuristics";
import { bySubject, sync, world } from "./mail-sync-kit";
import { NOW, ticketDb } from "./tickets-kit";

describe("automatic mail headers (K4)", () => {
  it.each([
    [{ "Auto-Submitted": "auto-replied" }, true],
    [{ "Auto-Submitted": "no" }, false],
    [{ "X-Autoreply": "yes" }, true],
    [{ "X-Autorespond": "yes" }, true],
    [{ Precedence: "auto_reply" }, true],
    [{ "X-Auto-Response-Suppress": "All" }, false],
    [{ "X-Auto-Response-Suppress": "OOF, DR, RN, NRN", "Auto-Submitted": "auto-replied" }, true],
    [{ Precedence: "bulk" }, false],
    [{}, false],
  ])("%j -> isAutomated %s", (headers, expected) => {
    expect(heuristicSignals(headers).isAutomated).toBe(expected);
  });

  it("the sync stores isAutomated, and leaves ordinary mail false", async () => {
    const w = await world();
    const { id } = w.addAccount("info@example.com", {
      folders: [
        {
          path: "INBOX",
          specialUse: "\\Inbox",
          messages: [
            { minutesAgo: 30, messageId: "<auto@x.example>", from: "Robot <robot@x.example>", to: ["info@example.com"], subject: "Fuori sede", text: "Torno lunedi", headers: { "Auto-Submitted": "auto-replied" } },
            { minutesAgo: 20, messageId: "<umano@x.example>", from: "Mario <mario@x.example>", to: ["info@example.com"], subject: "Ciao", text: "Ciao" },
          ],
        },
      ],
    });
    await sync(w, id);
    expect(bySubject(w.db, id, "Fuori sede").isAutomated).toBe(true);
    expect(bySubject(w.db, id, "Ciao").isAutomated).toBe(false);
  });
});

describe("one open reply draft per ticket (mail_draft_ticket_open_uq)", () => {
  const draft = (id: string, status: typeof mailDraft.$inferInsert["status"], ticketId: string | null) =>
    ({ id, accountId: "sup", kind: "nuova", to: [], subject: "x", body: "y", status, ticketId, createdAt: NOW, updatedAt: NOW }) as typeof mailDraft.$inferInsert;

  it("rejects a second open draft, allows closed ones and drafts without a ticket", () => {
    const db = ticketDb();
    db.insert(mailDraft).values(draft("d1", "bozza", "t1")).run();
    expect(() => db.insert(mailDraft).values(draft("d2", "da_approvare", "t1")).run()).toThrow();
    expect(db.select().from(mailDraft).all()).toHaveLength(1);
    // other tickets, no ticket, and finished drafts are free
    db.insert(mailDraft).values(draft("d3", "bozza", "t2")).run();
    db.insert(mailDraft).values([draft("d4", "bozza", null), draft("d5", "bozza", null)]).run();
    db.insert(mailDraft).values([draft("d6", "inviata", "t1"), draft("d7", "inviata", "t1"), draft("d8", "scartata", "t1")]).run();
  });
});

describe("isAuthFailed (G3 #3)", () => {
  it.each([
    [{ dmarc: "fail" }, true],
    [{ spf: "fail", dmarc: "pass" }, false],
    [{ spf: "fail", dkim: "pass", dmarc: "none" }, false],
    [{ spf: "fail", dkim: "fail", dmarc: "none" }, true],
    [{ spf: "softfail", dkim: "fail" }, true],
    [{ spf: "fail", dkim: "fail", dmarc: "pass" }, false],
    [{}, false],
  ] as const)("%j -> %s, as heuristicSignals", (auth, expected) => {
    expect(isAuthFailed(auth)).toBe(expected);
  });
});
