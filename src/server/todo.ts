import { and, asc, count, eq, inArray, isNull, max } from "drizzle-orm";
import type { Db } from "@/db/client";
import { job, jobAssignee, quoteLink, task, todoOrder, todoPin, user } from "@/db/schema";
import { labelCustomerName } from "@/domain/documents";
import { displayPersonName } from "@/domain/person-name";
import {
  badgeCount,
  itemKey,
  rankTodo,
  WAITING_STATUSES,
  type ItemRef,
  type OrderEntry,
  type Pin,
  type PinKind,
  type Ranked,
  type ReorderList,
  type TodoItem,
  type TodoJob,
  type TodoTask,
} from "@/domain/priority";
import { quoteFollowUp, type QuoteHint } from "@/domain/quote-follow-up";
import { addDaysKey, romeDateKey, romeToUtc } from "@/domain/rome-time";
import { isTerminal, suggestedNext } from "@/domain/status";
import { loadJobCatalogs } from "@/server/categories";
import { userError } from "@/server/errors";
import { jobDueByJob, listEvents, type CalendarEvent } from "@/server/events";
import { listJobs } from "@/server/job-list";
import { getSettings } from "@/server/settings";
import { currentStatusWhatsAppUrls } from "@/server/status";
import msg from "@/i18n/messages/server-core";
import { ref, renderRef } from "@/i18n/ref";
import storedMessages from "@/i18n/messages/server-stored";
import type { Locale } from "@/i18n/locales";
import { tFor } from "@/i18n/translate";

export const PIN_INVALID = renderRef(ref(msg, "todo.pinInvalid"), "it");

export type TodoData = {
  /** My calendar events of today (Rome). */
  todayEvents: CalendarEvent[];
  pinned: Ranked[];
  todo: Ranked[];
  waiting: Ranked[];
  /** "Da fare" is in the user's own order (drag and drop), not the automatic one. */
  manualOrder: boolean;
  /** My open jobs per category id (a project with two categories counts in both). */
  counts: Record<string, number>;
  /** My open jobs. */
  openJobs: number;
  /** App icon badge: overdue, due today or emergency items in pinned + todo. */
  badgeCount: number;
};

/** "Mario R." for people, the company name for companies; line breaks and invisible fillers dropped. */
function shortCustomer(c: { kind: string; name: string; companyName: string | null }): string {
  return labelCustomerName({
    kind: c.kind,
    name: displayPersonName(c.name),
    companyName: c.companyName ? displayPersonName(c.companyName) : null,
  });
}

/** Reminders for my jobs whose current quote version awaits an answer (proposta_inviata, no response yet). */
function quoteHints(db: Db, jobIds: string[], now: Date, locale: Locale): Map<string, QuoteHint> {
  const out = new Map<string, QuoteHint>();
  if (jobIds.length === 0) return out;
  const validityDays = getSettings(db).quote.validityDays;
  const rows = db
    .select({ id: job.id, response: job.quoteResponse, sentAt: quoteLink.sentAt, firstOpenedAt: quoteLink.firstOpenedAt })
    .from(job)
    .innerJoin(quoteLink, and(eq(quoteLink.jobId, job.id), eq(quoteLink.version, job.quoteVersion)))
    .where(and(inArray(job.id, jobIds), eq(job.status, "proposta_inviata")))
    .all();
  for (const r of rows) {
    if (r.response) continue;
    const hint = quoteFollowUp(r, now, validityDays, locale);
    if (hint) out.set(r.id, hint);
  }
  return out;
}

