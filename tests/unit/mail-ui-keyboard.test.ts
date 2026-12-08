import { describe, expect, it } from "vitest";
import { ignoresShortcuts, resolveShortcut, SHORTCUT_HELP, type KeyInput } from "@/components/mail/client/keyboard";

const press = (key: string, extra: Partial<KeyInput> = {}) => resolveShortcut({ key, ...extra }, null, 0).command;

describe("mappa dei tasti della posta", () => {
  it("copre tutte le scorciatoie di UX.md", () => {
    const expected: Record<string, string> = {
      "?": "help",
      c: "compose",
      "/": "search",
      j: "next",
      k: "prev",
      o: "open",
      Enter: "open",
      u: "back",
      e: "archive",
      "#": "trash",
      s: "star",
      x: "select",
      r: "reply",
      a: "replyAll",
      f: "forward",
      i: "assistant",
      "!": "spam",
      Escape: "escape",
    };
    for (const [key, command] of Object.entries(expected)) expect(press(key), key).toBe(command);
    expect(press("z")).toBeNull();
    expect(press("constructor")).toBeNull();
  });

  it("g poi i / g poi a, solo entro poco tempo", () => {
    const first = resolveShortcut({ key: "g" }, null, 1000);
    expect(first.command).toBeNull();
    expect(resolveShortcut({ key: "i" }, first.prefix, 1500).command).toBe("goInbox");
    expect(resolveShortcut({ key: "a" }, first.prefix, 1500).command).toBe("goApprove");
    expect(resolveShortcut({ key: "a" }, first.prefix, 5000).command).toBe("replyAll");
  });

  it("lascia al browser le combinazioni con Ctrl, Cmd, Alt e le maiuscole", () => {
    expect(press("r", { ctrlKey: true })).toBeNull();
    expect(press("f", { metaKey: true })).toBeNull();
    expect(press("a", { altKey: true })).toBeNull();
    expect(press("E", { shiftKey: true })).toBeNull();
  });

  it("accetta i simboli che richiedono Maiusc o AltGr", () => {
    expect(press("?", { shiftKey: true })).toBe("help");
    expect(press("!", { shiftKey: true })).toBe("spam");
    expect(press("#", { ctrlKey: true, altKey: true })).toBe("trash");
    expect(press("#", { altGraph: true })).toBe("trash");
  });

  it("l'elenco di aiuto cita ogni tasto di azione", () => {
    const keys = SHORTCUT_HELP.flatMap((g) => g.items.flatMap((i) => i.keys));
    for (const key of ["?", "c", "/", "j", "k", "o", "u", "e", "#", "s", "x", "r", "a", "f", "i", "!", "g"]) {
      expect(keys).toContain(key);
    }
  });
});

/** An element that matches a selector list when one of its `matches` is part of it. */
function element(matches: string[], extra: { tagName?: string; type?: string; isContentEditable?: boolean } = {}) {
  return {
    tagName: extra.tagName ?? "DIV",
    isContentEditable: extra.isContentEditable ?? false,
    getAttribute: () => extra.type ?? null,
    closest: (selector: string) => (matches.some((m) => selector.split(", ").includes(m)) ? {} : null),
  };
}

describe("quando le scorciatoie tacciono", () => {
  it("mentre si scrive", () => {
    expect(ignoresShortcuts(element(["input"], { tagName: "INPUT", type: "search" }), "e")).toBe(true);
    expect(ignoresShortcuts(element(["textarea"], { tagName: "TEXTAREA" }), "e")).toBe(true);
    expect(ignoresShortcuts(element([], { isContentEditable: true }), "e")).toBe(true);
  });

  it("dentro dialoghi e menu", () => {
    expect(ignoresShortcuts(element(["[role='dialog']"]), "j")).toBe(true);
    expect(ignoresShortcuts(element(["[role='menu']"]), "j")).toBe(true);
    expect(ignoresShortcuts(element(["[aria-label^='Scrittura:']"], { tagName: "BUTTON" }), "e")).toBe(true);
  });

  it("Invio resta del bottone o del link che ha il focus, le lettere no", () => {
    const button = element(["button"], { tagName: "BUTTON" });
    expect(ignoresShortcuts(button, "Enter")).toBe(true);
    expect(ignoresShortcuts(button, "e")).toBe(false);
  });

  it("una casella di controllo non è un campo di testo", () => {
    expect(ignoresShortcuts(element(["input"], { tagName: "INPUT", type: "checkbox" }), "x")).toBe(false);
  });

  it("sulla pagina funzionano", () => {
    expect(ignoresShortcuts(element([]), "j")).toBe(false);
    expect(ignoresShortcuts(null, "j")).toBe(false);
  });
});
