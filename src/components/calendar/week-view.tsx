"use client";

import { useEffect, useState } from "react";
import { dayLabel, eventDayKeys, eventTimeLabel, hourBounds, timedLayout } from "@/domain/calendar";
import { minutesOfRomeDay, romeDateKey } from "@/domain/rome-time";
import { useLocale, useT } from "@/i18n/client";
import calendarGrid from "@/i18n/messages/calendar-grid";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import { EventChip, EventDetails } from "./event-item";
import { EVENT_BAR, EVENT_TINT, toneOf } from "./event-style";

const HOUR_PX = 48;

/** Rome wall-clock minutes now, refreshed every minute (client only: null during SSR). */
function useNowMinutes(): { key: string; min: number } | null {
  const [now, setNow] = useState<{ key: string; min: number } | null>(null);
  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setNow({ key: romeDateKey(d), min: minutesOfRomeDay(d) });
    };
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/**
 * Week: 7 columns, hours 08–20 (widened when events fall outside). A click on an empty slot opens
 * a new event at that hour; the day headers are the keyboard path (new event on that day).
 */
export function WeekView({
  days,
  today,
  events,
  onCreate,
  onOpen,
}: {
  days: string[];
  today: string;
  events: CalendarEvent[];
  onCreate: (date: string, time?: string) => void;
  onOpen: (e: CalendarEvent) => void;
}) {
  const t = useT(calendarGrid);
  const locale = useLocale();
  const now = useNowMinutes();
  const layouts = days.map((k) => timedLayout(events, k));
  const { from, to } = hourBounds(layouts.flat());
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  const allDay = days.map((k) => events.filter((e) => e.allDay && eventDayKeys(e).includes(k)));
  const hasAllDay = allDay.some((l) => l.length > 0);

  return (
    <div className="overflow-hidden rounded-xl border bg-card" data-testid="week">
      {/* headers */}
      <div className="grid grid-cols-[2rem_repeat(7,minmax(0,1fr))] border-b bg-muted/40 md:grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]">
        <div aria-hidden />
        {days.map((k) => {
          const isToday = k === today;
          const dayText = dayLabel(k, "EEEE d MMMM", locale);
          return (
            // the weekday sits outside the button (its visible text is the day number, which its
            // full name contains: WCAG 2.5.3); the button's ::after still covers the whole cell
            <div
              key={k}
              className="relative flex min-h-12 flex-col items-center justify-center gap-0.5 border-l py-1 text-xs transition-colors has-[button:hover]:bg-accent/60 has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-ring has-[button:focus-visible]:ring-inset md:flex-row md:gap-1.5"
            >
              <span className="text-muted-foreground" aria-hidden>
                <span className="md:hidden">{dayLabel(k, "EEEEE", locale)}</span>
                <span className="hidden md:inline">{dayLabel(k, "EEE", locale)}</span>
              </span>
              <button
                type="button"
                onClick={() => onCreate(k)}
                aria-current={isToday ? "date" : undefined}
                aria-label={t("day.new", { label: isToday ? t("day.today", { day: dayText }) : dayText })}
                className={cn(
                  "flex size-7 items-center justify-center rounded-full text-sm tabular-nums outline-none after:absolute after:inset-0",
                  isToday && "bg-brand font-semibold text-brand-foreground",
                )}
              >
                {Number(k.slice(8))}
              </button>
            </div>
          );
        })}
      </div>

      {hasAllDay && (
        <div className="grid grid-cols-[2rem_repeat(7,minmax(0,1fr))] border-b md:grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]">
          <div className="flex items-start justify-end pt-1.5 pr-1 text-[10px] leading-tight text-muted-foreground md:pr-2 md:text-xs">
            <span className="hidden md:inline">{t("week.allDay")}</span>
          </div>
          {allDay.map((list, i) => (
            <ul key={days[i]} className="min-w-0 space-y-0.5 border-l p-0.5 md:p-1" aria-label={t("week.allDayOn", { day: dayLabel(days[i], "EEEE d MMMM", locale) })}>
              {list.map((e) => (
                <li key={e.id}>
                  <EventChip event={e} onOpen={onOpen} />
                </li>
              ))}
            </ul>
          ))}
        </div>
      )}

      {/* time grid */}
      <div className="relative grid grid-cols-[2rem_repeat(7,minmax(0,1fr))] md:grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]">
        <div aria-hidden className="relative" style={{ height: hours.length * HOUR_PX }}>
          {hours.map((h, i) => (
            <span
              key={h}
              className={cn(
                "absolute right-1 text-[10px] text-muted-foreground tabular-nums md:right-2 md:text-xs",
                i === 0 ? "translate-y-0.5" : "-translate-y-1/2",
              )}
              style={{ top: i * HOUR_PX }}
            >
              {String(h).padStart(2, "0")}
              <span className="hidden md:inline">:00</span>
            </span>
          ))}
        </div>
        {days.map((k, di) => (
          <div
            key={k}
            role="group"
            aria-label={dayLabel(k, "EEEE d MMMM", locale)}
            className="relative cursor-pointer border-l"
            style={{ height: hours.length * HOUR_PX }}
            onClick={(e) => {
              if (e.target !== e.currentTarget) return;
              const y = e.nativeEvent.offsetY;
              const h = Math.min(to - 1, from + Math.floor(y / HOUR_PX));
              onCreate(k, `${String(h).padStart(2, "0")}:00`);
            }}
          >
            {hours.map((h, i) => (
              <div
                key={h}
                aria-hidden
                className="pointer-events-none absolute inset-x-0 border-t border-border/70"
                style={{ top: i * HOUR_PX }}
              />
            ))}
            {k === today && now && now.key === k && now.min >= from * 60 && now.min <= to * 60 && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 z-20 h-0.5 bg-destructive before:absolute before:-top-[3px] before:-left-1 before:size-2 before:rounded-full before:bg-destructive"
                style={{ top: ((now.min - from * 60) / 60) * HOUR_PX }}
              />
            )}
            {layouts[di].map((b) => {
              const top = ((b.startMin - from * 60) / 60) * HOUR_PX;
              const height = Math.max(((b.endMin - b.startMin) / 60) * HOUR_PX, 22);
              return (
                <button
                  key={b.item.id}
                  type="button"
                  onClick={() => onOpen(b.item)}
                  className={cn(
                    "group absolute z-10 isolate overflow-hidden rounded-sm border-l-[3px] bg-card px-1 py-0.5 text-left text-[10px] leading-tight shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring md:px-1.5 md:text-xs",
                    EVENT_BAR[toneOf(b.item.categories)],
                  )}
                  style={{
                    top,
                    height,
                    left: `calc(${(b.lane / b.lanes) * 100}% + 1px)`,
                    width: `calc(${100 / b.lanes}% - 2px)`,
                  }}
                >
                  <span className={cn("absolute inset-0 -z-10 transition-colors", EVENT_TINT[toneOf(b.item.categories)])} aria-hidden />
                  <span className="block truncate font-medium">{b.item.title}</span>
                  <span className="sr-only">, </span>
                  {/* the time: on screen in tall blocks from md up, otherwise for screen readers only */}
                  <span className={cn(height >= 34 ? "sr-only md:not-sr-only md:block md:truncate" : "sr-only", "text-muted-foreground tabular-nums")}>
                    {eventTimeLabel(b.item, locale)}
                  </span>
                  <EventDetails event={b.item} time={false} />
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

