import { z } from "zod";
import { EVENT_KINDS } from "@/domain/calendar";
import { projectHref } from "@/domain/paths";
import { addDaysKey, daysBetweenKeys, isDateKey, isTime, romeToUtc } from "@/domain/rome-time";
import { getActiveUserIds } from "@/server/active-users";
import { createEvent, EVENT_ASSIGNEE_INVALID, EVENT_NOT_FOUND, eventToInput, getEvent, listEvents, updateEvent, type CalendarEvent } from "@/server/events";
import { JOB_CLOSED } from "@/server/job-edit";
import { eventEtagCore, eventSchema, toEventDto } from "../dto/events";
import { ApiError, conflict, mapServiceError, notFound } from "../errors";
import { cursorParam, decodeCursor, encodeCursor, limitParam, pageOf } from "../pagination";
import { defineOperation, type ApiOperation, type OperationContext } from "../registry/types";
import { fieldError, JOB_NOT_FOUND } from "./jobs";

/** Longest range `GET /events` serves, counting both days. */
export const MAX_EVENT_RANGE_DAYS = 92;

const idParams = z.strictObject({ id: z.string().min(1).max(100) });
const id = z.string().min(1).max(100);
const day = z.string().refine((d) => isDateKey(d) && d >= "2000-01-01" && d <= "2099-12-31", "Expected a date as YYYY-MM-DD");
const time = z.string().refine(isTime, "Expected a time as HH:MM");

const fields = {
  title: z.string().trim().min(1).max(120),
  kind: z.enum(EVENT_KINDS),
  allDay: z.boolean(),
  date: day,
  startTime: time,
  endTime: time,
  assigneeIds: z.array(id).min(1).max(20),
};

/** Wall times are Europe/Rome. A timed event starts and ends on `date`; an all-day one takes the whole day. */
const createBody = z.strictObject({
  title: fields.title,
  kind: fields.kind,
  allDay: fields.allDay.default(false),
  date: fields.date,
  startTime: fields.startTime.optional(),
  endTime: fields.endTime.optional(),
  jobId: id.nullable().optional(),
  /** Default: the service account itself. */
  assigneeIds: fields.assigneeIds.optional(),
});

