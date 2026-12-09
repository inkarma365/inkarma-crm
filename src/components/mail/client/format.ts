/** Pure formatting of the mail client: names, sizes, quotes, links, snooze times, folder tree. */
import { addDaysKey, romeDateKey, romeToUtc, startOfWeekKey, isDateKey, isTime } from "@/domain/rome-time";
import { SPECIAL_USE_ORDER, type Address, type SpecialUse } from "@/domain/mail/types";
import { INTL_TAG, type Locale } from "@/i18n/locales";
import mailClient from "@/i18n/messages/mail-client";
import { tFor } from "@/i18n/translate";

export const personName = (a: Address, locale: Locale = "it"): string =>
  a.name.trim() || a.address || tFor(mailClient, locale)("format.unknown");

export function initials(a: Address): string {
  const words = (a.name.trim() || a.address.split("@")[0]).split(/[\s._-]+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const first = (w: string) => ([...w].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? "").toUpperCase();
  if (!words.length) return "?";
  return words.length === 1 ? first(words[0]) : first(words[0]) + first(words.at(-1)!);
}

export function formatBytes(bytes: number, locale: Locale = "it"): string {
  if (bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString(INTL_TAG[locale], { maximumFractionDigits: 1 })} MB`;
}

/** «a me», «a me e altri 2», «a Mario Rossi e un altro»: the folded recipients of a message. */
export function recipientsSummary(to: Address[], cc: Address[], self: string, locale: Locale = "it"): string {
  const t = tFor(mailClient, locale);
  const all = [...to, ...cc];
  if (!all.length) return t("format.recipientsHidden");
  const mine = all.some((a) => a.address.toLowerCase() === self.toLowerCase());
  const first = mine ? t("format.recipientsMe") : personName(all[0], locale);
  const others = all.length - 1;
  if (!others) return t("format.recipientsTo", { name: first });
  if (others === 1) return t("format.recipientsToOne", { name: first });
  return t.plural("format.recipientsToMany", others, { name: first });
}

export type TextBlock = { quoted: boolean; text: string };

const QUOTE_INTRO = /^(il giorno .+ ha scritto:|il .+ ha scritto:|on .+ wrote:|-{2,}\s*(messaggio originale|original message|messaggio inoltrato|forwarded message)\s*-{2,})$/i;

/** Splits a plain text into what was written and the quoted parts (`>` lines and their header). */
export function splitQuoted(text: string): TextBlock[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const quoted = lines.map((line) => /^\s*>/.test(line));
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!QUOTE_INTRO.test(line)) continue;
    // «--- Messaggio originale ---»: everything after is the quoted email
    if (line.startsWith("-")) {
      quoted.fill(true, i);
      break;
    }
    let next = i + 1;
    while (next < lines.length && !lines[next].trim()) next++;
    if (quoted[next]) quoted.fill(true, i, next);
  }
  // blank lines between two quoted lines belong to the quote
  for (let i = 1; i < lines.length; i++) {
    if (quoted[i] || lines[i].trim() || !quoted[i - 1]) continue;
    let next = i;
    while (next < lines.length && !lines[next].trim()) next++;
    if (quoted[next]) quoted.fill(true, i, next);
  }
  const blocks: TextBlock[] = [];
  lines.forEach((line, i) => {
    const last = blocks.at(-1);
    if (last && last.quoted === quoted[i]) last.text += `\n${line}`;
    else blocks.push({ quoted: quoted[i], text: line });
  });
  return blocks.map((b) => ({ ...b, text: b.text.replace(/^\n+|\n+$/g, "") })).filter((b) => b.text);
}

export type TextPiece = { text: string; href?: string };

const LINK = /\b(https?:\/\/[^\s<>"'`]+|www\.[^\s<>"'`]+\.[^\s<>"'`]+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,})/giu;
const TRAILING = /[.,;:!?)\]}»’”]+$/;

/** Web addresses and email addresses of a plain text as links; everything else stays text. */
export function linkify(text: string): TextPiece[] {
  const pieces: TextPiece[] = [];
  let from = 0;
  for (const m of text.matchAll(LINK)) {
    let found = m[0];
    const tail = TRAILING.exec(found)?.[0] ?? "";
    // «(vedi https://example.com/a_(b))»: keep a closing bracket that has its opening one
    const keep = tail.startsWith(")") && found.slice(0, -tail.length).includes("(") ? 1 : 0;
    found = found.slice(0, found.length - tail.length + keep);
    if (m.index > from) pieces.push({ text: text.slice(from, m.index) });
    const href = /^https?:/i.test(found) ? found : /^www\./i.test(found) ? `https://${found}` : `mailto:${found}`;
    pieces.push({ text: found, href });
    from = m.index + found.length;
  }
  if (from < text.length) pieces.push({ text: text.slice(from) });
  return pieces;
}

export type SnoozeOption = { id: string; label: string; hint: string; at: Date };

