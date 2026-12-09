"use server";

import { projectHref } from "@/domain/paths";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getDb } from "@/db/client";
import { getLocale, getT } from "@/i18n/server";
import calendarActions from "@/i18n/messages/calendar-actions";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import {
  createEvent,
  deleteEvent,
  icsFeedUrl,
  regenerateIcalToken,
  updateEvent,
  type CalendarEvent,
  type EventInput,
} from "@/server/events";

/** Every action re-checks the session (the layout is not a data boundary). */

type Fail = { ok: false; error: string; /** Form field the message belongs to. */ field?: string };
export type EventActionResult = { ok: true; id: string; date: string } | Fail;

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;

async function fail(e: unknown, context: string): Promise<Fail> {
  const field = e instanceof ZodError ? String(e.issues[0]?.path[0] ?? "") || undefined : undefined;
  return { ok: false, error: userMessage(e, context, await getLocale()), field };
}

function revalidate(jobId: string | null) {
  revalidatePath("/calendario");
  revalidatePath("/"); // home: today's appointments
  if (jobId) revalidatePath(projectHref(jobId));
}

const done = (e: CalendarEvent, date: string): EventActionResult => ({ ok: true, id: e.id, date });

export async function createEventAction(input: EventInput): Promise<EventActionResult> {
  const user = await requireUser();
  try {
    const e = createEvent(getDb(), input, user.id, getDeps());
    revalidate(e.job?.id ?? null);
    return done(e, input.date);
  } catch (e) {
    return fail(e, "createEvent");
  }
}

export async function updateEventAction(id: string, input: EventInput): Promise<EventActionResult> {
  const user = await requireUser();
  if (!isId(id)) return { ok: false, error: (await getT(calendarActions))("invalidRequest") };
  try {
    const e = updateEvent(getDb(), id, input, user.id, getDeps());
    revalidate(e.job?.id ?? null);
    return done(e, input.date);
  } catch (e) {
    return fail(e, "updateEvent");
  }
}

export async function deleteEventAction(id: string): Promise<{ ok: true } | Fail> {
  const user = await requireUser();
  if (!isId(id)) return { ok: false, error: (await getT(calendarActions))("invalidRequest") };
  try {
    const r = deleteEvent(getDb(), id, user.id, getDeps());
    revalidate(r.jobId);
    return { ok: true };
  } catch (e) {
    return fail(e, "deleteEvent");
  }
}

/** Profile → "Rigenera": a new ICS link for the current user; old subscriptions stop working. */
export async function regenerateIcsLinkAction(): Promise<{ ok: true; url: string } | Fail> {
  const user = await requireUser();
  try {
    const token = regenerateIcalToken(getDb(), user.id);
    revalidatePath("/profilo");
    return { ok: true, url: icsFeedUrl(getDeps().baseUrl, token) };
  } catch (e) {
    return fail(e, "regenerateIcalToken");
  }
}
