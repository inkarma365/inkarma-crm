/** The pure parts of the composer and the approval desk. */
import { describe, expect, it, vi } from "vitest";
import { deskCommand, mergeQueue, nextAfterRemoval, step } from "@/components/mail/compose/desk-logic";
import { closeWindow, composeHref, openWindow, updateWindow, type DockWindow } from "@/components/mail/compose/dock-logic";
import {
  appendLine,
  approveLabel,
  clockLabel,
  costLabel,
  draftHeading,
  fromLocalInput,
  modelName,
  scheduleChoices,
  sizeLabel,
  toLocalInput,
  whenLabel,
} from "@/components/mail/compose/format";
import { commitRecipients } from "@/components/mail/compose/recipients";
import { GENERATION_FAILED, parseEvents, streamDraft, type DraftEvent } from "@/components/mail/compose/stream";

describe("words and times", () => {
  it("names the model and the cost", () => {
    expect(modelName("google/gemini-4-hydrogen")).toBe("Gemini 4 Hydrogen");
    expect(modelName("openai/gpt-5:free")).toBe("GPT 5");
    expect(costLabel(0.004)).toBe("0,4 cent");
    expect(costLabel(0.0001)).toBe("meno di 0,1 cent");
    expect(costLabel(1.2)).toBe("1,20 $");
    expect(costLabel(0)).toBeNull();
    expect(costLabel(null)).toBeNull();
  });

  it("labels the assistant's draft until a person edits it", () => {
    const draft = { origin: "ai" as const, kind: "risposta" as const, model: "google/example-model", costUsd: 0.004, edited: false };
    expect(draftHeading(draft)).toEqual({ title: "Bozza dell'assistente", detail: "Example Model · 0,4 cent", byAssistant: true });
    expect(draftHeading({ ...draft, edited: true })).toEqual({ title: "Bozza modificata da te", detail: null, byAssistant: true });
    expect(draftHeading({ ...draft, origin: "manuale", kind: "nuova" })).toEqual({
      title: "Nuova email",
      detail: null,
      byAssistant: false,
    });
    expect(draftHeading({ ...draft, origin: "api" })).toEqual({ title: "Proposta dall'agente", detail: null, byAssistant: true });
  });

  it("counts what is still to verify on the button", () => {
    expect(approveLabel(0)).toBe("Approva e invia");
    expect(approveLabel(2)).toBe("Approva e invia (2 da verificare)");
  });

  it("adds an instruction once", () => {
    expect(appendLine("", "Proponi una chiamata.")).toBe("Proponi una chiamata.");
    expect(appendLine("Ringrazia.\n", "Proponi una chiamata.")).toBe("Ringrazia.\nProponi una chiamata.");
    expect(appendLine("Proponi una chiamata.", "Proponi una chiamata.")).toBe("Proponi una chiamata.");
  });

  it("speaks Rome time", () => {
    // Tuesday 8 December 2026, 10:00 in Rome
    const now = new Date("2026-12-08T09:00:00Z");
    expect(clockLabel(new Date("2026-12-08T08:05:00Z"))).toBe("9:05");
    expect(whenLabel(new Date("2026-12-08T17:00:00Z"), now)).toBe("oggi alle 18:00");
    expect(whenLabel(new Date("2026-12-09T08:00:00Z"), now)).toBe("domani alle 9:00");
    expect(whenLabel(new Date("2026-12-11T08:00:00Z"), now)).toBe("venerdì alle 9:00");
    expect(whenLabel(new Date("2027-01-03T08:00:00Z"), now)).toBe("il 3 gen 2027 alle 9:00");
    expect(fromLocalInput("2026-12-08T18:00")?.toISOString()).toBe("2026-12-08T17:00:00.000Z");
    expect(fromLocalInput("2026-12-08")).toBeNull();
    expect(toLocalInput(now)).toBe("2026-12-08T10:00");
  });

  it("offers only times still ahead, and Monday once", () => {
    expect(scheduleChoices(new Date("2026-12-08T09:00:00Z")).map((c) => c.label)).toEqual([
      "Oggi alle 18:00",
      "Domani alle 9:00",
      "Lunedì alle 9:00",
    ]);
    // Sunday evening: Monday is tomorrow
    expect(scheduleChoices(new Date("2026-12-13T19:00:00Z")).map((c) => c.label)).toEqual(["Domani alle 9:00"]);
  });

  it("writes file sizes", () => {
    expect(sizeLabel(500)).toBe("500 B");
    expect(sizeLabel(20_480)).toBe("20 KB");
    expect(sizeLabel(1_572_864)).toBe("1,5 MB");
  });
});

