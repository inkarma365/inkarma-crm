"use client";

import { CalendarPlus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addDaysKey } from "@/domain/rome-time";
import { dayLabel } from "@/domain/calendar";
import { useLocale, useT } from "@/i18n/client";
import calendarGrid from "@/i18n/messages/calendar-grid";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import { EventRow } from "./event-item";

/** One day of the list: heading with "+" (new event that day) and its events. */
export function AgendaDay({
  dayKey,
  today,
  events,
  onCreate,
  onOpen,
  headingLevel = 3,
  idPrefix = "agenda",
}: {
  dayKey: string;
  today: string;
  events: CalendarEvent[];
  onCreate: (date: string) => void;
  onOpen: (e: CalendarEvent) => void;
  headingLevel?: 2 | 3;
  /** Heading id prefix: unique when two lists of the same day are in the DOM (auto view). */
  idPrefix?: string;
}) {
  const t = useT(calendarGrid);
  const locale = useLocale();
  const H = headingLevel === 2 ? "h2" : "h3";
  const isToday = dayKey === today;
  const rel = isToday ? t("agenda.today") : dayKey === addDaysKey(today, 1) ? t("agenda.tomorrow") : null;
  return (
    <section aria-labelledby={`${idPrefix}-${dayKey}`} data-day={dayKey} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <H id={`${idPrefix}-${dayKey}`} className="flex min-w-0 items-baseline gap-2 text-sm">
          {rel && (
            <span className={cn("font-semibold", isToday ? "text-brand" : "text-foreground")}>{rel}</span>
          )}
          <span className={cn("truncate first-letter:uppercase", rel ? "text-muted-foreground" : "font-semibold")}>
            {dayLabel(dayKey, "EEEE d MMMM", locale)}
          </span>
        </H>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 text-muted-foreground md:size-8"
          aria-label={t("agenda.newOn", { day: dayLabel(dayKey, "EEEE d MMMM", locale) })}
          onClick={() => onCreate(dayKey)}
        >
          <Plus aria-hidden />
        </Button>
      </div>
      {events.length > 0 ? (
        <ul className="space-y-1.5">
          {events.map((e) => (
            <li key={e.id}>
              <EventRow event={e} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed px-3 py-3 text-sm text-muted-foreground">{t("agenda.empty")}</p>
      )}
    </section>
  );
}

/**
 * Agenda: the days of the range that have events (today always), as a list. `allDays`: every day
 * of the range (the week on phones), each with its "+".
 */
export function AgendaView({
  startKey,
  endKey,
  today,
  byDay,
  onCreate,
  onOpen,
  allDays = false,
  testId = "agenda",
}: {
  startKey: string;
  endKey: string;
  today: string;
  byDay: Map<string, CalendarEvent[]>;
  onCreate: (date: string) => void;
  onOpen: (e: CalendarEvent) => void;
  allDays?: boolean;
  testId?: string;
}) {
  const t = useT(calendarGrid);
  const locale = useLocale();
  const keys: string[] = [];
  if (allDays) for (let k = startKey; k < endKey; k = addDaysKey(k, 1)) keys.push(k);
  else {
    keys.push(...byDay.keys());
    if (today >= startKey && today < endKey && !byDay.has(today)) keys.push(today);
    keys.sort();
  }
  if (keys.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-12 text-center">
        <CalendarPlus className="size-8 text-muted-foreground" aria-hidden />
        <p className="text-sm text-muted-foreground">
          {t("agenda.emptyRange", {
            from: dayLabel(startKey, "d MMMM", locale),
            to: dayLabel(addDaysKey(endKey, -1), "d MMMM", locale),
          })}
        </p>
        <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => onCreate(startKey)}>
          <Plus aria-hidden />
          {t("agenda.newAppointment")}
        </Button>
      </div>
    );
  }
  return (
    <div className={allDays ? "space-y-4" : "space-y-6"} data-testid={testId}>
      {keys.map((k) => (
        <AgendaDay
          key={k}
          dayKey={k}
          today={today}
          events={byDay.get(k) ?? []}
          onCreate={onCreate}
          onOpen={onOpen}
          idPrefix={testId}
        />
      ))}
    </div>
  );
}
