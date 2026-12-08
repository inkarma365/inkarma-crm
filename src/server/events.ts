import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gt, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { vmsg, z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { customer, event, eventAssignee, job, jobCategory, projectCategory, user } from "@/db/schema";
import type { CategoryRef } from "@/domain/categories";
import { EVENT_KINDS, eventWhenLabel, KIND_DURATION, type EventKind } from "@/domain/calendar";
import { buildIcs } from "@/domain/ics";
import { addDaysKey, isDateKey, isTime, romeDateKey, romeTime, romeToUtc } from "@/domain/rome-time";
import { isTerminal } from "@/domain/status";
import type { Deps } from "@/server/deps";
import { loadJobCatalogs } from "@/server/categories";
import notifyErrors from "@/i18n/messages/notify-errors";
import notifyText from "@/i18n/messages/notify-text";
import { isLocale, type Locale } from "@/i18n/locales";
import { tFor } from "@/i18n/translate";
import { userError } from "@/server/errors";

import { fireNotify } from "@/server/jobs";
import { projectHref } from "@/domain/paths";

/** Calendar event as the views, the job page and the ICS feed use it. */
export type CalendarEvent = {
  id: string;
  title: string;
  kind: EventKind;
  startsAt: Date;
  /** Exclusive end; for all-day events the Rome midnight after the last day. */
  endsAt: Date | null;
  allDay: boolean;
  /** Categories of the linked project (empty without one): the calendar colours and filters by them. */
  categories: CategoryRef[];
  /** `customer`: display name for the CRM views (never put in the ICS feed). */
  job: { id: string; code: string; customer: string } | null;
  assignees: { id: string; name: string }[];
  createdById: string;
};
export const EVENT_NOT_FOUND = notifyErrors.it.event.notFound;
export const EVENT_ASSIGNEE_INVALID = notifyErrors.it.user.personNotFound;
const TITLE_MAX = 120;

const timeField = z.string({ error: vmsg(notifyErrors, "event.timeInvalid") }).refine(isTime, vmsg(notifyErrors, "event.timeInvalid"));

/**
 * Dialog input: Rome wall time. Timed events have start and end on `date`; all-day events take
 * the whole Rome day (date-only semantics, end = the next Rome midnight).
 */
export const eventInput = z
  .object({
    title: z
      .string({ error: vmsg(notifyErrors, "event.titleRequired") })
      .trim()
      .min(1, vmsg(notifyErrors, "event.titleRequired"))
      .max(TITLE_MAX, vmsg(notifyErrors, "event.titleLong", { max: TITLE_MAX })),
    kind: z.enum(EVENT_KINDS, { error: vmsg(notifyErrors, "event.kindInvalid") }),
    allDay: z.boolean({ error: vmsg(notifyErrors, "event.requestInvalid") }),
    date: z
      .string({ error: vmsg(notifyErrors, "event.dateInvalid") })
      .refine((d) => isDateKey(d) && d >= "2000-01-01" && d <= "2099-12-31", vmsg(notifyErrors, "event.dateInvalid")),
    startTime: timeField.optional(),
    endTime: timeField.optional(),
    jobId: z.string().min(1).max(100).nullable(),
    assigneeIds: z
      .array(z.string().min(1).max(100), { error: vmsg(notifyErrors, "event.peopleRequired") })
      .min(1, vmsg(notifyErrors, "event.peopleRequired"))
      .max(20, vmsg(notifyErrors, "event.peopleTooMany")),
  })
  .superRefine((v, ctx) => {
    if (v.allDay) return;
    if (!v.startTime) ctx.addIssue({ code: "custom", path: ["startTime"], message: vmsg(notifyErrors, "event.startRequired") });
    if (!v.endTime) ctx.addIssue({ code: "custom", path: ["endTime"], message: vmsg(notifyErrors, "event.endRequired") });
    if (v.startTime && v.endTime && romeToUtc(v.date, v.endTime) <= romeToUtc(v.date, v.startTime)) {
      ctx.addIssue({ code: "custom", path: ["endTime"], message: vmsg(notifyErrors, "event.endBeforeStart") });
    }
  });
export type EventInput = z.input<typeof eventInput>;

/** The dialog input that would recreate `e` (Rome wall time); used to edit an event from code (Google sync). */
export function eventToInput(e: CalendarEvent): EventInput {
  const date = romeDateKey(e.startsAt);
  const base = {
    title: e.title,
    kind: e.kind,
    date,
    jobId: e.job?.id ?? null,
    assigneeIds: e.assignees.map((a) => a.id),
  };
  if (e.allDay) return { ...base, allDay: true };
  const d = KIND_DURATION[e.kind];
  const end = e.endsAt && e.endsAt > e.startsAt ? e.endsAt : new Date(e.startsAt.getTime() + (typeof d === "number" ? d : 30) * 60_000);
  return { ...base, allDay: false, startTime: romeTime(e.startsAt), endTime: romeTime(end) };
}

/** Tells the Google Calendar sync which users' appointments changed (after commit; never throws). */
function calendarChanged(deps: Deps, userIds: string[]) {
  if (!deps.calendarChanged || userIds.length === 0) return;
  try {
    deps.calendarChanged([...new Set(userIds)]);
  } catch (e) {
    console.error("[google-calendar] kick failed", e instanceof Error ? e.message : e);
  }
}

/** A transaction exposes the same query API as Db (sync driver). */
function asDb(tx: unknown): Db {
  return tx as Db;
}

function instants(v: z.output<typeof eventInput>): { startsAt: Date; endsAt: Date } {
  if (v.allDay) return { startsAt: romeToUtc(v.date), endsAt: romeToUtc(addDaysKey(v.date, 1)) };
  return { startsAt: romeToUtc(v.date, v.startTime), endsAt: romeToUtc(v.date, v.endTime) };
}

function assertAssignees(tx: Db, ids: string[]) {
  const ok = tx
    .select({ id: user.id })
    .from(user)
    .where(and(inArray(user.id, ids), sql`coalesce(${user.banned}, 0) = 0`))
    .all();
  if (ok.length !== ids.length) throw userError(notifyErrors, "user.personNotFound");
}

function jobOf(tx: Db, jobId: string): { closed: boolean } {
  const j = tx.select({ status: job.status }).from(job).where(eq(job.id, jobId)).get();
  if (!j) throw userError(notifyErrors, "job.notFound");
  return { closed: isTerminal(j.status) };
}

const baseSelect = (db: Db) =>
  db
    .select({
      event,
      jobCode: job.code,
      custKind: customer.kind,
      custName: customer.name,
      custCompany: customer.companyName,
    })
    .from(event)
    .leftJoin(job, eq(job.id, event.jobId))
    .leftJoin(customer, eq(customer.id, job.customerId));

type BaseRow = Awaited<ReturnType<ReturnType<typeof baseSelect>["all"]>>[number];

function hydrate(db: Db, rows: BaseRow[], locale: Locale = "it"): CalendarEvent[] {
  const ids = rows.map((r) => r.event.id);
  const people = ids.length
    ? db
        .select({ eventId: eventAssignee.eventId, id: user.id, name: user.name })
        .from(eventAssignee)
        .innerJoin(user, eq(user.id, eventAssignee.userId))
        .where(inArray(eventAssignee.eventId, ids))
        .orderBy(asc(user.name))
        .all()
    : [];
  const catalogs = loadJobCatalogs(db, rows.flatMap((r) => (r.event.jobId ? [r.event.jobId] : [])), locale);
  return rows.map(({ event: e, jobCode, custKind, custName, custCompany }) => ({
    id: e.id,
    title: e.title,
    kind: e.kind,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    allDay: e.allDay,
    categories: (e.jobId && catalogs.get(e.jobId)?.categories) || [],
    job:
      e.jobId && jobCode
        ? { id: e.jobId, code: jobCode, customer: (custKind === "azienda" && custCompany) || custName || "" }
        : null,
    assignees: people.filter((p) => p.eventId === e.id).map((p) => ({ id: p.id, name: p.name })),
    createdById: e.createdById,
  }));
}

/**
 * The events with the Croatian name of their categories attached (`labelHr`), for the feeds
 * written in Croatian (ICS, Google Calendar). Events keep their shape otherwise.
 */
export function withCategoryLabelsHr<E extends { categories: { id: string; label: string }[] }>(
  db: Db,
  events: E[],
): (Omit<E, "categories"> & { categories: { id: string; label: string; labelHr: string | null }[] })[] {
  const names = new Map(
    db.select({ id: projectCategory.id, labelHr: projectCategory.labelHr }).from(projectCategory).all().map((c) => [c.id, c.labelHr]),
  );
  return events.map((e) => ({ ...e, categories: e.categories.map((c) => ({ ...c, labelHr: names.get(c.id) ?? null })) }));
}

export function getEvent(db: Db, id: string): CalendarEvent | null {
  const row = baseSelect(db).where(eq(event.id, id)).get();
  return row ? hydrate(db, [row])[0] : null;
}

function notifyUrl(e: CalendarEvent): string {
  return e.job ? projectHref(e.job.id) : `/calendario?d=${romeDateKey(e.startsAt)}`;
}

function notifyBody(e: CalendarEvent, locale: Locale): string {
  return `${eventWhenLabel(e, locale)}${e.job ? ` · ${e.job.code}` : ""}`;
}

/** Push/email text of an appointment notification, composed in the recipient's language. */
function eventText(key: "event.newTitle" | "event.movedTitle" | "event.cancelledTitle", e: CalendarEvent) {
  return (locale: Locale) => ({
    title: tFor(notifyText, locale)(key, { title: e.title }),
    body: notifyBody(e, locale),
  });
}

/** Creates the event; assignees other than the creator get "Nuovo appuntamento · <titolo>". */
export function createEvent(db: Db, raw: EventInput, byUserId: string, deps: Deps): CalendarEvent {
  const v = eventInput.parse(raw);
  const assigneeIds = [...new Set(v.assigneeIds)];
  const id = crypto.randomUUID();
  db.transaction((txn) => {
    const tx = asDb(txn);
    if (v.jobId) {
      // closed jobs are frozen (Task 12b): no new appointments
      if (jobOf(tx, v.jobId).closed) throw userError(notifyErrors, "job.closed");
    }
    assertAssignees(tx, assigneeIds);
    tx.insert(event)
      .values({ id, title: v.title, kind: v.kind, ...instants(v), allDay: v.allDay, jobId: v.jobId, createdById: byUserId })
      .run();
    tx.insert(eventAssignee).values(assigneeIds.map((userId) => ({ eventId: id, userId }))).run();
  });
  const created = getEvent(db, id)!;
  calendarChanged(deps, assigneeIds);
  fireNotify(deps, {
    userIds: assigneeIds.filter((u) => u !== byUserId),
    text: eventText("event.newTitle", created),
    url: notifyUrl(created),
  });
  return created;
}

/**
 * Updates an event. The job link never changes (a job event keeps the job's categories). On a
 * closed job only title and people may change (moving it: JOB_CLOSED). Notifies,
 * never the editor: newly assigned people ("Nuovo appuntamento"), and on a time change the people
 * who were already assigned ("Appuntamento spostato").
 */
export function updateEvent(
  db: Db,
  id: string,
  raw: EventInput,
  byUserId: string,
  deps: Deps,
  /** Runs inside the transaction on the stored event, before anything is written; it may throw to refuse (the API's If-Match). */
  check?: (tx: Db, stored: typeof event.$inferSelect) => void,
): CalendarEvent {
  const v = eventInput.parse(raw);
  const assigneeIds = [...new Set(v.assigneeIds)];
  const { before, oldIds } = db.transaction((txn) => {
    const tx = asDb(txn);
    const prev = tx.select().from(event).where(eq(event.id, id)).get();
    if (!prev) throw userError(notifyErrors, "event.notFound");
    check?.(tx, prev);
    const prevIds = tx
      .select({ userId: eventAssignee.userId })
      .from(eventAssignee)
      .where(eq(eventAssignee.eventId, id))
      .all()
      .map((r) => r.userId);
    const added = assigneeIds.filter((u) => !prevIds.includes(u));
    if (added.length) assertAssignees(tx, added);
    const when = instants(v);
    if (prev.jobId) {
      const j = jobOf(tx, prev.jobId);
      const moves =
        prev.allDay !== v.allDay ||
        prev.startsAt.getTime() !== when.startsAt.getTime() ||
        (prev.endsAt?.getTime() ?? null) !== when.endsAt.getTime();
      if (j.closed && moves) throw userError(notifyErrors, "job.closed");
    }
    tx.update(event)
      .set({ title: v.title, kind: v.kind, ...when, allDay: v.allDay })
      .where(eq(event.id, id))
      .run();
    tx.delete(eventAssignee).where(eq(eventAssignee.eventId, id)).run();
    tx.insert(eventAssignee).values(assigneeIds.map((userId) => ({ eventId: id, userId }))).run();
    return { before: prev, oldIds: prevIds };
  });
  const updated = getEvent(db, id)!;
  calendarChanged(deps, [...oldIds, ...assigneeIds]);
  const added = assigneeIds.filter((u) => !oldIds.includes(u) && u !== byUserId);
  fireNotify(deps, {
    userIds: added,
    text: eventText("event.newTitle", updated),
    url: notifyUrl(updated),
  });
  const moved =
    before.allDay !== updated.allDay ||
    before.startsAt.getTime() !== updated.startsAt.getTime() ||
    (before.endsAt?.getTime() ?? null) !== (updated.endsAt?.getTime() ?? null);
  if (moved) {
    fireNotify(deps, {
      userIds: assigneeIds.filter((u) => oldIds.includes(u) && u !== byUserId),
      text: eventText("event.movedTitle", updated),
      url: notifyUrl(updated),
    });
  }
  return updated;
}

/**
 * Deletes the event (allowed on closed jobs too, to tidy up). The assignees other than the
 * deleter get "Appuntamento annullato · <titolo>". Returns what to revalidate.
 */
export function deleteEvent(db: Db, id: string, byUserId: string, deps: Deps): { jobId: string | null; date: string } {
  const prev = getEvent(db, id);
  if (!prev) throw userError(notifyErrors, "event.notFound");
  db.transaction((txn) => {
    const tx = asDb(txn);
    tx.delete(eventAssignee).where(eq(eventAssignee.eventId, id)).run();
    tx.delete(event).where(eq(event.id, id)).run();
  });
  calendarChanged(deps, prev.assignees.map((a) => a.id));
  fireNotify(deps, {
    userIds: prev.assignees.map((a) => a.id).filter((u) => u !== byUserId),
    text: eventText("event.cancelledTitle", prev),
    url: prev.job ? projectHref(prev.job.id) : `/calendario?d=${romeDateKey(prev.startsAt)}`,
  });
  return { jobId: prev.job?.id ?? null, date: romeDateKey(prev.startsAt) };
}

/**
 * Events overlapping [from, to), ordered by start. Without filters: every event. `categoryIds`: the
 * events of a project that has at least one of those categories, plus the events without a project
 * (they are always shown). `userId`: only events assigned to that user.
 */
export function listEvents(
  db: Db,
  f: { from: Date; to: Date; categoryIds?: string[]; userId?: string; locale?: Locale },
): CalendarEvent[] {
  const conds = [
    lt(event.startsAt, f.to),
    or(gt(event.endsAt, f.from), and(isNull(event.endsAt), gte(event.startsAt, f.from))),
  ];
  if (f.categoryIds?.length) {
    conds.push(
      or(
        isNull(event.jobId),
        inArray(event.jobId, db.select({ id: jobCategory.jobId }).from(jobCategory).where(inArray(jobCategory.categoryId, f.categoryIds))),
      )!,
    );
  }
  if (f.userId) {
    conds.push(
      sql`exists (select 1 from ${eventAssignee} where ${eventAssignee.eventId} = ${event.id} and ${eventAssignee.userId} = ${f.userId})`,
    );
  }
  const rows = baseSelect(db)
    .where(and(...conds))
    .orderBy(asc(event.startsAt), asc(event.id))
    .all();
  return hydrate(db, rows, f.locale);
}

/** All events of a job, by start (job page card). */
export function listJobEvents(db: Db, jobId: string, locale: Locale = "it"): CalendarEvent[] {
  return hydrate(db, baseSelect(db).where(eq(event.jobId, jobId)).orderBy(asc(event.startsAt), asc(event.id)).all(), locale);
}

export type NextJobEvent = { id: string; kind: EventKind; startsAt: Date; allDay: boolean };
const DUE_KINDS = ["consegna", "scadenza"] as const;

/**
 * The next consegna / scadenza of each job (Task 15b "scadenza del progetto"). Events
 * of today's Rome day count even when already over (a deadline at 10:00 is still "oggi" at 15:00);
 * earlier days do not. Jobs without one are absent from the map.
 */
export function nextEventByJob(db: Db, jobIds: string[], now: Date): Map<string, NextJobEvent> {
  const out = new Map<string, NextJobEvent>();
  if (jobIds.length === 0) return out;
  const todayStart = romeToUtc(romeDateKey(now));
  const rows = db
    .select({ id: event.id, jobId: event.jobId, kind: event.kind, startsAt: event.startsAt, allDay: event.allDay })
    .from(event)
    .where(
      and(
        inArray(event.jobId, [...new Set(jobIds)]),
        inArray(event.kind, [...DUE_KINDS]),
        or(gte(event.startsAt, todayStart), gt(event.endsAt, now)),
      ),
    )
    .orderBy(asc(event.startsAt), asc(event.id))
    .all();
  for (const r of rows) {
    if (r.jobId && !out.has(r.jobId)) out.set(r.jobId, { id: r.id, kind: r.kind, startsAt: r.startsAt, allDay: r.allDay });
  }
  return out;
}

export type JobDue = { jobId: string; kind: EventKind; startsAt: Date; allDay: boolean; overdue: boolean };

/**
 * Task 15b "scadenza del progetto" = its next linked event, any kind. Per job: the earliest event
 * whose start is on today's Rome day or later (one earlier today still counts, `overdue: false`);
 * when there is none, the most recent earlier event with `overdue: true`. Jobs without events are
 * absent from the map.
 *
 * `overdueKinds`: only past events of these kinds make a job overdue (the home list passes
 * `["scadenza"]`: a past consegna / appuntamento is history, not a missed deadline).
 */
export function jobDueByJob(
  db: Db,
  jobIds: string[],
  now: Date,
  opts: { overdueKinds?: readonly EventKind[] } = {},
): Map<string, JobDue> {
  const out = new Map<string, JobDue>();
  if (jobIds.length === 0) return out;
  const todayStart = romeToUtc(romeDateKey(now));
  const rows = db
    .select({ jobId: event.jobId, kind: event.kind, startsAt: event.startsAt, allDay: event.allDay })
    .from(event)
    .where(inArray(event.jobId, [...new Set(jobIds)]))
    .orderBy(asc(event.startsAt), asc(event.id))
    .all();
  for (const r of rows) {
    if (!r.jobId) continue;
    const overdue = r.startsAt < todayStart;
    if (overdue && opts.overdueKinds && !opts.overdueKinds.includes(r.kind)) continue;
    const cur = out.get(r.jobId);
    // rows are by start: keep overwriting while overdue (→ latest past), stop at the first upcoming
    if (!cur || cur.overdue) {
      out.set(r.jobId, { jobId: r.jobId, kind: r.kind, startsAt: r.startsAt, allDay: r.allDay, overdue });
    }
  }
  return out;
}

// --- ICS feed ---

/*
 * Token = base64url(nonce ‖ HMAC-SHA256(secret, "inkarma-ics-v1:" ‖ nonce)), 16 + 32 bytes → 64
 * chars. `user.ical_token` holds only the nonce, so a copy of the database without the server
 * secret (BETTER_AUTH_SECRET) cannot produce a working link; the feed recomputes the MAC and
 * compares it in constant time. "Rigenera" replaces the nonce: the old link stops working.
 */
const NONCE_BYTES = 16;
const MAC_BYTES = 32;
const TOKEN_RE = /^[A-Za-z0-9_-]{64}$/;
const DEV_ICS_SECRET = "inkarma-dev-only-ics-secret";

/** HMAC key for the feed links: BETTER_AUTH_SECRET (required in production by env-check). */
export function icsSecret(env: Record<string, string | undefined> = process.env): string {
  const s = env.BETTER_AUTH_SECRET?.trim();
  if (s) return s;
  if (env.NODE_ENV === "production") throw new Error("BETTER_AUTH_SECRET non impostata: link del calendario non disponibile");
  return DEV_ICS_SECRET;
}

function icsMac(nonce: Buffer, secret: string): Buffer {
  return createHmac("sha256", secret).update("inkarma-ics-v1:").update(nonce).digest();
}

function tokenFor(nonce: Buffer, secret: string): string {
  return Buffer.concat([nonce, icsMac(nonce, secret)]).toString("base64url");
}

/** Stored nonce, or null for none / a legacy value (a pre-HMAC plaintext token is replaced). */
function storedNonce(v: string | null): Buffer | null {
  if (!v) return null;
  const b = Buffer.from(v, "base64url");
  return b.length === NONCE_BYTES && b.toString("base64url") === v ? b : null;
}

/** The user's feed token (URL part), creating the nonce on first use (profile page). */
export function ensureIcalToken(db: Db, userId: string, secret: string = icsSecret()): string {
  const u = db.select({ nonce: user.icalToken }).from(user).where(eq(user.id, userId)).get();
  if (!u) throw userError(notifyErrors, "user.notFound");
  const nonce = storedNonce(u.nonce);
  return nonce ? tokenFor(nonce, secret) : regenerateIcalToken(db, userId, secret);
}

/** New nonce, new link: subscriptions with the old link stop working. */
export function regenerateIcalToken(db: Db, userId: string, secret: string = icsSecret()): string {
  const nonce = randomBytes(NONCE_BYTES);
  const r = db
    .update(user)
    .set({ icalToken: nonce.toString("base64url") })
    .where(eq(user.id, userId))
    .returning({ id: user.id })
    .get();
  if (!r) throw userError(notifyErrors, "user.notFound");
  return tokenFor(nonce, secret);
}

/** Subscription URL for a token (`.ics` suffix: some clients want it). */
export function icsFeedUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/api/calendar/${token}.ics`;
}

export const FEED_PAST_DAYS = 30;
export const FEED_FUTURE_DAYS = 180;

const FEED_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

/**
 * GET /api/calendar/<token>[.ics]: the token is the only authorization (nonce lookup, then the
 * HMAC compared with timingSafeEqual; unknown, forged or banned → 404). Events assigned to the
 * user from −30 to +180 days.
 */
export function calendarFeedResponse(
  db: Db,
  rawToken: string,
  deps: Pick<Deps, "now" | "baseUrl">,
  secret: string = icsSecret(),
): Response {
  const token = rawToken.endsWith(".ics") ? rawToken.slice(0, -4) : rawToken;
  const notFound = () =>
    new Response("Calendario non trovato", { status: 404, headers: { ...FEED_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
  if (!TOKEN_RE.test(token)) return notFound();
  const raw = Buffer.from(token, "base64url");
  if (raw.length !== NONCE_BYTES + MAC_BYTES) return notFound();
  const nonce = raw.subarray(0, NONCE_BYTES);
  const u = db
    .select({ id: user.id, name: user.name, banned: user.banned, locale: user.locale })
    .from(user)
    .where(eq(user.icalToken, nonce.toString("base64url")))
    .get();
  if (!u || u.banned) return notFound();
  if (!timingSafeEqual(raw.subarray(NONCE_BYTES), icsMac(nonce, secret))) return notFound();
  const now = deps.now();
  const today = romeDateKey(now);
  const events = listEvents(db, {
    from: romeToUtc(addDaysKey(today, -FEED_PAST_DAYS)),
    to: romeToUtc(addDaysKey(today, FEED_FUTURE_DAYS + 1)),
    userId: u.id,
  });
  const locale = isLocale(u.locale) ? u.locale : "it";
  const body = buildIcs(
    (locale === "hr" ? withCategoryLabelsHr(db, events) : events).map((e) => ({ ...e, job: e.job ? { id: e.job.id, code: e.job.code } : null })),
    `inKarma CRM · ${u.name}`,
    { baseUrl: deps.baseUrl, now, locale },
  );
  return new Response(body, {
    status: 200,
    headers: {
      ...FEED_HEADERS,
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="inkarma-crm.ics"',
    },
  });
}
