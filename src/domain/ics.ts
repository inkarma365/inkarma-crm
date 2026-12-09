import { projectHref } from "./paths";
import { type EventKind } from "./calendar";
import type { Locale } from "@/i18n/locales";
import notifyCalendar from "@/i18n/messages/notify-calendar";
import { tFor } from "@/i18n/translate";
import { addDaysKey, romeDateKey } from "./rome-time";

/**
 * RFC 5545 calendar feed. Only what a phone calendar needs: title (with workspace prefix and job
 * code), times, kind, a link back to the CRM. Never customer data: the feed URL is a bearer link.
 */
export type IcsEvent = {
  id: string;
  title: string;
  kind: EventKind;
  startsAt: Date;
  endsAt: Date | null;
  allDay: boolean;
  /** Categories of the linked project (labels only; empty without a project). */
  categories?: { label: string; labelHr?: string | null }[];
  job: { id: string; code: string } | null;
  /** Last edit, when known: emitted as LAST-MODIFIED and a growing SEQUENCE (Outlook/Thunderbird). */
  updatedAt?: Date | null;
};

/** SEQUENCE epoch: seconds since 2020-01-01Z stay below 2^31 until 2088. */
const SEQUENCE_EPOCH = Date.UTC(2020, 0, 1);

const CRLF = "\r\n";
const MAX_OCTETS = 75;

/** TEXT value escaping (§3.3.11): backslash, semicolon, comma, newline; other controls dropped. */
export function escapeIcsText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/[\u0000-\u001f\u007f]/g, "");
}

/** Folds a content line at 75 octets (§3.1); never splits a UTF-8 character. */
export function foldIcsLine(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0)!;
    const n = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4; // UTF-8 octets
    if (bytes + n > MAX_OCTETS) {
      out.push(cur);
      cur = " ";
      bytes = 1; // continuation lines start with a space
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join(CRLF);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 20261202T090000Z */
function utcStamp(d: Date): string {
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

/** Rome calendar date as DATE value: 20261202 */
function dateValue(key: string): string {
  return key.replace(/-/g, "");
}

/** "Consegna sito · PRJ-2026-0001" (the code once, only when the title does not already carry it). */
export function icsSummary(e: Pick<IcsEvent, "title" | "job">): string {
  const code = e.job && !e.title.includes(e.job.code) ? ` · ${e.job.code}` : "";
  return `${e.title}${code}`;
}

export function buildIcs(
  events: IcsEvent[],
  calName: string,
  opts: { baseUrl?: string; now?: Date; /** Language of the feed's owner (kind names, "Progetto"); default Italian. */ locale?: Locale } = {},
): string {
  const locale = opts.locale ?? "it";
  const t = tFor(notifyCalendar, locale);
  const kindLabel = (k: EventKind) => tFor(notifyCalendar, locale)(`kind.${k}`);
  const categoryLabel = (c: { label: string; labelHr?: string | null }) => (locale === "hr" ? (c.labelHr ?? c.label) : c.label);
  const base = (opts.baseUrl ?? "").replace(/\/+$/, "");
  const stamp = utcStamp(opts.now ?? new Date());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//inKarma//CRM//IT",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calName)}`,
    "X-WR-TIMEZONE:Europe/Rome",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const e of events) {
    const startKey = romeDateKey(e.startsAt);
    lines.push("BEGIN:VEVENT", `UID:${e.id}@inkarma-crm`, `DTSTAMP:${stamp}`);
    if (e.updatedAt) {
      lines.push(
        `LAST-MODIFIED:${utcStamp(e.updatedAt)}`,
        `SEQUENCE:${Math.max(0, Math.floor((e.updatedAt.getTime() - SEQUENCE_EPOCH) / 1000))}`,
      );
    }
    if (e.allDay) {
      const endKey = e.endsAt && e.endsAt > e.startsAt ? romeDateKey(e.endsAt) : addDaysKey(startKey, 1);
      lines.push(`DTSTART;VALUE=DATE:${dateValue(startKey)}`, `DTEND;VALUE=DATE:${dateValue(endKey)}`);
    } else {
      lines.push(`DTSTART:${utcStamp(e.startsAt)}`);
      if (e.endsAt && e.endsAt > e.startsAt) lines.push(`DTEND:${utcStamp(e.endsAt)}`);
    }
    lines.push(`SUMMARY:${escapeIcsText(icsSummary(e))}`);
    const desc = [
      kindLabel(e.kind),
      e.job ? t("ics.project", { code: e.job.code }) : null,
      e.categories?.length ? e.categories.map(categoryLabel).join(", ") : null,
    ].filter(Boolean);
    lines.push(`DESCRIPTION:${escapeIcsText(desc.join(" · "))}`);
    if (base) {
      const url = e.job ? `${base}${projectHref(e.job.id)}` : `${base}/calendario?d=${startKey}`;
      lines.push(`URL:${url}`);
    }
    lines.push(`CATEGORIES:${[kindLabel(e.kind), ...(e.categories ?? []).map(categoryLabel)].map(escapeIcsText).join(",")}`, "TRANSP:OPAQUE", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldIcsLine).join(CRLF) + CRLF;
}
