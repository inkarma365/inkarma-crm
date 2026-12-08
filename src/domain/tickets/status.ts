/** Ticket state machine and the timestamp effects of a transition. Pure. */
import { addBusinessMs, businessMsBetween, type SlaConfig, slaCalendar } from "./sla";
import {
  ACTIVE_STATUSES,
  type TicketEventActor,
  type TicketPriority,
  type TicketSettings,
  type TicketStatus,
} from "./types";

export function isActive(status: TicketStatus): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(status);
}

/** Statuses a staff member (or the system) may move to, per current status. `spam` and `chiuso` are added below. */
const STAFF_TARGETS: Record<TicketStatus, readonly TicketStatus[]> = {
  da_confermare: ["spam"],
  nuovo: ["in_lavorazione", "in_attesa_cliente", "risolto", "chiuso", "spam"],
  in_lavorazione: ["nuovo", "in_attesa_cliente", "risolto", "chiuso", "spam"],
  in_attesa_cliente: ["nuovo", "in_lavorazione", "risolto", "chiuso", "spam"],
  risolto: ["nuovo", "in_lavorazione", "chiuso", "spam"],
  chiuso: ["nuovo", "in_lavorazione", "spam"],
  spam: ["nuovo"],
};

/** What the customer may do from the portal (or by writing). */
const CUSTOMER_TARGETS: Record<TicketStatus, readonly TicketStatus[]> = {
  da_confermare: ["nuovo"],
  nuovo: ["risolto"],
  in_lavorazione: ["risolto"],
  in_attesa_cliente: ["nuovo", "in_lavorazione", "risolto"],
  risolto: ["nuovo", "in_lavorazione"],
  chiuso: ["nuovo", "in_lavorazione"],
  spam: [],
};

/** Whether `from → to` is allowed for `actor`. The same status is never a transition. */
export function canTransition(from: TicketStatus, to: TicketStatus, actor: TicketEventActor): boolean {
  if (from === to) return false;
  if (actor === "cliente") return CUSTOMER_TARGETS[from].includes(to);
  if (actor === "ai") return to === "spam" && from !== "spam" && from !== "chiuso";
  return STAFF_TARGETS[from].includes(to);
}

type MessageTicket = {
  status: TicketStatus;
  assigneeId: string | null;
  closedAt: Date | null;
  resolvedAt?: Date | null;
  updatedAt?: Date | null;
};

export type CustomerMessageOutcome = {
  /** Status after the message (equals the current one when nothing changes). */
  status: TicketStatus;
  /** Moved out of `risolto`/`chiuso`: write a `riaperto` event. */
  reopened: boolean;
  /** Closed for more than `reopenDays`: the message starts a NEW ticket (`previousTicketId`). */
  newTicket: boolean;
};

const DAY_MS = 86_400_000;

/** What a customer message does to the ticket (DESIGN «Stati e regole»). */
export function nextStatusOnCustomerMessage(
  t: MessageTicket,
  now: Date,
  settings: Pick<TicketSettings, "reopenDays">,
): CustomerMessageOutcome {
  const back: TicketStatus = t.assigneeId ? "in_lavorazione" : "nuovo";
  switch (t.status) {
    case "in_attesa_cliente":
      return { status: back, reopened: false, newTicket: false };
    case "risolto":
      return { status: back, reopened: true, newTicket: false };
    case "chiuso": {
      const since = t.closedAt ?? t.resolvedAt ?? t.updatedAt ?? now;
      if (now.getTime() - since.getTime() > settings.reopenDays * DAY_MS) return { status: "nuovo", reopened: false, newTicket: true };
      return { status: back, reopened: true, newTicket: false };
    }
    default:
      return { status: t.status, reopened: false, newTicket: false };
  }
}

/** «Da rispondere»: active, the customer wrote and no staff reply is newer. */
export function needsReply(t: { status: TicketStatus; lastCustomerAt: Date | null; lastStaffAt: Date | null }): boolean {
  if (!isActive(t.status) || !t.lastCustomerAt) return false;
  return !t.lastStaffAt || t.lastCustomerAt.getTime() > t.lastStaffAt.getTime();
}

/** The columns a status change reads. */
export type TransitionTicket = {
  status: TicketStatus;
  priority: number;
  waitingSince: Date | null;
  resolutionDueAt: Date | null;
  /** Optional: absent counts as «no first reply yet». */
  firstResponseAt?: Date | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
};

