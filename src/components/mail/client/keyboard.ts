"use client";

/**
 * The keyboard map of the mail client (docs/posta/UX.md «Navigazione e scorciatoie globali»).
 * `resolveShortcut` and `ignoresShortcuts` are pure and tested; `useMailShortcuts` wires them to
 * the window. Never active while writing, or inside a dialog or menu.
 */
import { useEffect, useRef } from "react";

export type MailCommand =
  | "help"
  | "compose"
  | "search"
  | "next"
  | "prev"
  | "open"
  | "back"
  | "archive"
  | "trash"
  | "star"
  | "select"
  | "reply"
  | "replyAll"
  | "forward"
  | "assistant"
  | "spam"
  | "goInbox"
  | "goApprove"
  | "escape";

/**
 * The help list: `group` and `label` are keys of the `shortcuts` section of the `mail-client` catalog
 * (the dialog translates them); the key «poi» and «Invio» are words, translated when drawn.
 */
export type ShortcutGroup = "move" | "onEmail" | "write";
export type ShortcutLabel =
  | "next" | "prev" | "open" | "back" | "search" | "goInbox" | "goApprove"
  | "archive" | "trash" | "star" | "select" | "spam"
  | "compose" | "reply" | "replyAll" | "forward" | "assistant" | "help";

export const SHORTCUT_HELP: { group: ShortcutGroup; items: { keys: string[]; label: ShortcutLabel }[] }[] = [
  {
    group: "move",
    items: [
      { keys: ["j"], label: "next" },
      { keys: ["k"], label: "prev" },
      { keys: ["o", "Invio"], label: "open" },
      { keys: ["u"], label: "back" },
      { keys: ["/"], label: "search" },
      { keys: ["g", "poi", "i"], label: "goInbox" },
      { keys: ["g", "poi", "a"], label: "goApprove" },
    ],
  },
  {
    group: "onEmail",
    items: [
      { keys: ["e"], label: "archive" },
      { keys: ["#"], label: "trash" },
      { keys: ["s"], label: "star" },
      { keys: ["x"], label: "select" },
      { keys: ["!"], label: "spam" },
    ],
  },
  {
    group: "write",
    items: [
      { keys: ["c"], label: "compose" },
      { keys: ["r"], label: "reply" },
      { keys: ["a"], label: "replyAll" },
      { keys: ["f"], label: "forward" },
      { keys: ["i"], label: "assistant" },
      { keys: ["?"], label: "help" },
    ],
  },
];

const SINGLE: Record<string, MailCommand> = {
  "?": "help",
  "/": "search",
  "#": "trash",
  "!": "spam",
  c: "compose",
  j: "next",
  k: "prev",
  o: "open",
  u: "back",
  e: "archive",
  s: "star",
  x: "select",
  r: "reply",
  a: "replyAll",
  f: "forward",
  i: "assistant",
  Enter: "open",
  Escape: "escape",
};

const SYMBOLS = new Set(["?", "/", "#", "!"]);
const PREFIX_MS = 1500;

export type KeyInput = { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; altGraph?: boolean };

/** `g` waits for a second key. */
export type PrefixState = { at: number } | null;

export function resolveShortcut(input: KeyInput, prefix: PrefixState, now: number): { command: MailCommand | null; prefix: PrefixState } {
  const { key } = input;
  const none = { command: null, prefix: null };
  // modifiers belong to the browser; AltGr is how «#» is typed on an Italian keyboard
  const altGr = !!input.altGraph || (!!input.ctrlKey && !!input.altKey);
  if (input.metaKey || ((input.ctrlKey || input.altKey) && !(altGr && SYMBOLS.has(key)))) return none;
  if (prefix && now - prefix.at <= PREFIX_MS && !input.shiftKey) {
    if (key === "i") return { command: "goInbox", prefix: null };
    if (key === "a") return { command: "goApprove", prefix: null };
  }
  if (input.shiftKey && !SYMBOLS.has(key)) return none;
  if (key === "g") return { command: null, prefix: { at: now } };
  return { command: Object.hasOwn(SINGLE, key) ? SINGLE[key] : null, prefix: null };
}

type ElementLike = { tagName?: string; isContentEditable?: boolean; closest?: (selector: string) => unknown; getAttribute?: (name: string) => string | null };

const WRITING = "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='combobox']";
// the last one: the composer windows at the bottom right, whose buttons must not archive anything
// (the window also carries `data-mail-compose`, because its aria-label follows the language)
const OVERLAY = "[role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox'], [aria-label^='Scrittura:'], [data-mail-compose]";

/** True when the key belongs to what has the focus: a field, a dialog, a menu, or a button's Enter. */
export function ignoresShortcuts(target: unknown, key: string): boolean {
  const el = target as ElementLike | null;
  if (!el?.closest) return false;
  if (el.isContentEditable) return true;
  // checkboxes and radios are inputs that nobody types into
  const type = el.tagName === "INPUT" ? el.getAttribute?.("type") : null;
  if (type !== "checkbox" && type !== "radio" && el.closest(WRITING)) return true;
  if (el.closest(OVERLAY)) return true;
  return (key === "Enter" || key === " ") && !!el.closest("a[href], button, summary, [role='button'], [role='checkbox']");
}

const OPEN_OVERLAYS =
  "[data-slot='dialog-content'], [data-slot='alert-dialog-content'], [data-slot='sheet-content'], [data-slot='dropdown-menu-content']";

/** `handler` returns false when the command did nothing (the browser keeps the key). */
export function useMailShortcuts(handler: (command: MailCommand) => boolean | void): void {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    let prefix: PrefixState = null;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (ignoresShortcuts(e.target, e.key) || document.querySelector(OPEN_OVERLAYS)) {
        prefix = null;
        return;
      }
      const resolved = resolveShortcut(
        {
          key: e.key,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
          altGraph: e.getModifierState?.("AltGraph"),
        },
        prefix,
        e.timeStamp,
      );
      prefix = resolved.prefix;
      if (resolved.command && ref.current(resolved.command) !== false) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
