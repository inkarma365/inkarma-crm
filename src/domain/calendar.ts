import { format } from "date-fns";
import { makeFormat } from "@/i18n/format";
import type { Locale } from "@/i18n/locales";
import calendarCore from "@/i18n/messages/calendar-core";
import { tFor } from "@/i18n/translate";
import { isWorkspace, WORKSPACES } from "./catalog";
import {
  addDaysKey,
  addMonthsKey,
  isDateKey,
  keyToLocalDate,
  minutesOfRomeDay,
  monthStartKey,
  romeDateKey,
  romeTime,
  romeToUtc,
  startOfWeekKey,
} from "./rome-time";

/** Same list as `EVENT_KINDS` in db/schema (kept here so client code does not import drizzle). */
export const EVENT_KINDS = ["consegna", "appuntamento", "scadenza", "promemoria"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const EVENT_KIND_LABELS: Record<EventKind, string> = {
  consegna: "Consegna",
  appuntamento: "Appuntamento",
  scadenza: "Scadenza",
  promemoria: "Promemoria",
};

/** Draft defaults per kind: a deadline is a whole day, the rest last this many minutes. */
export const KIND_DURATION: Record<EventKind, number | "allDay"> = {
  consegna: 30,
  appuntamento: 60,
  scadenza: "allDay",
  promemoria: 30,
};

export const CAL_VIEWS = ["mese", "settimana", "agenda"] as const;
export type CalView = (typeof CAL_VIEWS)[number];
/** Whose events: everyone, mine, or one person's (user id). */
export type CalWho = "tutti" | "miei" | (string & {});

/** Agenda length in days. */
export const AGENDA_DAYS = 14;

/**
 * `?vista=&d=&filtro=miei&persona=<id>&categoria=<id>&categoria=<id>` → validated state. `view: null` =
 * automatic (Agenda on phones, Month on desktop). `who`: "tutti", "miei" or a user id (the page checks
 * it against the active users). `categoryIds`: well-formed ids (the page checks them against the
 * catalog); the legacy `?ws=web|mkt` / `?filtro=web|mkt` map to the categories that replaced them.
 */
export function parseCalendarParams(
  sp: Record<string, string | string[] | undefined>,
  today: string,
): { view: CalView | null; date: string; who: CalWho; categoryIds: string[] } {
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const v = one(sp.vista);
  const d = one(sp.d);
  const f = one(sp.filtro);
  const p = one(sp.persona);
  const legacy = [one(sp.ws), f].find((x): x is string => !!x && isWorkspace(x));
  const raw = sp.categoria === undefined ? [] : Array.isArray(sp.categoria) ? sp.categoria : [sp.categoria];
  const categoryIds = [...new Set(raw.filter((c) => /^[a-z0-9_]{1,60}$/.test(c)))].slice(0, 20);
  if (categoryIds.length === 0 && legacy && isWorkspace(legacy)) categoryIds.push(WORKSPACES[legacy].categoryId);
  const person = p && p !== "tutti" && p !== "miei" && /^[A-Za-z0-9_-]{1,100}$/.test(p) ? p : null;
  return {
    view: CAL_VIEWS.includes(v as CalView) ? (v as CalView) : null,
    date: isDateKey(d) ? d : today,
    who: f === "miei" ? "miei" : (person ?? "tutti"),
    categoryIds,
  };
}

/** Minimal shape the view math needs. */
export type CalendarItem = { id: string; startsAt: Date; endsAt: Date | null; allDay: boolean };

/** Weeks (Monday first) covering the month of `key`. */
export function monthWeeks(key: string): string[][] {
  const first = monthStartKey(key);
  const next = addMonthsKey(key, 1);
  const weeks: string[][] = [];
  for (let w = startOfWeekKey(first); w < next; w = addDaysKey(w, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDaysKey(w, i)));
  }
  return weeks;
}

/** Days shown by a view (end exclusive) and the matching UTC range (Rome midnights). */
export function viewRange(view: CalView, key: string): { startKey: string; endKey: string; from: Date; to: Date } {
  let startKey: string;
  let endKey: string;
  if (view === "mese") {
    const weeks = monthWeeks(key);
    startKey = weeks[0][0];
    endKey = addDaysKey(weeks.at(-1)![6], 1);
  } else if (view === "settimana") {
    startKey = startOfWeekKey(key);
    endKey = addDaysKey(startKey, 7);
  } else {
    startKey = key;
    endKey = addDaysKey(key, AGENDA_DAYS);
  }
  return { startKey, endKey, from: romeToUtc(startKey), to: romeToUtc(endKey) };
}

/** Where prev / next lead from `key` in a view. */
export function shiftKey(view: CalView, key: string, dir: 1 | -1): string {
  if (view === "mese") return addMonthsKey(key, dir);
  return addDaysKey(key, dir * (view === "settimana" ? 7 : AGENDA_DAYS));
}

