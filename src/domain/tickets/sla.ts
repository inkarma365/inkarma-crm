/**
 * SLA in business hours (DESIGN «SLA in orario lavorativo»). Pure, Europe/Rome wall time,
 * DST-correct: the opening and closing instants of each day come from `romeToUtc`, so a day's
 * business time is real elapsed time between them.
 */
import {
  addDaysKey,
  isTime,
  romeDateKey,
  romeTime,
  romeToUtc,
  splitKey,
  weekdayIndex,
} from "../rome-time";
import type { Locale } from "../../i18n/locales.ts";
import format from "../../i18n/messages/tickets-format.ts";
import { tFor } from "../../i18n/translate.ts";
import type { TicketBusinessHours, TicketPriority, TicketSettings } from "./types";

const HOUR_MS = 3_600_000;
/** Days scanned before giving up (a calendar with no business day at all). */
const MAX_SCAN_DAYS = 800;
/** Share of the time consumed from which a ticket is «a_rischio». */
export const SLA_AT_RISK_RATIO = 0.8;

/** Business calendar, or plain calendar time (`"24x7"`). */
export type SlaConfig = TicketBusinessHours | "24x7";

// ── Italian holidays ─────────────────────────────────────────────────────────────────────────

/** Easter Sunday of `year` (Meeus/Jones/Butcher): `{ month: 1-12, day }`. */
export function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

const FIXED_HOLIDAYS = ["01-01", "01-06", "04-25", "05-01", "06-02", "08-15", "11-01", "12-08", "12-25", "12-26"];
const holidayCache = new Map<number, Set<string>>();

function holidaysOf(year: number): Set<string> {
  let set = holidayCache.get(year);
  if (!set) {
    set = new Set(FIXED_HOLIDAYS.map((md) => `${String(year).padStart(4, "0")}-${md}`));
    const e = easterSunday(year);
    const monday = new Date(Date.UTC(year, e.month - 1, e.day + 1));
    set.add(`${String(year).padStart(4, "0")}-${String(monday.getUTCMonth() + 1).padStart(2, "0")}-${String(monday.getUTCDate()).padStart(2, "0")}`);
    holidayCache.set(year, set);
  }
  return set;
}

/** Italian national holiday (including Easter Monday) on this Rome day key. */
export function isItalianHoliday(key: string): boolean {
  return holidaysOf(splitKey(key)[0]).has(key);
}

// ── Business calendar ────────────────────────────────────────────────────────────────────────

/** JS weekday (0 = Sunday … 6 = Saturday) of a day key. */
function jsWeekday(key: string): number {
  return (weekdayIndex(key) + 1) % 7;
}

/** True when the day is a working day of the calendar. */
export function isBusinessDay(key: string, cfg: TicketBusinessHours): boolean {
  return cfg.days.includes(jsWeekday(key)) && !(cfg.holidays && isItalianHoliday(key));
}

/** Opening and closing instants (ms) of the day, or null when it is not a working day. */
export function businessWindow(key: string, cfg: TicketBusinessHours): [number, number] | null {
  if (!isBusinessDay(key, cfg)) return null;
  if (!isTime(cfg.start) || !isTime(cfg.end)) return null;
  const open = romeToUtc(key, cfg.start).getTime();
  const close = romeToUtc(key, cfg.end).getTime();
  return close > open ? [open, close] : null;
}

/** True when `date` falls inside business hours (opening included, closing excluded). */
export function isBusinessTime(date: Date, cfg: TicketBusinessHours): boolean {
  const w = businessWindow(romeDateKey(date), cfg);
  const t = date.getTime();
  return !!w && t >= w[0] && t < w[1];
}

/**
 * The instant reached after `ms` of business time starting at `start` (waiting for the next opening
 * when `start` is outside business hours). Ending exactly at closing time stays at closing time.
 * `ms <= 0` returns `start`.
 */
export function addBusinessMs(start: Date, ms: number, cfg: TicketBusinessHours): Date {
  if (ms <= 0) return start;
  let remaining = ms;
  const from = start.getTime();
  let key = romeDateKey(start);
  for (let i = 0; i < MAX_SCAN_DAYS; i++, key = addDaysKey(key, 1)) {
    const w = businessWindow(key, cfg);
    if (!w) continue;
    const s = Math.max(from, w[0]);
    if (s >= w[1]) continue;
    const available = w[1] - s;
    if (remaining <= available) return new Date(s + remaining);
    remaining -= available;
  }
  return new Date(from + ms); // no business day at all: plain calendar time
}

