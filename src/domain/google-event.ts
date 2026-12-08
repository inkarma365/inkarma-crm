import { createHash } from "node:crypto";
import type { Locale } from "@/i18n/locales";
import notifyCalendar from "@/i18n/messages/notify-calendar";
import { tFor } from "@/i18n/translate";
import { KIND_DURATION, type EventKind } from "./calendar";
import { projectHref } from "./paths";
import { addDaysKey, daysBetweenKeys, isDateKey, romeDateKey, romeTime, romeToUtc, TZ } from "./rome-time";

/**
 * CRM event <-> Google Calendar event mapping. Pure: no I/O, no clock, so every rule (ids, time
 * zones, reminders, hash) is unit tested. Rome wall time is the only zone the CRM knows.
 */

/** Subset of a CalendarEvent (server/events.ts) the mapping needs; structural to keep the domain free of server imports. */
export type GoogleSourceEvent = {
  id: string;
  title: string;
  kind: EventKind;
  startsAt: Date;
  endsAt: Date | null;
  allDay: boolean;
  /** Categories of the linked project (empty without one). */
  categories?: { label: string; labelHr?: string | null }[];
  job: { id: string; code: string; customer: string } | null;
  assignees: { id: string; name: string }[];
};

export type ReminderPrefs = { timedReminderMin: number | null; allDayReminderMin: number | null };

export type GoogleTime = { date?: string | null; dateTime?: string | null; timeZone?: string | null };

/** What we send to Google (insert adds `id`, patch uses `patchBody`). */
export type GooglePayload = {
  status: "confirmed";
  summary: string;
  description: string;
  start: GoogleTime;
  end: GoogleTime;
  reminders: { useDefault: false; overrides: { method: "popup"; minutes: number }[] };
  colorId: string;
  extendedProperties: { private: { crmEventId: string; crm: "inkarma" } };
  source: { title: string; url: string };
};

/** The fields of a Google event we read. */
export type GoogleEvent = {
  id: string;
  etag?: string;
  status?: "confirmed" | "tentative" | "cancelled";
  summary?: string;
  start?: GoogleTime;
  end?: GoogleTime;
  recurrence?: string[];
  recurringEventId?: string;
  updated?: string;
  extendedProperties?: { private?: Record<string, string> };
};

/** Same shape as `EventInput` (events.ts) restricted to what Google can change. */
export type CrmShape = { title: string; allDay: boolean; date: string; startTime?: string; endTime?: string };

/** Fixed colour per kind (Google event colours): consegna red, scadenza orange, appuntamento blue, promemoria yellow. */
export const KIND_COLOR_ID: Record<EventKind, string> = { consegna: "11", scadenza: "6", appuntamento: "9", promemoria: "5" };

export const TITLE_MAX = 120;
// i18n: data (placeholder written into the stored title)
export const UNTITLED = "(senza titolo)";

/** Deterministic Google id: the CRM uuid without dashes (hex is valid base32hex, 5-1024 chars). */
export function googleIdFor(crmId: string): string {
  return crmId.replaceAll("-", "").toLowerCase();
}

/** Exclusive end of a timed event: `endsAt`, or start + the kind's default length. */
function timedEnd(e: Pick<GoogleSourceEvent, "kind" | "startsAt" | "endsAt">): Date {
  if (e.endsAt && e.endsAt > e.startsAt) return e.endsAt;
  const d = KIND_DURATION[e.kind];
  return new Date(e.startsAt.getTime() + (typeof d === "number" ? d : 30) * 60_000);
}

/** End day (exclusive) of an all-day event: at least the day after the start. */
function allDayEndKey(e: Pick<GoogleSourceEvent, "startsAt" | "endsAt">): string {
  const first = romeDateKey(e.startsAt);
  const last = e.endsAt ? romeDateKey(e.endsAt) : first;
  return last > first ? last : addDaysKey(first, 1);
}

function describe(e: GoogleSourceEvent, baseUrl: string, forUserId?: string, locale: Locale = "it"): { text: string; url: string } {
  const t = tFor(notifyCalendar, locale);
  const base = baseUrl.replace(/\/+$/, "");
  const url = e.job ? `${base}${projectHref(e.job.id)}` : `${base}/calendario?d=${romeDateKey(e.startsAt)}`;
  const lines: string[] = [t(`kind.${e.kind}`)];
  if (e.job) {
    lines.push(
      e.job.customer
        ? t("google.projectWithCustomer", { code: e.job.code, customer: e.job.customer })
        : t("google.project", { code: e.job.code }),
    );
  }
  if (e.categories?.length) {
    const list = e.categories.map((c) => (locale === "hr" ? (c.labelHr ?? c.label) : c.label)).join(", ");
    lines.push(t("google.categories", { list }));
  }
  const others = e.assignees.filter((a) => a.id !== forUserId).map((a) => a.name);
  if (others.length) lines.push(t("google.with", { list: others.join(", ") }));
  lines.push(t("google.openCrm", { url }));
  return { text: lines.join("\n"), url };
}

