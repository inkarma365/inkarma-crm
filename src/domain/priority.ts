/**
 * Home "Da fare" ordering (Task 15b): pure, shared by the server and tests. Days are Europe/Rome
 * calendar days (rome-time), never blocks of 24 hours.
 */
import { shortDayLabel } from "./calendar";
import type { CategoryRef } from "./categories";
import type { Urgency } from "./intake";
import { daysBetweenKeys, romeDateKey, romeDaysSince } from "./rome-time";
import { STATUS_LABELS, type Status } from "./status";

export type TodoJob = {
  kind: "job";
  id: string;
  code: string;
  /** The project's categories (the first one gives the colour). */
  categories: CategoryRef[];
  status: Status;
  urgency: Urgency;
  statusChangedAt: Date;
  /** Rome day of the project's due date: the earlier of its `deadline` and its next linked event (or the latest past one), or null. */
  dueDay: string | null;
  /** Short customer name ("Mario R.", or the company). */
  customer: string;
  /** Project name. */
  title: string;
  next: Status | null;
  /** Open tasks on the job, whoever they are assigned to. */
  openTasks: number;
  /** wa.me reminder for jobs waiting on the customer (null: no valid phone). */
  whatsappUrl?: string | null;
  /** Follow-up reminder for a quote awaiting an answer (see domain/quote-follow-up). */
  quoteHint?: { tone: "warn" | "info"; text: string };
};

export type TodoTask = {
  kind: "task";
  id: string;
  title: string;
  /** Rome day `YYYY-MM-DD`. */
  dueDate: string | null;
  createdAt: Date;
  createdById: string;
  assigneeId: string;
  /** Name of the person who assigned it, when it was not the assignee. */
  assignedBy: string | null;
  job: { id: string; code: string; categories: CategoryRef[]; urgency: Urgency } | null;
};

export type TodoItem = TodoJob | TodoTask;
export type PinKind = TodoItem["kind"];
export type Pin = { id: string; kind: PinKind; refId: string; position: number };
export type ItemRef = { kind: PinKind; refId: string };
/** One saved place of the user's own "Da fare" order. */
export type OrderEntry = ItemRef & { position: number };
/** The two lists of the home the user can reorder. */
export type ReorderList = "pinned" | "todo";

export const itemKey = (kind: PinKind, refId: string) => `${kind}:${refId}`;

export type Ranked<T extends TodoItem = TodoItem> = T & {
  score: number;
  /** Why it sits where it does, in Italian: "Urgente", "Scade oggi", "Ferma da 5 gg"… */
  reasons: string[];
  /** Own urgency, or the job's for a linked task. */
  urgency: Urgency;
  /**
   * Counted by the app icon badge, once per row: a job that is an emergency, overdue or due today;
   * a task that is itself overdue or due today (a job's emergency is not inherited here, or one
   * emergency job with three tasks would count four times).
   */
  alert: boolean;
  /** Task due date with no due reason (2+ days away): "ven 12 dic" / "12 dic 2027". */
  dueLabel: string | null;
  /** The pin, when the user pinned it. */
  pinId: string | null;
};

export type RankedTodo = { pinned: Ranked[]; todo: Ranked[]; waiting: Ranked[] };

export const URGENCY_POINTS: Record<Urgency, number> = { emergenza: 100, priorita: 50, standard: 0 };
export const DUE_POINTS = { overdue: 80, today: 60, tomorrow: 30 } as const;
export const AGE_POINTS_PER_DAY = 2;
export const AGE_POINTS_MAX = 30;

/** Jobs waiting on the customer: listed apart, never scored. */
export const WAITING_STATUSES: readonly Status[] = ["proposta_inviata", "in_revisione"];

const URGENCY_REASON: Partial<Record<Urgency, string>> = { emergenza: "Urgente", priorita: "Alta" };

/** "1 giorno", "4 gg". */
export function daysLabel(n: number): string {
  return n === 1 ? "1 giorno" : `${n} gg`;
}

export { romeDaysSince };

function dueReason(dueDay: string, today: string): { points: number; reason: string | null; alert: boolean } {
  const d = daysBetweenKeys(today, dueDay);
  if (d < 0) return { points: DUE_POINTS.overdue, reason: `Scaduta da ${daysLabel(-d)}`, alert: true };
  if (d === 0) return { points: DUE_POINTS.today, reason: "Scade oggi", alert: true };
  if (d === 1) return { points: DUE_POINTS.tomorrow, reason: "Scade domani", alert: false };
  return { points: 0, reason: null, alert: false };
}

function since(item: TodoItem): Date {
  return item.kind === "job" ? item.statusChangedAt : item.createdAt;
}