/** Rome days an event touches (end exclusive, so an all-day event ending at midnight stays on its day). */
export function eventDayKeys(e: CalendarItem): string[] {
  const first = romeDateKey(e.startsAt);
  const lastInstant = e.endsAt && e.endsAt > e.startsAt ? new Date(e.endsAt.getTime() - 1) : e.startsAt;
  const last = romeDateKey(lastInstant);
  const keys = [first];
  for (let k = first; k < last && keys.length < 366; ) {
    k = addDaysKey(k, 1);
    keys.push(k);
  }
  return keys;
}

function compareItems(a: CalendarItem, b: CalendarItem): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  return a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id);
}

/** Events per Rome day within [startKey, endKey), each day sorted (all-day first, then by start). */
export function groupByDay<T extends CalendarItem>(items: T[], startKey: string, endKey: string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const e of items) {
    for (const k of eventDayKeys(e)) {
      if (k < startKey || k >= endKey) continue;
      const list = map.get(k);
      if (list) list.push(e);
      else map.set(k, [e]);
    }
  }
  for (const list of map.values()) list.sort(compareItems);
  return map;
}

export type TimedBlock<T extends CalendarItem> = { item: T; startMin: number; endMin: number; lane: number; lanes: number };

/**
 * Timed events of day `key` as wall-clock minute spans (clipped to the day) in side-by-side lanes
 * when they overlap. Minutes are Rome wall time, so 10:00 is 600 on DST change days too.
 */
export function timedLayout<T extends CalendarItem>(items: T[], key: string): TimedBlock<T>[] {
  const blocks = items
    .filter((e) => !e.allDay && eventDayKeys(e).includes(key))
    .map((item) => {
      const startMin = romeDateKey(item.startsAt) < key ? 0 : minutesOfRomeDay(item.startsAt);
      const end = item.endsAt && item.endsAt > item.startsAt ? item.endsAt : null;
      const endMin = !end ? Math.min(startMin + 30, 1440) : romeDateKey(end) > key ? 1440 : minutesOfRomeDay(end);
      return { item, startMin, endMin: Math.max(endMin, startMin + 1), lane: 0, lanes: 1 };
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin || a.item.id.localeCompare(b.item.id));

  let cluster: typeof blocks = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];
  const close = () => {
    for (const b of cluster) b.lanes = laneEnds.length;
    cluster = [];
    laneEnds = [];
  };
  for (const b of blocks) {
    if (b.startMin >= clusterEnd) close();
    let lane = laneEnds.findIndex((end) => end <= b.startMin);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(b.endMin);
    } else laneEnds[lane] = b.endMin;
    b.lane = lane;
    cluster.push(b);
    clusterEnd = Math.max(clusterEnd, b.endMin);
  }
  close();
  return blocks;
}

/** Week grid hours: 08–20, widened to fit earlier or later events. */
export function hourBounds(blocks: { startMin: number; endMin: number }[]): { from: number; to: number } {
  let from = 8;
  let to = 20;
  for (const b of blocks) {
    from = Math.min(from, Math.floor(b.startMin / 60));
    to = Math.max(to, Math.ceil(b.endMin / 60));
  }
  return { from, to: Math.min(to, 24) };
}

// --- labels (Italian by default; date-fns locale on timezone-free local dates built from Rome day keys) ---

const DATE_FNS_LOCALE: Record<Locale, ReturnType<typeof makeFormat>["dateFnsLocale"]> = {
  it: makeFormat("it").dateFnsLocale,
  hr: makeFormat("hr").dateFnsLocale,
};

export function dayLabel(key: string, pattern = "EEEE d MMMM", locale: Locale = "it"): string {
  return format(keyToLocalDate(key), pattern, { locale: DATE_FNS_LOCALE[locale] });
}

/** "24 dicembre 2026" from a Rome day key `YYYY-MM-DD` (project delivery date). */
export function deadlineLabel(key: string): string {
  return dayLabel(key, "d MMMM yyyy");
}

/** Short due date: "ven 12 dic" within the year of `today`, "12 dic 2027" otherwise. */
export function shortDayLabel(key: string, today: string, locale: Locale = "it"): string {
  return dayLabel(key, key.slice(0, 4) === today.slice(0, 4) ? "EEE d MMM" : "d MMM yyyy", locale);
}

/** "10:00–11:00", "10:00" or "Tutto il giorno". */
export function eventTimeLabel(e: CalendarItem, locale: Locale = "it"): string {
  if (e.allDay) return tFor(calendarCore, locale)("allDay");
  const start = romeTime(e.startsAt);
  return e.endsAt && e.endsAt > e.startsAt ? `${start}–${romeTime(e.endsAt)}` : start;
}

/** "mer 2 dic, 10:00–11:00" / "mer 2 dic, tutto il giorno" (notifications, summaries). */
export function eventWhenLabel(e: CalendarItem, locale: Locale = "it"): string {
  const day = dayLabel(romeDateKey(e.startsAt), "EEE d MMM", locale);
  return `${day}, ${e.allDay ? tFor(calendarCore, locale)("whenAllDay") : eventTimeLabel(e, locale)}`;
}