/** The columns a status change writes (apply with `db.update(ticket).set(patch)`). */
export type TransitionPatch = {
  status: TicketStatus;
  updatedAt: Date;
  waitingSince: Date | null;
  resolutionDueAt?: Date | null;
  slaWarnedAt?: Date | null;
  slaBreachedAt?: Date | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  resolvedNoticeAt?: Date | null;
  noticeAttempts?: number;
};

/**
 * Pure effect of moving `t` to `to` at `now`:
 * - `resolvedAt`/`closedAt` set on entering their status and cleared on leaving (a `risolto → chiuso`
 *   keeps `resolvedAt`: the ticket was resolved);
 * - entering `in_attesa_cliente` stores `waitingSince`; leaving it shifts `resolutionDueAt` by the
 *   business time spent waiting (only if it was still ahead of `waitingSince`) and clears the SLA warnings;
 * - the customer resolving it themselves sets `resolvedNoticeAt = now` (no email is due);
 * - leaving `risolto`/`chiuso` for an active status clears `resolvedNoticeAt` (the notice is due again).
 * Does not check `canTransition`.
 */
export function transitionPatch(
  t: TransitionTicket,
  to: TicketStatus,
  actor: TicketEventActor,
  now: Date,
  settings: Pick<TicketSettings, "businessHours" | "sla">,
): TransitionPatch {
  const from = t.status;
  const patch: TransitionPatch = {
    status: to,
    updatedAt: now,
    waitingSince: to === "in_attesa_cliente" ? (from === "in_attesa_cliente" ? t.waitingSince : now) : null,
    resolvedAt: t.resolvedAt,
    closedAt: t.closedAt,
  };

  if (from === "in_attesa_cliente" && t.waitingSince) {
    const shifted = shiftDueForPause(t.resolutionDueAt, t.waitingSince, now, t.priority as TicketPriority, settings);
    if (shifted && t.resolutionDueAt && shifted.getTime() !== t.resolutionDueAt.getTime()) {
      patch.resolutionDueAt = shifted;
      // the marks belong to the first-response deadline until the first reply: that one never paused, so
      // clearing them would warn twice for the same due date
      if (t.firstResponseAt) {
        patch.slaWarnedAt = null;
        patch.slaBreachedAt = null;
      }
    }
  }

  if (to === "risolto") patch.resolvedAt = now;
  else if (to !== "chiuso") patch.resolvedAt = null;
  patch.closedAt = to === "chiuso" ? now : null;

  if (to === "risolto" && actor === "cliente") {
    patch.resolvedNoticeAt = now;
    patch.noticeAttempts = 0;
  } else if (to === "risolto") {
    patch.resolvedNoticeAt = null;
    patch.noticeAttempts = 0;
  } else if (isActive(to) && (from === "risolto" || from === "chiuso")) {
    patch.resolvedNoticeAt = null;
    patch.noticeAttempts = 0;
  }
  return patch;
}

/**
 * `resolutionDueAt` after a pause from `waitingSince` to `now`: shifted by the business time spent
 * waiting (calendar time for a 24x7 urgent ticket); unchanged when the due date was already behind
 * `waitingSince`. Null stays null.
 */
export function shiftDueForPause(
  dueAt: Date | null,
  waitingSince: Date,
  now: Date,
  priority: TicketPriority,
  settings: Pick<TicketSettings, "businessHours" | "sla">,
): Date | null {
  if (!dueAt || dueAt.getTime() <= waitingSince.getTime()) return dueAt;
  const cfg: SlaConfig = slaCalendar(priority, settings);
  if (cfg === "24x7") return new Date(dueAt.getTime() + Math.max(0, now.getTime() - waitingSince.getTime()));
  return addBusinessMs(dueAt, businessMsBetween(waitingSince, now, cfg), cfg);
}

/** A web request never confirmed by the customer is cleaned up after this many hours (see the worker). */
export const UNCONFIRMED_HOURS = 48;

/**
 * A web request the customer never confirmed (double opt-in), whatever its status is now (it may have
 * been marked spam): for staff it is treated like `da_confermare`.
 */
export function isNeverConfirmed(t: { channel: string; confirmedAt: Date | null }): boolean {
  return t.channel === "web" && !t.confirmedAt;
}

/** Older than the cleanup threshold: the worker deletes it, so it cannot come back from spam. */
export function isUnconfirmedExpired(t: { createdAt: Date }, now: Date): boolean {
  return now.getTime() - t.createdAt.getTime() > UNCONFIRMED_HOURS * 3_600_000;
}