/** Business milliseconds between two instants (0 when `b <= a`). */
export function businessMsBetween(a: Date, b: Date, cfg: TicketBusinessHours): number {
  const from = a.getTime();
  const to = b.getTime();
  if (to <= from) return 0;
  let total = 0;
  let key = romeDateKey(a);
  const lastKey = romeDateKey(b);
  for (let i = 0; i < 3700; i++, key = addDaysKey(key, 1)) {
    const w = businessWindow(key, cfg);
    if (w) total += Math.max(0, Math.min(to, w[1]) - Math.max(from, w[0]));
    if (key >= lastKey) break;
  }
  return total;
}

// ── Due dates ────────────────────────────────────────────────────────────────────────────────

/** Calendar used for a priority: calendar hours for an urgent ticket with `urgent24x7`, else business hours. */
export function slaCalendar(priority: TicketPriority | number, settings: Pick<TicketSettings, "businessHours" | "sla">): SlaConfig {
  return priority === 3 && settings.sla.urgent24x7 ? "24x7" : settings.businessHours;
}

function addIn(start: Date, hours: number, cfg: SlaConfig): Date {
  return cfg === "24x7" ? new Date(start.getTime() + hours * HOUR_MS) : addBusinessMs(start, hours * HOUR_MS, cfg);
}

/** Due dates of a ticket of `priority` that starts at `start` (`confirmedAt` for the web, `createdAt` for email). */
export function slaDueDates(
  priority: TicketPriority | number,
  start: Date,
  settings: Pick<TicketSettings, "businessHours" | "sla">,
): { firstResponseDueAt: Date; resolutionDueAt: Date } {
  const p = Math.min(3, Math.max(0, Math.trunc(priority)));
  const cfg = slaCalendar(p, settings);
  return {
    firstResponseDueAt: addIn(start, settings.sla.firstResponseHours[p], cfg),
    resolutionDueAt: addIn(start, settings.sla.resolutionHours[p], cfg),
  };
}

/**
 * The resolution due date after a priority change, keeping the shift the finished pauses already
 * gave: the time between the budget of the old priority (from `start`) and the current due date is
 * carried over onto the budget of the new one. Without pauses it is just the new budget.
 */
export function resolutionDueAfterPriorityChange(
  currentDue: Date | null,
  oldPriority: TicketPriority | number,
  newPriority: TicketPriority | number,
  start: Date,
  settings: Pick<TicketSettings, "businessHours" | "sla">,
): Date {
  const fresh = slaDueDates(newPriority, start, settings).resolutionDueAt;
  if (!currentDue) return fresh;
  const oldBase = slaDueDates(oldPriority, start, settings).resolutionDueAt;
  if (currentDue.getTime() <= oldBase.getTime()) return fresh;
  const shiftMs = spanMs(oldBase, currentDue, slaCalendar(oldPriority, settings));
  const cfg = slaCalendar(newPriority, settings);
  return cfg === "24x7" ? new Date(fresh.getTime() + shiftMs) : addBusinessMs(fresh, shiftMs, cfg);
}

// ── State ────────────────────────────────────────────────────────────────────────────────────

export type SlaStateName = "ok" | "a_rischio" | "scaduto" | "in_pausa" | "rispettato";

export type SlaTicket = {
  status: string;
  priority: number;
  createdAt: Date;
  confirmedAt: Date | null;
  firstResponseDueAt: Date | null;
  firstResponseAt: Date | null;
  resolutionDueAt: Date | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
};

export type SlaInfo = {
  state: SlaStateName;
  /** The deadline the state refers to (`null` = none: spam, not confirmed, no due date). */
  kind: "prima_risposta" | "risoluzione" | null;
  dueAt: Date | null;
  /** Business (or calendar) ms left; negative when overdue; null without a deadline. */
  remainingMs: number | null;
  /** 0..1+ share of the time consumed. */
  consumed: number | null;
};

const NONE: SlaInfo = { state: "ok", kind: null, dueAt: null, remainingMs: null, consumed: null };

function spanMs(a: Date, b: Date, cfg: SlaConfig): number {
  return cfg === "24x7" ? b.getTime() - a.getTime() : businessMsBetween(a, b, cfg);
}

