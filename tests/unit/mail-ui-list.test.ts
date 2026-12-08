import { describe, expect, it } from "vitest";
import {
  appendPage,
  arrivals,
  failureText,
  idsOfRows,
  leavesList,
  mergeRefresh,
  neighbourRow,
  patchRows,
  rangeKeys,
  removeRows,
  rowAfterRemoval,
  rowKey,
  rowOfMessage,
  type Row,
} from "@/components/mail/client/list-state";
import type { MailScope } from "@/components/mail/client/url-state";

function row(n: number, extra: Partial<Row> = {}): Row {
  return {
    id: `m${n}`,
    ids: [`m${n}`],
    threadId: `t${n}`,
    accountId: "a",
    account: { id: "a", name: "Info", color: "mare", monogram: "I" },
    folderId: "f",
    folderUse: "inbox",
    from: { name: "", address: "info@example.com" },
    to: [],
    subject: `Oggetto ${n}`,
    snippet: "",
    summary: null,
    category: null,
    priority: null,
    seen: true,
    flagged: false,
    hasAttachments: false,
    receivedAt: n * 1000,
    wokeAt: null,
    snoozedUntil: null,
    threadCount: 1,
    hasDraft: false,
    needsReply: false,
    triageStatus: "fatto",
    ...extra,
  };
}

const ids = (rows: Row[]) => rows.map((r) => r.id);
const keys = (...n: number[]) => new Set(n.map((i) => `a:t${i}`));

describe("aggiornamento in tempo reale della lista", () => {
  const current = { items: [row(5), row(4), row(3), row(2)], nextCursor: "dopo-2" };

  it("sostituisce la prima pagina e tiene le righe più vecchie già caricate", () => {
    const fresh = { items: [row(6), row(5, { seen: false }), row(4)], nextCursor: "dopo-4" };
    const merged = mergeRefresh(current, fresh, "data");
    expect(ids(merged.items)).toEqual(["m6", "m5", "m4", "m3", "m2"]);
    expect(merged.items[1].seen).toBe(false);
    expect(merged.nextCursor).toBe("dopo-2");
  });

  it("toglie ciò che sul server non c'è più", () => {
    const fresh = { items: [row(5), row(3)], nextCursor: "dopo-3" };
    expect(ids(mergeRefresh(current, fresh, "data").items)).toEqual(["m5", "m3", "m2"]);
    expect(mergeRefresh(current, { items: [row(5)], nextCursor: null }, "data")).toMatchObject({ nextCursor: null });
    expect(mergeRefresh(current, { items: [], nextCursor: null }, "data").items).toEqual([]);
  });

  it("con l'elenco scorso trattiene le novità e le conta", () => {
    const reply = row(3, { id: "m9", ids: ["m3", "m9"], receivedAt: 9000 });
    const fresh = { items: [reply, row(6), row(5), row(4), row(2)], nextCursor: null };
    expect(arrivals(current.items, fresh.items).map(rowKey)).toEqual(["a:t3", "a:t6"]);
    const held = mergeRefresh(current, fresh, "data", { holdNew: true });
    expect(held.held).toBe(2);
    expect(ids(held.items)).toEqual(["m5", "m4", "m3", "m2"]);
    expect(ids(mergeRefresh(current, fresh, "data").items)).toEqual(["m9", "m6", "m5", "m4", "m2"]);
  });

  it("segue l'ordine per importanza e l'ora del risveglio", () => {
    const items = [row(1, { priority: 3 }), row(9), row(2, { wokeAt: 20_000 })];
    expect(ids(mergeRefresh({ items: [], nextCursor: null }, { items, nextCursor: null }, "importanza").items)).toEqual([
      "m1",
      "m2",
      "m9",
    ]);
  });

  it("non duplica le righe tra una pagina e l'altra", () => {
    expect(ids(appendPage([row(3), row(2)], [row(2), row(1)]))).toEqual(["m3", "m2", "m1"]);
  });
});

describe("selezione e spostamento", () => {
  const items = [row(4), row(3), row(2, { ids: ["m2", "m20"] }), row(1)];

  it("intervallo con Maiusc+clic in entrambe le direzioni", () => {
    expect(rangeKeys(items, "a:t3", "a:t1")).toEqual(["a:t3", "a:t2", "a:t1"]);
    expect(rangeKeys(items, "a:t1", "a:t3")).toEqual(["a:t3", "a:t2", "a:t1"]);
    expect(rangeKeys(items, "a:sparita", "a:t2")).toEqual(["a:t2"]);
  });

  it("le azioni usano tutti gli id delle conversazioni", () => {
    expect(idsOfRows([items[2], items[3], items[3]])).toEqual(["m2", "m20", "m1"]);
    expect(rowOfMessage(items, "m20")?.threadId).toBe("t2");
  });

  it("j e k si fermano agli estremi", () => {
    expect(neighbourRow(items, null, 1)?.id).toBe("m4");
    expect(neighbourRow(items, "a:t4", -1)?.id).toBe("m4");
    expect(neighbourRow(items, "a:t4", 1)?.id).toBe("m3");
    expect(neighbourRow([], null, 1)).toBeNull();
  });

  it("dopo un'archiviazione passa alla successiva, poi alla precedente", () => {
    expect(rowAfterRemoval(items, "a:t3", keys(3, 2))?.id).toBe("m1");
    expect(rowAfterRemoval(items, "a:t1", keys(1))?.id).toBe("m2");
    expect(rowAfterRemoval(items, "a:t4", keys(4, 3, 2, 1))).toBeNull();
  });

  it("modifiche ottimistiche", () => {
    expect(patchRows(items, keys(3), { seen: false }).map((r) => r.seen)).toEqual([true, false, true, true]);
    expect(ids(removeRows(items, keys(3, 1)))).toEqual(["m4", "m2"]);
  });
});

describe("che cosa sparisce dalla lista", () => {
  const view = (v: string) => ({ kind: "view", view: v }) as MailScope;
  const folder = (folderId: string | null): MailScope => ({ kind: "account", accountId: "a", folderId });

  it("archiviare svuota la posta in arrivo ma non le stelle", () => {
    expect(leavesList("archive", view("arrivo"), "inbox")).toBe(true);
    expect(leavesList("archive", view("stella"), "inbox")).toBe(false);
    expect(leavesList("archive", folder("f"), "archive")).toBe(false);
    expect(leavesList("archive", folder("f"), "altro")).toBe(true);
  });

  it("cestino, spam e rimandate", () => {
    expect(leavesList("trash", view("stella"), "inbox")).toBe(true);
    expect(leavesList("trash", folder("f"), "trash")).toBe(false);
    expect(leavesList("notSpam", view("spam"), "junk")).toBe(true);
    expect(leavesList("notSpam", view("arrivo"), "inbox")).toBe(false);
    expect(leavesList("snooze", view("arrivo"), "inbox")).toBe(true);
    expect(leavesList("snooze", view("rimandate"), "inbox")).toBe(false);
    expect(leavesList("unsnooze", view("rimandate"), "inbox")).toBe(true);
    expect(leavesList("move", folder("f"), "altro", "g")).toBe(true);
    expect(leavesList("move", folder("f"), "altro", "f")).toBe(false);
  });

  it("racconta gli errori parziali in una frase", () => {
    expect(failureText([{ error: "Messaggio non trovato" }], 1)).toBe("Messaggio non trovato");
    expect(failureText([{ error: "X" }], 3)).toBe("Un messaggio non è stato aggiornato: X");
    expect(failureText([{ error: "X" }, { error: "Y" }], 3)).toBe("2 messaggi non sono stati aggiornati: X");
  });
});