const weekday = (locale: Locale) =>
  new Intl.DateTimeFormat(INTL_TAG[locale], { timeZone: "Europe/Rome", weekday: "short", day: "numeric", month: "short" });

/** «Oggi 18:00» (only before then), «Domani 9:00», «Lunedì 9:00». */
export function snoozeOptions(now: Date, locale: Locale = "it"): SnoozeOption[] {
  const t = tFor(mailClient, locale);
  const hint = weekday(locale);
  const today = romeDateKey(now);
  const make = (id: string, label: string, key: string, time: string): SnoozeOption => {
    const when = romeToUtc(key, time);
    return { id, label, hint: `${hint.format(when)}, ${time.replace(/^0/, "")}`, at: when };
  };
  const options: SnoozeOption[] = [];
  // an hour of margin: «oggi 18:00» at 17:55 is not a postponement
  if (now.getTime() < romeToUtc(today, "17:00").getTime()) options.push(make("oggi", t("format.snoozeToday"), today, "18:00"));
  const tomorrow = addDaysKey(today, 1);
  options.push(make("domani", t("format.snoozeTomorrow"), tomorrow, "09:00"));
  const monday = addDaysKey(startOfWeekKey(today), 7);
  if (monday !== tomorrow) options.push(make("lunedi", t("format.snoozeMonday"), monday, "09:00"));
  return options;
}

/** A `datetime-local` value read as Rome wall time; null when it is not one. */
export function romeInputToDate(value: string): Date | null {
  const [key, time] = value.split("T");
  const hhmm = time?.slice(0, 5);
  return isDateKey(key) && isTime(hhmm) ? romeToUtc(key, hhmm) : null;
}

/** «lunedì 15 dicembre» for a `YYYY-MM-DD` deadline. */
export function formatDay(key: string, locale: Locale = "it"): string {
  if (!isDateKey(key)) return key;
  return new Intl.DateTimeFormat(INTL_TAG[locale], { timeZone: "Europe/Rome", weekday: "long", day: "numeric", month: "long" }).format(
    romeToUtc(key, "12:00"),
  );
}

type TreeFolder = { id: string; path: string; name: string; delimiter: string; specialUse: SpecialUse };

/**
 * The folders of a mailbox for the rail: the special ones first in the given order, then the others
 * indented under their parents.
 */
export function folderTree<F extends TreeFolder>(folders: F[]): { folder: F; depth: number }[] {
  const special = folders
    .filter((f) => f.specialUse !== "altro")
    .sort((a, b) => SPECIAL_USE_ORDER.indexOf(a.specialUse) - SPECIAL_USE_ORDER.indexOf(b.specialUse));
  const others = folders.filter((f) => f.specialUse === "altro").sort((a, b) => a.path.localeCompare(b.path, "it"));
  const paths = new Set(others.map((f) => f.path));
  const depthOf = (f: F) => {
    if (!f.delimiter) return 0;
    const parts = f.path.split(f.delimiter);
    let depth = 0;
    for (let i = 1; i < parts.length; i++) if (paths.has(parts.slice(0, i).join(f.delimiter))) depth++;
    return depth;
  };
  return [...special.map((folder) => ({ folder, depth: 0 })), ...others.map((folder) => ({ folder, depth: depthOf(folder) }))];
}

export type FileKind = "immagine" | "pdf" | "foglio" | "documento" | "archivio" | "audio" | "video" | "file";

export function fileKind(mime: string, filename: string): FileKind {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (mime.startsWith("image/")) return "immagine";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  if (["xls", "xlsx", "ods", "csv"].includes(ext)) return "foglio";
  if (["doc", "docx", "odt", "rtf", "txt", "p7m"].includes(ext)) return "documento";
  if (["zip", "rar", "7z", "gz", "tar"].includes(ext)) return "archivio";
  return "file";
}

/** What the attachment route serves inline (images other than SVG, and PDF). */
export const canOpenInline = (mime: string): boolean =>
  mime === "application/pdf" || (mime.startsWith("image/") && !mime.includes("svg"));

/** Inline images already shown inside the HTML are not listed again below it. */
export function listedAttachments<A extends { inline: boolean; cid?: string; mime: string }>(attachments: A[], hasHtml: boolean): A[] {
  return attachments.filter((a) => !(hasHtml && a.inline && a.cid && a.mime.startsWith("image/")));
}

type ThreadLike<M> = { account: { email: string }; messages: M[] };
type MessageLike = { id: string; folderUse: SpecialUse; from: Address };

export const isOutgoing = (m: MessageLike, accountEmail: string): boolean =>
  m.folderUse === "sent" || m.from.address.toLowerCase() === accountEmail.toLowerCase();

/** The email the actions of the reader are about: the latest one received, else the latest one. */
export function focusMessage<M extends MessageLike>(thread: ThreadLike<M>): M {
  return thread.messages.findLast((m) => !isOutgoing(m, thread.account.email)) ?? thread.messages.at(-1)!;
}