/**
 * The Google event for a CRM event. Timed: UTC `dateTime` with the Rome zone name; all-day:
 * Rome `date` keys (end exclusive on both sides). `summary` is the plain title: a prefix would
 * have to be stripped again when the title is edited on the phone. `forUserId` leaves that user
 * out of the "Con:" line.
 */
export function toGooglePayload(
  e: GoogleSourceEvent,
  prefs: ReminderPrefs,
  baseUrl: string,
  forUserId?: string,
  /** Language of the user the Google calendar belongs to (description lines); default Italian. */
  locale: Locale = "it",
): GooglePayload {
  const { text, url } = describe(e, baseUrl, forUserId, locale);
  const minutes = e.allDay ? prefs.allDayReminderMin : prefs.timedReminderMin;
  return {
    status: "confirmed",
    summary: e.title,
    description: text,
    start: e.allDay
      ? { date: romeDateKey(e.startsAt) }
      : { dateTime: e.startsAt.toISOString(), timeZone: TZ },
    end: e.allDay ? { date: allDayEndKey(e) } : { dateTime: timedEnd(e).toISOString(), timeZone: TZ },
    reminders: { useDefault: false, overrides: minutes == null ? [] : [{ method: "popup", minutes }] },
    colorId: KIND_COLOR_ID[e.kind],
    extendedProperties: { private: { crmEventId: e.id, crm: "inkarma" } },
    source: { title: "inKarma CRM", url },
  };
}

/**
 * Body for events.patch: patch merges nested objects, so switching between all-day and timed
 * needs the other keys explicitly nulled (otherwise Google keeps a stale `date` next to `dateTime`).
 */
export function patchBody(p: GooglePayload): Record<string, unknown> {
  const side = (t: GoogleTime) => (t.date ? { date: t.date, dateTime: null, timeZone: null } : { dateTime: t.dateTime, timeZone: t.timeZone, date: null });
  return { ...p, start: side(p.start), end: side(p.end) };
}

function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => [k, stable(x)]),
    );
  }
  return v;
}

/** sha256 of the payload JSON with sorted keys: equal payloads, equal hash. */
export function hashOf(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(stable(payload))).digest("hex");
}

/** The comparable fields of a CRM event, in the same shape `fromGoogle` returns. */
export function toCrmShape(e: Pick<GoogleSourceEvent, "title" | "kind" | "startsAt" | "endsAt" | "allDay">): CrmShape {
  const date = romeDateKey(e.startsAt);
  if (e.allDay) return { title: e.title, allDay: true, date };
  return { title: e.title, allDay: false, date, startTime: romeTime(e.startsAt), endTime: romeTime(timedEnd(e)) };
}

export function sameShape(a: CrmShape, b: CrmShape): boolean {
  return a.title === b.title && a.allDay === b.allDay && a.date === b.date && a.startTime === b.startTime && a.endTime === b.endTime;
}

/** CRM title rules applied to a Google summary: trimmed, never empty, at most 120 chars (no lone surrogate left behind). */
export function titleFromGoogle(summary: string | undefined): string {
  let t = (summary ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (t.length > TITLE_MAX) {
    t = t.slice(0, TITLE_MAX);
    if (/[\ud800-\udbff]$/.test(t)) t = t.slice(0, -1);
    t = t.trim();
  }
  return t || UNTITLED;
}

const HAS_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i;

/** Instant of a Google `dateTime`. Without an offset the wall time is Rome's (only if the zone says so). */
function instantOf(t: GoogleTime | undefined): Date | null {
  const s = t?.dateTime;
  if (!s) return null;
  if (HAS_OFFSET.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (t?.timeZone && t.timeZone !== TZ) return null;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(s);
  return m && isDateKey(m[1]) ? romeToUtc(m[1], m[2]) : null;
}

/** True for events the CRM can never represent (recurring): Google keeps them to itself. */
export function isRecurring(g: Pick<GoogleEvent, "recurrence" | "recurringEventId">): boolean {
  return !!(g.recurrence?.length || g.recurringEventId);
}

/**
 * A Google event as CRM input fields (Rome time), or null when the CRM cannot hold it: recurring,
 * no start, a timed event over more than one Rome day, an all-day one over more than one day.
 */
export function fromGoogle(g: GoogleEvent): CrmShape | null {
  if (isRecurring(g) || !g.start) return null;
  const title = titleFromGoogle(g.summary);
  if (g.start.date) {
    if (!isDateKey(g.start.date)) return null;
    const end = g.end?.date ?? addDaysKey(g.start.date, 1);
    if (!isDateKey(end) || daysBetweenKeys(g.start.date, end) !== 1) return null;
    return { title, allDay: true, date: g.start.date };
  }
  const start = instantOf(g.start);
  const end = instantOf(g.end);
  if (!start || !end || end <= start) return null;
  // The CRM keeps a timed event inside one Rome day (even ending exactly at the next midnight)
  if (romeDateKey(start) !== romeDateKey(end)) return null;
  return { title, allDay: false, date: romeDateKey(start), startTime: romeTime(start), endTime: romeTime(end) };
}
