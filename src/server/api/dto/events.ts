import { z } from "zod";
import { EVENT_KINDS } from "@/domain/calendar";
import { romeDateKey, romeTime } from "@/domain/rome-time";
import type { CalendarEvent } from "@/server/events";
import { etagOf } from "../etag";
import { dateKeySchema, iso, isoOrNull } from "./common";

/** The project of an event, only for a key with `jobs:read`; the customer's name also needs `customers:read`. */
export const eventJobSchema = z.object({ code: z.string(), customerName: z.string().optional() });

export const eventSchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.enum(EVENT_KINDS),
  allDay: z.boolean(),
  /** First day, `YYYY-MM-DD` Europe/Rome. */
  date: dateKeySchema,
  /** `HH:MM` Europe/Rome; null for an all-day event. */
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  startsAt: z.string(),
  /** Exclusive end (for an all-day event the Rome midnight after the last day). */
  endsAt: z.string().nullable(),
  jobId: z.string().nullable(),
  job: eventJobSchema.optional(),
  assignees: z.array(z.object({ id: z.string(), name: z.string() })),
  createdById: z.string(),
  /** The ETag of this event: use it in `If-Match` of `PATCH /events/{id}`. */
  etag: z.string(),
});
export type EventDto = z.infer<typeof eventSchema>;

/** The fields the ETag stands for: the event itself, never the project info. */
export function eventEtagCore(e: CalendarEvent) {
  return {
    id: e.id,
    title: e.title,
    kind: e.kind,
    allDay: e.allDay,
    startsAt: iso(e.startsAt),
    endsAt: isoOrNull(e.endsAt),
    jobId: e.job?.id ?? null,
    assigneeIds: e.assignees.map((a) => a.id).sort(),
  };
}

export const eventEtag = (e: CalendarEvent): string => etagOf(eventEtagCore(e));

/** `scopes.jobs`: key has `jobs:read`; `scopes.customers`: it also has `customers:read`. */
export function toEventDto(e: CalendarEvent, scopes: { jobs: boolean; customers: boolean }): EventDto {
  return {
    id: e.id,
    title: e.title,
    kind: e.kind,
    allDay: e.allDay,
    date: romeDateKey(e.startsAt),
    startTime: e.allDay ? null : romeTime(e.startsAt),
    endTime: e.allDay || !e.endsAt ? null : romeTime(e.endsAt),
    startsAt: iso(e.startsAt),
    endsAt: isoOrNull(e.endsAt),
    jobId: e.job?.id ?? null,
    ...(scopes.jobs && e.job ? { job: { code: e.job.code, ...(scopes.customers ? { customerName: e.job.customer } : {}) } } : {}),
    assignees: e.assignees,
    createdById: e.createdById,
    etag: eventEtag(e),
  };
}