describe("the generation stream", () => {
  const event = (data: object) => `data: ${JSON.stringify(data)}\n\n`;

  it("reads whole events and keeps the unfinished rest", () => {
    const text = `: ping\n\n${event({ type: "delta", text: "Ciao" })}data: {"type":"del`;
    expect(parseEvents(text)).toEqual({ events: [{ type: "delta", text: "Ciao" }], rest: 'data: {"type":"del' });
  });

  it("posts the request and reports events split across chunks", async () => {
    const text = event({ type: "delta", text: "perché" }) + event({ type: "delta", text: "no" });
    const bytes = new TextEncoder().encode(text);
    const cut = text.indexOf("perché") + 6; // inside the two bytes of «é»
    const body = new ReadableStream({
      start(c) {
        c.enqueue(bytes.slice(0, cut));
        c.enqueue(bytes.slice(cut));
        c.close();
      },
    });
    const fetchImpl = vi.fn(async () => new Response(body));
    const seen: DraftEvent[] = [];
    await streamDraft({ messageId: "m1", kind: "risposta" }, { onEvent: (e) => seen.push(e), fetchImpl });
    expect(fetchImpl).toHaveBeenCalledWith("/api/posta/bozze/genera", expect.objectContaining({ method: "POST" }));
    expect(seen.map((e) => (e.type === "delta" ? e.text : e.type)).join("")).toBe("perchéno");
  });

  it("turns a refused request into an error event", async () => {
    const seen: DraftEvent[] = [];
    const refuse = (body: string, status: number) =>
      streamDraft({ messageId: "m1", kind: "risposta" }, { onEvent: (e) => seen.push(e), fetchImpl: async () => new Response(body, { status }) });
    await refuse(JSON.stringify({ ok: false, error: "L'assistente è spento per questa casella" }), 400);
    await refuse("<html>Bad gateway</html>", 502);
    expect(seen).toEqual([
      { type: "error", message: "L'assistente è spento per questa casella" },
      { type: "error", message: GENERATION_FAILED },
    ]);
  });
});

describe("recipients", () => {
  it("adds addresses once and keeps what is not one", () => {
    const list = [{ name: "", address: "info@example.com" }];
    const result = commitRecipients(list, "info@example.com, Mario Rossi <mario@example.com>; boh");
    expect(result.list.map((a) => a.address)).toEqual(["info@example.com", "mario@example.com"]);
    expect(result.rest).toBe("boh");
    expect(commitRecipients(list, "boh").list).toBe(list);
  });
});

describe("the approval desk", () => {
  const ids = ["a", "b", "c"];

  it("moves to the following draft, else the one before", () => {
    expect(nextAfterRemoval(ids, "b")).toBe("c");
    expect(nextAfterRemoval(ids, "c")).toBe("b");
    expect(nextAfterRemoval(["a"], "a")).toBeNull();
  });

  it("stops at the ends with j and k", () => {
    expect(step(ids, "a", 1)).toBe("b");
    expect(step(ids, "c", 1)).toBe("c");
    expect(step(ids, "a", -1)).toBe("a");
    expect(step(ids, null, 1)).toBe("a");
    expect(step([], "a", 1)).toBeNull();
  });

  it("reads its keys, and none while writing or in a dialog", () => {
    const key = (key: string, more: Partial<Parameters<typeof deskCommand>[0]> = {}) =>
      deskCommand({ key, typing: false, overlay: false, ...more });
    expect(["j", "k", "e", "r", "Delete"].map((k) => key(k))).toEqual(["next", "previous", "edit", "rewrite", "discard"]);
    expect(key("j", { typing: true })).toBeNull();
    expect(key("Delete", { typing: true })).toBeNull();
    expect(key("r", { ctrlKey: true })).toBeNull();
    expect(key("Enter")).toBeNull();
    expect(key("Enter", { ctrlKey: true, typing: true })).toBe("approve");
    expect(key("Enter", { metaKey: true })).toBe("approve");
    expect(key("Enter", { ctrlKey: true, overlay: true })).toBeNull();
    expect(key("toString")).toBeNull();
  });

  it("keeps the draft on screen when the server stops listing it", () => {
    const list = (...names: string[]) => names.map((id) => ({ id }));
    expect(mergeQueue(list("a", "b", "c"), list("c", "d"), new Set(["b"]))).toEqual(list("c", "b", "d"));
    expect(mergeQueue(list("a", "b"), list("b"), new Set())).toEqual(list("b"));
  });
});

describe("composer windows", () => {
  const open = (windows: DockWindow[], request: Parameters<typeof openWindow>[1], key: string) => openWindow(windows, request, key);

  it("keeps two at most, closing the oldest", () => {
    let result = open([], { kind: "nuova" }, "1");
    result = open(result.windows, { kind: "nuova" }, "2");
    expect(result.closed).toBeNull();
    result = open(result.windows, { kind: "nuova" }, "3");
    expect(result.closed?.key).toBe("1");
    expect(result.windows.map((w) => w.key)).toEqual(["2", "3"]);
  });

  it("brings back the window already writing that email", () => {
    let windows = open([], { kind: "risposta", replyToMessageId: "m1" }, "1").windows;
    windows = updateWindow(windows, "1", { minimised: true, draftId: "d1" });
    const again = open(windows, { kind: "risposta", replyToMessageId: "m1" }, "2");
    expect(again.windows).toHaveLength(1);
    expect(again.windows[0].minimised).toBe(false);
    expect(open(windows, { kind: "nuova", draftId: "d1" }, "3").windows).toHaveLength(1);
    expect(open(windows, { kind: "inoltro", replyToMessageId: "m1" }, "4").windows).toHaveLength(2);
    expect(closeWindow(windows, "1")).toEqual([]);
  });

  it("links to the full page on a phone", () => {
    expect(composeHref({ kind: "risposta", accountId: "a1", replyToMessageId: "m1" })).toBe(
      "/posta/scrivi?tipo=risposta&casella=a1&messaggio=m1",
    );
    expect(composeHref({ kind: "nuova", draftId: "d1" })).toBe("/posta/scrivi?bozza=d1");
  });
});