/** The project link never changes. */
const patchBody = z
  .strictObject({
    title: fields.title.optional(),
    kind: fields.kind.optional(),
    allDay: fields.allDay.optional(),
    date: fields.date.optional(),
    startTime: fields.startTime.optional(),
    endTime: fields.endTime.optional(),
    assigneeIds: fields.assigneeIds.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Send at least one field");

const listQuery = z.strictObject({ from: day, to: day, cursor: cursorParam, limit: limitParam });

const eventErrors: Record<string, ApiError | (() => ApiError)> = {
  [EVENT_NOT_FOUND]: notFound(),
  [JOB_CLOSED]: () => conflict("The project is closed: reopen it before moving its events"),
  [JOB_NOT_FOUND]: () => fieldError("jobId", "Project not found"),
  [EVENT_ASSIGNEE_INVALID]: () => fieldError("assigneeIds", "Only active people can be assigned"),
};

const scopesOf = (ctx: OperationContext) => ({ jobs: ctx.principal.scopes.includes("jobs:read"), customers: ctx.principal.scopes.includes("customers:read") });

/** Only the service account itself or active people (never another service account) can attend. */
function assertAttendees(ctx: OperationContext, ids: string[] | undefined) {
  if (!ids) return;
  const active = new Set(getActiveUserIds(ctx.db));
  if (ids.some((i) => i !== ctx.principal.user.id && !active.has(i))) throw fieldError("assigneeIds", "Only active people can be assigned");
}

function refresh(ctx: OperationContext, e: CalendarEvent) {
  ctx.revalidate("/calendario");
  ctx.revalidate("/");
  if (e.job) ctx.revalidate(projectHref(e.job.id));
}

const result = (ctx: OperationContext, e: CalendarEvent, status?: number) => {
  const body = toEventDto(e, scopesOf(ctx));
  return { ...(status ? { status } : {}), body, headers: { ETag: body.etag } };
};

// ── operations ───────────────────────────────────────────────────────────────────────────────

const list = defineOperation({
  id: "events.list",
  method: "GET",
  path: "/events",
  scopes: ["calendar:read"],
  rateClass: "read",
  input: { query: listQuery },
  output: pageOf(eventSchema),
  mutation: false,
  ifMatch: false,
  audit: { resourceType: "event", resourceId: () => null },
  summary: "List calendar events",
  description: `Events overlapping the days from \`from\` to \`to\` (both YYYY-MM-DD, Europe/Rome, both included), of every person, by start. At most ${MAX_EVENT_RANGE_DAYS} days (422 beyond). Opaque \`cursor\` and \`limit\`. \`job\` is present only with jobs:read (the customer name also needs customers:read); each item carries its \`etag\` for PATCH.`,
  sample: { query: { from: "2026-12-01", to: "2026-12-31" } },
  async handler(ctx, input) {
    const { from, to, cursor, limit } = input.query;
    const span = daysBetweenKeys(from, to) + 1;
    if (span < 1) throw fieldError("to", "`to` cannot be before `from`");
    if (span > MAX_EVENT_RANGE_DAYS) throw fieldError("to", `The range is at most ${MAX_EVENT_RANGE_DAYS} days`);
    const all = listEvents(ctx.db, { from: romeToUtc(from), to: romeToUtc(addDaysKey(to, 1)) });
    const after = cursor ? decodeCursor(cursor, z.object({ s: z.number(), i: z.string() })) : undefined;
    // listEvents is ordered by (start, id): the cursor is the position of the last item served
    const rest = after ? all.filter((e) => e.startsAt.getTime() > after.s || (e.startsAt.getTime() === after.s && e.id > after.i)) : all;
    const page = rest.slice(0, limit);
    const last = page.at(-1);
    const scopes = scopesOf(ctx);
    return {
      body: {
        items: page.map((e) => toEventDto(e, scopes)),
        nextCursor: rest.length > limit && last ? encodeCursor({ s: last.startsAt.getTime(), i: last.id }) : null,
      },
    };
  },
});

const create = defineOperation({
  id: "events.create",
  method: "POST",
  path: "/events",
  scopes: ["calendar:write"],
  rateClass: "write",
  input: { body: createBody },
  output: eventSchema,
  successStatus: 201,
  mutation: true,
  ifMatch: false,
  etag: true,
  audit: { resourceType: "event", resourceId: (_i, o) => o?.id ?? null },
  summary: "Create a calendar event",
  description:
    "`date` is YYYY-MM-DD and `startTime`/`endTime` HH:MM, Europe/Rome. A timed event needs both times, an all-day one (`allDay: true`) none. `jobId` links a project (a closed one refuses, 409). Attendees default to the service account; the others are notified inside the CRM and their Google Calendar is updated as for an event created by a person.",
  sample: { body: { title: "Sopralluogo", kind: "appuntamento", date: "2026-12-10", startTime: "10:00", endTime: "11:00" } },
  async handler(ctx, input) {
    assertAttendees(ctx, input.body.assigneeIds);
    try {
      const e = createEvent(
        ctx.db,
        { ...input.body, jobId: input.body.jobId ?? null, assigneeIds: input.body.assigneeIds ?? [ctx.principal.user.id] },
        ctx.principal.user.id,
        ctx.deps,
      );
      refresh(ctx, e);
      return result(ctx, e, 201);
    } catch (e) {
      throw mapServiceError(e, eventErrors);
    }
  },
});

const update = defineOperation({
  id: "events.update",
  method: "PATCH",
  path: "/events/{id}",
  scopes: ["calendar:write"],
  rateClass: "write",
  input: { params: idParams, body: patchBody },
  output: eventSchema,
  mutation: true,
  ifMatch: true,
  etag: true,
  audit: { resourceType: "event", resourceId: (i) => i.params.id },
  summary: "Edit a calendar event",
  description:
    "Changes only the fields sent; the project link never changes. Moving an event of a closed project is refused (409). The attendees are notified of a move and their Google Calendar updated, as when a person edits it. Needs `If-Match` (the `etag` of the event).",
  sample: { params: { id: "e1" }, body: { title: "Nuovo titolo" } },
  async handler(ctx, input) {
    const current = getEvent(ctx.db, input.params.id);
    if (!current) throw notFound();
    assertAttendees(ctx, input.body.assigneeIds);
    try {
      const merged = { ...eventToInput(current), ...input.body };
      const e = updateEvent(ctx.db, input.params.id, merged, ctx.principal.user.id, ctx.deps, (tx, stored) => {
        const now = getEvent(tx, stored.id);
        if (now) ctx.assertIfMatch(eventEtagCore(now));
      });
      refresh(ctx, e);
      return result(ctx, e);
    } catch (e) {
      throw mapServiceError(e, eventErrors);
    }
  },
});

export const ops: ApiOperation[] = [list, create, update];
