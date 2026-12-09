/** Name typed by a customer (quote answer, later signatures): shared by browser and server. */

import { vmsg } from "../i18n/zod.ts";
import domainMsg from "../i18n/messages/server-domain.ts";

export const NAME_MIN_LETTERS = 2;
export const NAME_MAX = 120;
export const NAME_ERROR = vmsg(domainMsg, "person.error");
export const NAME_TOO_LONG = vmsg(domainMsg, "person.tooLong", { max: NAME_MAX });

/** Line breaks and tabs: separators between words, turned into spaces before anything is stripped. */
const BREAKS = /[\t\n\v\f\r\u0085]/g;
/** Hangul fillers are \p{Lo} but invisible: they never count as letters. */
const HANGUL_FILLERS = /[\u115F\u1160\u3164\uFFA0]/g;

/**
 * Turns line breaks and tabs into spaces, removes control and format characters (\p{C}: zero-width
 * spaces, bidi marks, NUL…), collapses whitespace and trims. What remains is what gets stored.
 */
export function cleanPersonName(raw: string): string {
  return raw.replace(BREAKS, " ").replace(/\p{C}/gu, "").replace(/\s+/gu, " ").trim();
}

/**
 * A stored name made safe to show in one line: as `cleanPersonName`, with Hangul fillers (invisible
 * "letters") treated as spaces.
 */
export function displayPersonName(raw: string): string {
  return cleanPersonName(raw.replace(HANGUL_FILLERS, " "));
}

/** Italian error message, or null when the cleaned name has at least 2 letters and fits. */
export function personNameError(raw: string): string | null {
  const s = cleanPersonName(raw);
  const letters = s.replace(HANGUL_FILLERS, "").match(/\p{L}/gu)?.length ?? 0;
  if (letters < NAME_MIN_LETTERS) return NAME_ERROR;
  if (s.length > NAME_MAX) return NAME_TOO_LONG;
  return null;
}