/**
 * Where the ticket stands against its SLA at `now`:
 * - not confirmed / spam: `ok` without a deadline;
 * - resolved or closed: `rispettato` when both deadlines were met, else `scaduto`;
 * - waiting for the customer: `in_pausa` for the resolution deadline only; the first-response
 *   deadline keeps running until the first reply is given;
 * - active: the first-response deadline until the first reply, then the resolution one: `scaduto`
 *   past it, `a_rischio` from 80% of the time consumed, else `ok`.
 * `consumed` is `1 - remaining/total` (a pause lengthens `total`, so it reads slightly low after one).
 */
export function slaInfo(t: SlaTicket, now: Date, settings: Pick<TicketSettings, "businessHours" | "sla">): SlaInfo {
  if (t.status === "da_confermare" || t.status === "spam") return NONE;
  const cfg = slaCalendar(t.priority, settings);
  if (t.status === "risolto" || t.status === "chiuso") {
    const doneAt = t.resolvedAt ?? t.closedAt;
    const firstAt = t.firstResponseAt ?? doneAt;
    const late =
      (t.firstResponseDueAt && firstAt && firstAt.getTime() > t.firstResponseDueAt.getTime()) ||
      (t.resolutionDueAt && doneAt && doneAt.getTime() > t.resolutionDueAt.getTime());
    return { state: late ? "scaduto" : "rispettato", kind: null, dueAt: null, remainingMs: null, consumed: null };
  }
  const waiting = t.status === "in_attesa_cliente";
  const firstPending = !t.firstResponseAt && !!t.firstResponseDueAt;
  const kind = firstPending ? "prima_risposta" : t.resolutionDueAt ? "risoluzione" : null;
  const dueAt = firstPending ? t.firstResponseDueAt : t.resolutionDueAt;
  // waiting pauses the resolution deadline only: the first reply is still owed to the customer
  if (waiting && !firstPending) return { state: "in_pausa", kind, dueAt, remainingMs: null, consumed: null };
  if (!kind || !dueAt) return NONE;
  const start = t.confirmedAt ?? t.createdAt;
  if (now.getTime() >= dueAt.getTime()) {
    return { state: "scaduto", kind, dueAt, remainingMs: -spanMs(dueAt, now, cfg), consumed: 1 };
  }
  const remaining = spanMs(now, dueAt, cfg);
  const total = spanMs(start, dueAt, cfg);
  const consumed = total > 0 ? Math.min(1, Math.max(0, 1 - remaining / total)) : 1;
  return { state: consumed >= SLA_AT_RISK_RATIO ? "a_rischio" : "ok", kind, dueAt, remainingMs: remaining, consumed };
}

/** Just the state of `slaInfo`. */
export function slaState(t: SlaTicket, now: Date, settings: Pick<TicketSettings, "businessHours" | "sla">): SlaStateName {
  return slaInfo(t, now, settings).state;
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────

const WEEKDAYS_IT = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
const MONTHS_IT = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];

// i18n: customer-facing
/**
 * «entro oggi alle 17:00», «entro domani alle 12:00», «entro lunedì alle 10:00» (up to 6 days
 * ahead), «entro il 12 gennaio» (further); «al più presto» when `dueAt` is not in the future.
 */
export function promiseText(dueAt: Date, now: Date): string {
  if (dueAt.getTime() <= now.getTime()) return "al più presto";
  const todayKey = romeDateKey(now);
  const dueKey = romeDateKey(dueAt);
  const time = romeTime(dueAt);
  if (dueKey === todayKey) return `entro oggi alle ${time}`;
  if (dueKey === addDaysKey(todayKey, 1)) return `entro domani alle ${time}`;
  for (let i = 2; i <= 6; i++) {
    if (dueKey === addDaysKey(todayKey, i)) return `entro ${WEEKDAYS_IT[weekdayIndex(dueKey)]} alle ${time}`;
  }
  const [, m, d] = splitKey(dueKey);
  return `entro il ${d === 1 ? "1°" : d} ${MONTHS_IT[m - 1]}`;
}

/** Short duration for the desk («2 h», «1 g 3 h», «35 min»); `ms` is taken as an absolute value. */
export function formatSlaDuration(ms: number, locale: Locale = "it"): string {
  const t = tFor(format, locale);
  const abs = Math.abs(ms);
  const minutes = Math.round(abs / 60_000);
  if (minutes < 60) return `${minutes} min`; // unit symbols are the same in both languages
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest ? t("duration.daysHours", { days, hours: rest }) : t("duration.days", { count: days });
}
