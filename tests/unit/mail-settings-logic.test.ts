import { describe, expect, it } from "vitest";
import {
  accessAfterNotify,
  accessAfterOperators,
  budgetPercent,
  formatUsd,
  moved,
  portFor,
  presetServers,
  syncSummary,
} from "@/components/mail/settings/logic";
import { parseInline, parseMarkdown } from "@/components/mail/settings/markdown";
import { readTextUpload } from "@/components/mail/settings/text-upload";
import { triageRows } from "@/components/mail/settings/triage-rows";
import { CATEGORY_LABELS, PRIORITY_LABELS } from "@/domain/mail/types";

describe("new mailbox presets", () => {
  it("fills Mailcow with the configured host and leaves «Altro» empty", () => {
    expect(presetServers("mailcow", "mail.example.com")).toMatchObject({
      imapHost: "mail.example.com",
      imapPort: 993,
      smtpHost: "mail.example.com",
      smtpPort: 465,
    });
    expect(presetServers("altro", "mail.example.com")).toMatchObject({ imapHost: "", smtpHost: "", smtpPort: 587, smtpSecurity: "starttls" });
    expect(presetServers("gmail", "").imapHost).toBe("imap.gmail.com");
  });

  it("follows the usual port when the security changes, but keeps a typed one", () => {
    expect(portFor("smtp", "starttls", 465)).toBe(587);
    expect(portFor("imap", "tls", 143)).toBe(993);
    expect(portFor("smtp", "tls", 2525)).toBe(2525);
  });
});

describe("sync state", () => {
  const now = new Date("2026-12-08T10:00:00Z");

  it("says the time today and the day before today, in Rome", () => {
    expect(syncSummary({ status: "ok", lastSyncAt: Date.parse("2026-12-08T08:30:00Z") }, true, now)).toEqual({
      tone: "ok",
      label: "Sincronizzata alle 09:30",
    });
    // 23:30 UTC of the 7th is already the 8th in Rome
    expect(syncSummary({ status: "ok", lastSyncAt: Date.parse("2026-12-07T23:30:00Z") }, true, now).label).toBe("Sincronizzata alle 00:30");
    expect(syncSummary({ status: "ok", lastSyncAt: Date.parse("2026-12-05T08:30:00Z") }, true, now).label).toMatch(/^Sincronizzata il /);
  });

  it("shows errors, the first wait and a switched off mailbox", () => {
    expect(syncSummary({ status: "errore", error: "Password rifiutata" }, true, now)).toEqual({ tone: "errore", label: "Password rifiutata" });
    expect(syncSummary({ status: "mai" }, true, now).tone).toBe("attesa");
    expect(syncSummary({ status: "errore" }, false, now)).toEqual({ tone: "spenta", label: "Disattivata" });
  });
});

describe("numbers", () => {
  it("writes small and normal costs", () => {
    expect(formatUsd(0)).toBe("0 $");
    expect(formatUsd(0.004)).toBe("0,4 cent");
    expect(formatUsd(1.2)).toBe("1,20 $");
  });

  it("keeps the budget bar between 0 and 100", () => {
    expect(budgetPercent(5, 20)).toBe(25);
    expect(budgetPercent(30, 20)).toBe(100);
    expect(budgetPercent(0, 0)).toBe(100);
  });
});

describe("access and notification rows", () => {
  const rows = [
    { userId: "admin", notify: false },
    { userId: "op", notify: false },
    { userId: "gone", notify: true },
  ];

  it("keeps the administrators' rows and everybody's choice", () => {
    expect(accessAfterOperators(rows, ["op", "new"], ["admin"])).toEqual([
      { userId: "admin", notify: false },
      { userId: "op", notify: false },
      { userId: "new", notify: true },
    ]);
  });

  it("never grants access by changing notifications", () => {
    expect(accessAfterNotify([{ userId: "op", notify: true }], { op: false, stranger: true, admin: false }, ["admin"])).toEqual([
      { userId: "op", notify: false },
      { userId: "admin", notify: false },
    ]);
  });

  it("moves an item only inside the list", () => {
    const list = ["a", "b", "c"];
    expect(moved(list, 0, 2)).toEqual(["b", "c", "a"]);
    expect(moved(list, 0, -1)).toBe(list);
  });
});

describe("markdown preview", () => {
  it("reads headings, lists and code", () => {
    const blocks = parseMarkdown("# Listino\n\n- Sito **base**\n- Hosting\n\n1. Uno\n\n```\n<b>x</b>\n```");
    expect(blocks.map((b) => b.type)).toEqual(["heading", "list", "list", "code"]);
    expect(blocks[3]).toEqual({ type: "code", text: "<b>x</b>" });
  });

  it("keeps HTML and snake_case as plain text", () => {
    expect(parseInline("<script>alert(1)</script> nome_di_file")).toEqual([{ type: "text", text: "<script>alert(1)</script> nome_di_file" }]);
  });
});

describe("knowledge base upload", () => {
  const file = (name: string, text: string) => ({ name, size: text.length, text: async () => text });

  it("reads a markdown file and proposes a title", async () => {
    expect(await readTextUpload(file("listino_siti-2026.md", "﻿A\r\nB"))).toEqual({ ok: true, title: "listino siti 2026", text: "A\nB" });
  });

  it("refuses other types and binary content", async () => {
    expect((await readTextUpload(file("foto.png", "x"))).ok).toBe(false);
    expect((await readTextUpload(file("a.txt", "a\u0000b"))).ok).toBe(false);
  });
});

describe("triage as readable fields", () => {
  it("translates the answer", () => {
    const rows = triageRows(
      {
        category: "cliente",
        priority: 2,
        needsReply: true,
        isSpam: false,
        isPhishing: false,
        confidence: 0.82,
        summary: "Chiede un preventivo",
        keyPoints: [],
        deadline: "2026-12-20",
        suggestedAction: "rispondi",
        reason: "Cliente in attesa",
        language: "it",
      },
      { category: CATEGORY_LABELS, priority: PRIORITY_LABELS },
    );
    expect(Object.fromEntries(rows)).toMatchObject({
      Categoria: "Cliente",
      "Serve risposta": "Sì",
      "Cosa fare": "Rispondere",
      Scadenza: "20/12/2026",
      "Sicurezza del giudizio": "82%",
    });
    expect(rows.map(([term]) => term)).not.toContain("Punti chiave");
  });
});