/** My list: open jobs assigned to me, my open tasks (tasks of closed jobs are frozen: left out). */
function myItems(db: Db, userId: string, now: Date, baseUrl?: string, locale: Locale = "it"): { items: TodoItem[]; jobs: TodoJob[] } {
  // every open job of mine (no list cap: a dropped job would vanish from the home and the badge)
  const rows = listJobs(db, { assigneeId: userId, status: "aperte", locale }, null);
  const jobIds = rows.map((r) => r.id);
  // a past consegna / appuntamento is history: only a missed "scadenza" makes a job overdue
  const due = jobDueByJob(db, jobIds, now, { overdueKinds: ["scadenza"] });
  const waitingUrls = baseUrl
    ? currentStatusWhatsAppUrls(db, rows.filter((r) => WAITING_STATUSES.includes(r.status)).map((r) => r.id), baseUrl)
    : null;
  const hints = quoteHints(db, jobIds, now, locale);
  const openTasks = new Map(
    jobIds.length
      ? db
          .select({ jobId: task.jobId, n: count() })
          .from(task)
          .where(and(inArray(task.jobId, jobIds), isNull(task.doneAt)))
          .groupBy(task.jobId)
          .all()
          .map((r) => [r.jobId!, r.n])
      : [],
  );
  const jobs: TodoJob[] = rows.map((r) => {
    const d = due.get(r.id);
    return {
      kind: "job",
      id: r.id,
      code: r.code,
      categories: r.categories,
      status: r.status,
      urgency: r.urgency,
      statusChangedAt: r.statusChangedAt,
      dueDay: [r.deadline, d ? romeDateKey(d.startsAt) : null].filter((x): x is string => !!x).sort()[0] ?? null,
      customer: shortCustomer(r.customer),
      title: r.title,
      next: suggestedNext(r.status),
      openTasks: openTasks.get(r.id) ?? 0,
      ...(hints.has(r.id) ? { quoteHint: hints.get(r.id) } : {}),
      ...(waitingUrls?.has(r.id) ? { whatsappUrl: waitingUrls.get(r.id) ?? null } : {}),
    };
  });

  const taskRows = db
    .select({
      task,
      jobCode: job.code,
      jobUrgency: job.urgency,
      jobStatus: job.status,
      creator: user.name,
    })
    .from(task)
    .leftJoin(job, eq(job.id, task.jobId))
    .leftJoin(user, eq(user.id, task.createdById))
    .where(and(eq(task.assigneeId, userId), isNull(task.doneAt)))
    .orderBy(asc(task.createdAt))
    .all();
  const taskJobCats = loadJobCatalogs(db, taskRows.flatMap((r) => (r.task.jobId ? [r.task.jobId] : [])), locale);
  const tasks: TodoTask[] = taskRows
    .filter((r) => !r.jobStatus || !isTerminal(r.jobStatus))
    .map(({ task: t, jobCode, jobUrgency, creator }) => ({
      kind: "task",
      id: t.id,
      title: t.title,
      dueDate: t.dueDate,
      createdAt: t.createdAt,
      createdById: t.createdById,
      assigneeId: t.assigneeId,
      assignedBy: t.createdById !== userId ? (creator ?? tFor(storedMessages, locale)("person.removedUser")) : null,
      job: t.jobId && jobCode && jobUrgency ? { id: t.jobId, code: jobCode, categories: taskJobCats.get(t.jobId)?.categories ?? [], urgency: jobUrgency } : null,
    }));
  return { items: [...jobs, ...tasks], jobs };
}

function userPins(db: Db, userId: string): Pin[] {
  return db
    .select({ id: todoPin.id, kind: todoPin.kind, refId: todoPin.refId, position: todoPin.position })
    .from(todoPin)
    .where(eq(todoPin.userId, userId))
    .orderBy(asc(todoPin.position), asc(todoPin.id))
    .all();
}

function userOrder(db: Db, userId: string): OrderEntry[] {
  return db
    .select({ kind: todoOrder.kind, refId: todoOrder.refId, position: todoOrder.position })
    .from(todoOrder)
    .where(eq(todoOrder.userId, userId))
    .all();
}

/**
 * The home list of `userId`. Pins whose item left the list (closed or unassigned job, completed or
 * deleted task) are ignored, not deleted: reopening brings the item back where it was pinned.
 * `baseUrl` adds the WhatsApp reminder link to the jobs waiting on the customer.
 */
export function getTodo(db: Db, userId: string, now: Date, opts: { baseUrl?: string; locale?: Locale } = {}): TodoData {
  const { items, jobs } = myItems(db, userId, now, opts.baseUrl, opts.locale);
  const order = userOrder(db, userId);
  const ranked = rankTodo(items, userPins(db, userId), now, order);
  const saved = new Set(order.map((o) => itemKey(o.kind, o.refId)));
  const today = romeDateKey(now);
  const counts: Record<string, number> = {};
  for (const j of jobs) for (const c of j.categories) counts[c.id] = (counts[c.id] ?? 0) + 1;
  return {
    todayEvents: listEvents(db, { from: romeToUtc(today), to: romeToUtc(addDaysKey(today, 1)), userId, locale: opts.locale }),
    ...ranked,
    manualOrder: ranked.todo.some((x) => saved.has(itemKey(x.kind, x.id))),
    counts,
    openJobs: jobs.length,
    badgeCount: badgeCount(ranked),
  };
}

