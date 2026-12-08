/**
 * Mailbox colours (docs/posta/UX.md «Francobolli») and the monogram on the stamp. Tailwind keeps
 * only whole class names, so every class below is written out: never build them from parts.
 *
 * Two changes from UX.md, both for the 4.5:1 text contrast it asks for (checked in
 * tests/unit/mail-colors.test.ts): `rosa` is a little darker (0.58 instead of 0.6), and in the dark
 * theme (lightness +0.1) the stamp text is dark on every colour.
 */
import type { MailboxColor } from "./types";

const WHITE = "oklch(1 0 0)";
const INK = "oklch(0.2 0 0)";

export type MailboxColorInfo = {
  key: MailboxColor;
  label: string;
  light: string;
  dark: string;
  /** Text on the stamp in the light / dark theme. */
  text: string;
  textDark: string;
};

// i18n: data (Italian source constants; the UI translates by `key`)
export const MAILBOX_COLORS: readonly MailboxColorInfo[] = [
  { key: "indaco", label: "Indaco", light: "oklch(0.55 0.15 270)", dark: "oklch(0.65 0.15 270)", text: WHITE, textDark: INK },
  { key: "prugna", label: "Prugna", light: "oklch(0.52 0.14 330)", dark: "oklch(0.62 0.14 330)", text: WHITE, textDark: INK },
  { key: "rosa", label: "Rosa", light: "oklch(0.58 0.16 10)", dark: "oklch(0.68 0.16 10)", text: WHITE, textDark: INK },
  { key: "ruggine", label: "Ruggine", light: "oklch(0.58 0.14 45)", dark: "oklch(0.68 0.14 45)", text: WHITE, textDark: INK },
  { key: "ocra", label: "Ocra", light: "oklch(0.68 0.13 85)", dark: "oklch(0.78 0.13 85)", text: INK, textDark: INK },
  { key: "oliva", label: "Oliva", light: "oklch(0.6 0.11 120)", dark: "oklch(0.7 0.11 120)", text: INK, textDark: INK },
  { key: "muschio", label: "Muschio", light: "oklch(0.55 0.11 155)", dark: "oklch(0.65 0.11 155)", text: WHITE, textDark: INK },
  { key: "mare", label: "Mare", light: "oklch(0.55 0.1 220)", dark: "oklch(0.65 0.1 220)", text: WHITE, textDark: INK },
  { key: "ardesia", label: "Ardesia", light: "oklch(0.5 0.03 250)", dark: "oklch(0.6 0.03 250)", text: WHITE, textDark: INK },
  { key: "terra", label: "Terra", light: "oklch(0.5 0.07 60)", dark: "oklch(0.6 0.07 60)", text: WHITE, textDark: INK },
];

/** The colour of a stored key; an unknown key falls back to the first colour. */
export function mailboxColor(key: string): MailboxColorInfo {
  return MAILBOX_COLORS.find((c) => c.key === key) ?? MAILBOX_COLORS[0];
}

/** Background of the stamp. */
export const STAMP_BG: Record<MailboxColor, string> = {
  indaco: "bg-[oklch(0.55_0.15_270)] dark:bg-[oklch(0.65_0.15_270)]",
  prugna: "bg-[oklch(0.52_0.14_330)] dark:bg-[oklch(0.62_0.14_330)]",
  rosa: "bg-[oklch(0.58_0.16_10)] dark:bg-[oklch(0.68_0.16_10)]",
  ruggine: "bg-[oklch(0.58_0.14_45)] dark:bg-[oklch(0.68_0.14_45)]",
  ocra: "bg-[oklch(0.68_0.13_85)] dark:bg-[oklch(0.78_0.13_85)]",
  oliva: "bg-[oklch(0.6_0.11_120)] dark:bg-[oklch(0.7_0.11_120)]",
  muschio: "bg-[oklch(0.55_0.11_155)] dark:bg-[oklch(0.65_0.11_155)]",
  mare: "bg-[oklch(0.55_0.1_220)] dark:bg-[oklch(0.65_0.1_220)]",
  ardesia: "bg-[oklch(0.5_0.03_250)] dark:bg-[oklch(0.6_0.03_250)]",
  terra: "bg-[oklch(0.5_0.07_60)] dark:bg-[oklch(0.6_0.07_60)]",
};

const ON_WHITE = "text-[oklch(1_0_0)] dark:text-[oklch(0.2_0_0)]";
const ON_INK = "text-[oklch(0.2_0_0)]";

/** Text (monogram) on the stamp. */
export const STAMP_TEXT: Record<MailboxColor, string> = {
  indaco: ON_WHITE,
  prugna: ON_WHITE,
  rosa: ON_WHITE,
  ruggine: ON_WHITE,
  ocra: ON_INK,
  oliva: ON_INK,
  muschio: ON_WHITE,
  mare: ON_WHITE,
  ardesia: ON_WHITE,
  terra: ON_WHITE,
};

/** Small function words skipped when looking for the second word of a monogram. */
const SKIPPED_WORDS = new Set(["a", "al", "con", "da", "dei", "del", "della", "delle", "di", "e", "ed", "i", "il", "in", "la", "le", "per", "su"]);

/**
 * «Amministrazione» → «Am», «Domini e hosting» → «Dh»: first letter upper, then the first letter of
 * the second meaningful word, else the second letter of the first; lower case.
 */
export function defaultMonogram(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length === 0) return "?";
  const [first, ...rest] = words;
  const second = rest.find((w) => !SKIPPED_WORDS.has(w.toLowerCase()));
  const head = [...first];
  const next = second ? [...second][0] : (head[1] ?? "");
  return head[0].toUpperCase() + next.toLowerCase();
}
