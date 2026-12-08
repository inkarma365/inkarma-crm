import { describe, expect, it } from "vitest";
import {
  cleanupMessage,
  filterRows,
  headline,
  NO_FILTERS,
  outcomeText,
  rowId,
  safeHttpUrl,
  summarize,
  unsubscribePlan,
  unsubscribeReason,
  type SubscriptionRow,
} from "@/components/mail/subscriptions/logic";

const row = (patch: Partial<SubscriptionRow> = {}): SubscriptionRow => ({
  accountId: "a",
  key: "news.example.com",
  name: "News",
  address: "news@example.com",
  count30: 4,
  count90: 12,
  readRate: 0,
  lastReceivedAt: Date.parse("2026-12-07T09:00:00Z"),
  method: "one_click",
  httpUrl: null,
  mailto: null,
  refusal: null,
  status: "attiva",
  actedAt: null,
  error: null,
  seenAfterAt: null,
  suggested: true,
  ...patch,
});

describe("headline", () => {
  it("is the sentence of the page", () => {
    expect(headline({ senders: 18, emails90: 412, suggested: 11 })).toBe(
      "18 mittenti ti hanno scritto 412 email negli ultimi 90 giorni. Non ne apri 11.",
    );
    expect(headline({ senders: 1, emails90: 2, suggested: 0 })).toBe("1 mittente ti ha scritto 2 email negli ultimi 90 giorni.");
    expect(headline({ senders: 0, emails90: 0, suggested: 0 })).toMatch(/nessuna newsletter/);
  });

  it("counts the chosen mailbox and only senders still writing", () => {
    const rows = [row(), row({ accountId: "b", key: "x" }), row({ key: "quiet", count90: 0, suggested: false })];
    expect(summarize(rows, "a")).toEqual({ senders: 1, emails90: 12, suggested: 1 });
    expect(summarize(rows, "").senders).toBe(2);
  });
});

describe("filters", () => {
  it("keeps a row just acted on, but not one of another mailbox", () => {
    const done = row({ key: "done", status: "disiscritta", suggested: false });
    const rows = [row(), done];
    const filters = { ...NO_FILTERS, suggestedOnly: true };
    expect(filterRows(rows, filters, new Set())).toHaveLength(1);
    expect(filterRows(rows, filters, new Set([rowId(done)]))).toHaveLength(2);
    expect(filterRows(rows, { ...filters, accountId: "b" }, new Set([rowId(done)]))).toHaveLength(0);
  });
});

describe("what «Disiscrivi» would do", () => {
  it("splits by method and leaves out spam, no method and what is already done", () => {
    const plan = unsubscribePlan([
      row({ key: "1" }),
      row({ key: "2", method: "mailto" }),
      row({ key: "3", method: "link" }),
      row({ key: "4", refusal: "È spam" }),
      row({ key: "5", method: null }),
      row({ key: "6", status: "disiscritta" }),
    ]);
    expect([plan.oneClick, plan.mailto, plan.link].map((l) => l.map((r) => r.key))).toEqual([["1"], ["2"], ["3"]]);
    expect(plan.skipped.map((s) => s.row.key)).toEqual(["4", "5", "6"]);
    expect(plan.skipped[0].reason).toBe("È spam");
    expect(unsubscribeReason({ refusal: null, method: null })).toMatch(/bloccarlo/);
  });

  it("opens only web addresses", () => {
    expect(safeHttpUrl("https://example.com/u?id=1")).toBe("https://example.com/u?id=1");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("not a url")).toBeNull();
  });
});

describe("outcomes", () => {
  const now = new Date("2026-12-08T12:00:00Z");

  it("says what happened and when", () => {
    expect(outcomeText(row({ status: "disiscritta", actedAt: Date.parse("2026-12-08T09:42:00Z") }), now)).toBe("Disiscritto alle 10:42");
    expect(outcomeText(row({ status: "in_corso", actedAt: Date.parse("2026-12-01T09:42:00Z") }), now)).toBe(
      "Email di disiscrizione inviata il 01/12/2026",
    );
    expect(outcomeText(row({ status: "errore", error: "Il sito non risponde" }), now)).toBe("Il sito non risponde");
    expect(outcomeText(row(), now)).toBeNull();
  });

  it("sums up the clean-up", () => {
    expect(cleanupMessage("archive", { ok: 1, failed: 0 })).toBe("1 email archiviata");
    expect(cleanupMessage("trash", { ok: 3, failed: 2 })).toBe("3 email spostate nel cestino, 2 non spostate");
    expect(cleanupMessage("trash", { ok: 0, failed: 0 })).toBe("Nessuna email da spostare");
  });
});