function score(item: TodoItem, now: Date): Omit<Ranked, keyof TodoItem | "pinId"> & { dueReason: string | null } {
  const today = romeDateKey(now);
  const urgency = item.kind === "job" ? item.urgency : (item.job?.urgency ?? "standard");
  const reasons: string[] = [];
  let points = URGENCY_POINTS[urgency];
  // tasks: only their own due date alerts (see Ranked.alert)
  let alert = item.kind === "job" && urgency === "emergenza";
  if (URGENCY_REASON[urgency]) reasons.push(URGENCY_REASON[urgency]!);

  const dueDay = item.kind === "job" ? item.dueDay : item.dueDate;
  let dueText: string | null = null;
  let dueLabel: string | null = null;
  if (dueDay) {
    const due = dueReason(dueDay, today);
    points += due.points;
    alert ||= due.alert;
    dueText = due.reason;
    if (due.reason) reasons.push(due.reason);
    else if (item.kind === "task") dueLabel = shortDayLabel(dueDay, today);
  }

  const age = romeDaysSince(since(item), now);
  points += Math.min(AGE_POINTS_MAX, age * AGE_POINTS_PER_DAY);
  if (age >= 1) reasons.push(`${item.kind === "job" ? "Ferma" : "Aperta"} da ${daysLabel(age)}`);
  return { score: points, reasons, urgency, alert, dueLabel, dueReason: dueText };
}

function waitingReason(item: TodoJob, now: Date): string {
  const d = romeDaysSince(item.statusChangedAt, now);
  return `${STATUS_LABELS[item.status]} ${d === 0 ? "da oggi" : `da ${daysLabel(d)}`}`;
}

/** Waiting on the customer. */
const isWaiting = (item: TodoItem): item is TodoJob =>
  item.kind === "job" && WAITING_STATUSES.includes(item.status);

/** Older first; then a stable id order. */
function byAge(a: TodoItem, b: TodoItem): number {
  return since(a).getTime() - since(b).getTime() || a.id.localeCompare(b.id);
}

/**
 * The user's own order over an already scored list: saved items in their saved order, every other
 * one (arrived after the last drag) just above the first item it outranks, so a new emergency
 * still surfaces. `sorted` is the automatic order.
 */
function applyOrder(sorted: Ranked[], order: OrderEntry[]): Ranked[] {
  const place = new Map(order.map((o) => [itemKey(o.kind, o.refId), o.position]));
  const of = (x: Ranked) => place.get(itemKey(x.kind, x.id));
  const out = sorted.filter((x) => of(x) !== undefined).sort((a, b) => of(a)! - of(b)!);
  if (out.length === 0) return sorted;
  for (const item of sorted) {
    if (of(item) !== undefined) continue;
    const i = out.findIndex((x) => x.score < item.score);
    out.splice(i === -1 ? out.length : i, 0, item);
  }
  return out;
}

/**
 * Splits the list: `pinned` in the user's order (pins without a matching item are ignored),
 * `waiting` (projects in proposta inviata / in revisione, longest wait first) and `todo` by score
 * (urgency, due day, age), ties to the item waiting longest; `order` (drag and drop) overrides it.
 */
export function rankTodo(items: TodoItem[], pins: Pin[], now: Date, order: OrderEntry[] = []): RankedTodo {
  const pinOf = new Map(pins.map((p) => [itemKey(p.kind, p.refId), p]));
  const pinned: { item: Ranked; position: number }[] = [];
  const todo: Ranked[] = [];
  const waiting: Ranked[] = [];
  for (const item of items) {
    const pin = pinOf.get(itemKey(item.kind, item.id));
    const { dueReason: due, ...s } = score(item, now);
    // waiting on the customer: nothing to do now, so no badge (pinned or not); the due date still shows
    if (isWaiting(item)) Object.assign(s, { reasons: [waitingReason(item, now), ...(due ? [due] : [])], alert: false });
    const ranked = { ...item, ...s, pinId: pin?.id ?? null } as Ranked;
    if (pin) pinned.push({ item: ranked, position: pin.position });
    else if (isWaiting(item)) waiting.push(ranked);
    else todo.push(ranked);
  }
  pinned.sort((a, b) => a.position - b.position || a.item.id.localeCompare(b.item.id));
  todo.sort((a, b) => b.score - a.score || byAge(a, b));
  waiting.sort(byAge);
  return { pinned: pinned.map((p) => p.item), todo: applyOrder(todo, order), waiting };
}

/** App icon badge: pinned and to-do rows flagged `alert` (each row counts once). */
export function badgeCount(r: Pick<RankedTodo, "pinned" | "todo">): number {
  return [...r.pinned, ...r.todo].filter((x) => x.alert).length;
}