/** Is the item in `userId`'s list right now? */
function inMyList(db: Db, userId: string, kind: PinKind, refId: string): boolean {
  if (kind === "job") {
    const r = db
      .select({ status: job.status })
      .from(job)
      .innerJoin(jobAssignee, and(eq(jobAssignee.jobId, job.id), eq(jobAssignee.userId, userId)))
      .where(eq(job.id, refId))
      .get();
    return !!r && !isTerminal(r.status);
  }
  const r = db
    .select({ doneAt: task.doneAt, assigneeId: task.assigneeId, jobStatus: job.status })
    .from(task)
    .leftJoin(job, eq(job.id, task.jobId))
    .where(eq(task.id, refId))
    .get();
  return !!r && !r.doneAt && r.assigneeId === userId && (!r.jobStatus || !isTerminal(r.jobStatus));
}

/** Pins at the end of the pinned list; pinning twice changes nothing. */
export function pinItem(db: Db, userId: string, kind: PinKind, refId: string): Pin {
  return db.transaction((txn) => {
    const tx = txn as unknown as Db;
    const existing = tx
      .select()
      .from(todoPin)
      .where(and(eq(todoPin.userId, userId), eq(todoPin.kind, kind), eq(todoPin.refId, refId)))
      .get();
    if (existing) return existing;
    if (!inMyList(tx, userId, kind, refId)) throw userError(msg, "todo.pinInvalid");
    const last = tx.select({ p: max(todoPin.position) }).from(todoPin).where(eq(todoPin.userId, userId)).get()?.p;
    return tx
      .insert(todoPin)
      .values({ id: crypto.randomUUID(), userId, kind, refId, position: (last ?? -1) + 1 })
      .returning()
      .get();
  });
}

export function unpinItem(db: Db, userId: string, kind: PinKind, refId: string): void {
  db.delete(todoPin).where(and(eq(todoPin.userId, userId), eq(todoPin.kind, kind), eq(todoPin.refId, refId))).run();
}

/**
 * Saves the order the user gave to one of their lists. `items` is the list as they see it: entries
 * no longer in that list (closed or moved meanwhile) are dropped. In "In cima", pins that arrived
 * meanwhile stay after the reordered ones; in "Da fare" new items are placed by priority.
 */
export function reorderTodo(db: Db, userId: string, list: ReorderList, items: ItemRef[], now: Date): void {
  db.transaction((txn) => {
    const tx = txn as unknown as Db;
    const pins = userPins(tx, userId);
    const current = rankTodo(myItems(tx, userId, now).items, pins, now, userOrder(tx, userId))[list];
    const left = new Map(current.map((x) => [itemKey(x.kind, x.id), x]));
    const picked: Ranked[] = [];
    for (const { kind, refId } of items) {
      const key = itemKey(kind, refId);
      const item = left.get(key);
      if (!item) continue;
      picked.push(item);
      left.delete(key); // a repeated entry counts once
    }
    if (picked.length === 0) return;
    if (list === "todo") {
      tx.delete(todoOrder).where(eq(todoOrder.userId, userId)).run();
      picked.forEach((x, position) => tx.insert(todoOrder).values({ userId, kind: x.kind, refId: x.id, position }).run());
      return;
    }
    // reuse the positions the visible pins already hold: hidden pins (closed jobs…) keep their place
    const next = [...picked, ...left.values()];
    const slots = pins.filter((p) => next.some((x) => x.pinId === p.id)).map((p) => p.position);
    next.forEach((x, i) => tx.update(todoPin).set({ position: slots[i] }).where(eq(todoPin.id, x.pinId!)).run());
  });
}

/** Back to the automatic priority order. */
export function resetTodoOrder(db: Db, userId: string): void {
  db.delete(todoOrder).where(eq(todoOrder.userId, userId)).run();
}
