"use client";

import { eventTimeLabel } from "@/domain/calendar";
import { romeTime } from "@/domain/rome-time";
import { useLocale, useT } from "@/i18n/client";
import calendarGrid from "@/i18n/messages/calendar-grid";
import labels from "@/i18n/messages/labels";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import { EVENT_TONE, KIND_ICON, toneOf } from "./event-style";

/**
 * Screen-reader-only rest of an event button's name, after its visible text (the name is the
 * content, not an aria-label, so it always contains what is on screen: WCAG 2.5.3): job code (when
 * not on screen), time range (when not on screen), categories. ", PRJ-2026-0001, 10:00–10:30, Siti web".
 */
export function EventDetails({ event: e, code = true, time = true }: { event: CalendarEvent; code?: boolean; time?: boolean }) {
  const locale = useLocale();
  const parts = [
    code && e.job && !e.title.includes(e.job.code) ? e.job.code : null,
    time ? eventTimeLabel(e, locale) : null,
    e.categories.length > 0 ? e.categories.map((c) => c.label).join(", ") : null,
  ].filter(Boolean);
  return parts.length > 0 ? <span className="sr-only">, {parts.join(", ")}</span> : null;
}

/** One line in a month cell: start time + title. */
export function EventChip({ event: e, onOpen }: { event: CalendarEvent; onOpen: (e: CalendarEvent) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(e)}
      className={cn(
        "flex w-full min-w-0 items-center gap-1.5 rounded-sm border-l-[3px] px-1.5 py-0.5 text-left text-xs leading-5 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        EVENT_TONE[toneOf(e.categories)],
      )}
    >
      {!e.allDay && <span className="shrink-0 text-foreground/70 tabular-nums">{romeTime(e.startsAt)}</span>}
      <span className="truncate font-medium">{e.title}</span>
      <EventDetails event={e} />
    </button>
  );
}

/** Agenda / day list row: time column, title, job and people. */
export function EventRow({ event: e, onOpen }: { event: CalendarEvent; onOpen: (e: CalendarEvent) => void }) {
  const t = useT(calendarGrid);
  const tl = useT(labels);
  const locale = useLocale();
  const Icon = KIND_ICON[e.kind];
  const time = eventTimeLabel(e, locale);
  return (
    <button
      type="button"
      onClick={() => onOpen(e)}
      className={cn(
        "grid min-h-14 w-full grid-cols-[3.5rem_minmax(0,1fr)] items-start gap-3 rounded-lg border-l-4 px-3 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:grid-cols-[6.5rem_minmax(0,1fr)]",
        EVENT_TONE[toneOf(e.categories)],
      )}
    >
      <span className="pt-px text-sm leading-5 tabular-nums">
        {e.allDay ? (
          <span className="text-muted-foreground">{t("event.allDay")}</span>
        ) : (
          <>
            <span className="block font-medium">{time.split("–")[0]}</span>
            {time.includes("–") && (
              <span className="block text-muted-foreground">
                <span className="sr-only">{t("event.until")}</span>
                {time.split("–")[1]}
              </span>
            )}
          </>
        )}
      </span>
      <span className="min-w-0 space-y-0.5">
        <span className="block truncate text-sm leading-5 font-medium">{e.title}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Icon className="size-3.5" aria-hidden />
            {tl(`events.kind.${e.kind}` as const)}
          </span>
          {e.job && (
            <span className="truncate">
              <span className="font-mono">{e.job.code}</span>
              {e.job.customer && ` · ${e.job.customer}`}
            </span>
          )}
          {e.assignees.length > 0 && <span className="truncate">{e.assignees.map((a) => a.name.split(" ")[0]).join(", ")}</span>}
        </span>
      </span>
      <EventDetails event={e} code={false} time={false} />
    </button>
  );
}
