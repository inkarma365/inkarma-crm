"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useHydrated } from "@/hooks/use-hydrated";
import { useIsMobile } from "@/hooks/use-mobile";
import { dayLabel, monthWeeks } from "@/domain/calendar";
import { addDaysKey, monthStartKey } from "@/domain/rome-time";
import { useLocale, useT } from "@/i18n/client";
import calendarGrid from "@/i18n/messages/calendar-grid";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import { AgendaDay } from "./agenda-view";
import { EventChip } from "./event-item";
import { EVENT_DOT, toneOf } from "./event-style";

const MAX_CHIPS = 3;

/**
 * Month grid (ARIA grid, arrow keys move between days, Home/End to week start/end). Desktop:
 * up to 3 events per day plus "+N", a click on the day opens a new event on that date.
 * Phones: dots per day; a tap selects the day and lists its events below, with "+" to add.
 */
export function MonthView({
  date,
  today,
  byDay,
  labelledBy,
  onCreate,
  onOpen,
  moreHref,
}: {
  date: string;
  today: string;
  byDay: Map<string, CalendarEvent[]>;
  labelledBy: string;
  onCreate: (date: string) => void;
  onOpen: (e: CalendarEvent) => void;
  moreHref: (date: string) => string;
}) {
  // phone vs desktop behaviour is known only on the client: until then the day buttons are inert
  // and neutral (no "nuovo appuntamento" label, no selection), so SSR never promises the wrong one
  const t = useT(calendarGrid);
  const locale = useLocale();
  const hydrated = useHydrated();
  const phone = useIsMobile();
  const mode = !hydrated ? null : phone ? "mobile" : "desktop";
  const isMobile = mode === "mobile";
  const weeks = monthWeeks(date);
  const month = date.slice(0, 7);
  const inMonth = (k: string) => k.startsWith(month);
  const initial = inMonth(date) && date !== monthStartKey(date) ? date : inMonth(today) ? today : monthStartKey(date);
  const [selected, setSelected] = useState(initial);
  const [focusKey, setFocusKey] = useState(initial);
  const [moved, setMoved] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const first = weeks[0][0];
  const last = weeks.at(-1)![6];
  // weekday names come from date-fns (locale-aware), taken from the first week of the grid (Monday first)
  const weekdays = weeks[0].map((k) => ({
    letter: dayLabel(k, "EEEEE", locale),
    short: dayLabel(k, "EEE", locale),
    full: dayLabel(k, "EEEE", locale),
  }));

  useEffect(() => {
    if (!moved) return;
    gridRef.current?.querySelector<HTMLButtonElement>(`button[data-day="${focusKey}"]`)?.focus();
  }, [focusKey, moved]);

  function onKeyDown(e: React.KeyboardEvent) {
    const key = (e.target as HTMLElement).dataset.day;
    if (!key) return;
    const delta: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let next: string | null = null;
    if (e.key in delta) next = addDaysKey(key, delta[e.key]);
    else if (e.key === "Home") next = addDaysKey(key, -((weeks.flat().indexOf(key) % 7) || 0));
    else if (e.key === "End") next = addDaysKey(key, 6 - (weeks.flat().indexOf(key) % 7));
    if (!next) return;
    e.preventDefault();
    if (next < first || next > last) return;
    setMoved(true);
    setFocusKey(next);
  }

  function activate(k: string) {
    if (!mode) return;
    setFocusKey(k);
    if (isMobile) setSelected(k);
    else onCreate(k);
  }

  return (
    <div>
      <div
        ref={gridRef}
        role="grid"
        aria-labelledby={labelledBy}
        onKeyDown={onKeyDown}
        className="overflow-hidden rounded-xl border bg-card"
      >
        <div role="row" className="grid grid-cols-7 border-b bg-muted/40">
          {weekdays.map(({ letter, short, full }) => (
            <div key={full} role="columnheader" className="py-2 text-center text-xs font-medium text-muted-foreground">
              <span aria-hidden className="md:hidden">
                {letter}
              </span>
              <span aria-hidden className="hidden md:inline">
                {short}
              </span>
              <span className="sr-only">{full}</span>
            </div>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0]} role="row" className="grid grid-cols-7 border-b last:border-b-0">
            {week.map((k) => {
              const events = byDay.get(k) ?? [];
              const isToday = k === today;
              const isSel = isMobile && k === selected;
              const out = !inMonth(k);
              const dayText = dayLabel(k, "EEEE d MMMM", locale);
              const label = isToday ? t("day.today", { day: dayText }) : dayText;
              return (
                <div
                  key={k}
                  role="gridcell"
                  aria-selected={isMobile ? isSel : undefined}
                  className={cn(
                    "relative min-h-14 border-r last:border-r-0 md:min-h-32",
                    out && "bg-muted/30",
                    isToday && "bg-brand/[0.06]",
                  )}
                >
                  <button
                    type="button"
                    data-day={k}
                    tabIndex={k === focusKey ? 0 : -1}
                    aria-current={isToday ? "date" : undefined}
                    aria-label={
                      mode === "desktop"
                        ? t("day.new", { label })
                        : events.length > 0
                          ? t.plural("day.count", events.length, { label })
                          : label
                    }
                    aria-disabled={mode ? undefined : true}
                    onClick={() => activate(k)}
                    className={cn(
                      "absolute inset-0 flex flex-col items-center pt-1.5 transition-colors outline-none hover:bg-accent/50 focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:items-start md:px-2",
                      isSel && "bg-accent",
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-7 items-center justify-center rounded-full text-sm tabular-nums",
                        out && "text-muted-foreground",
                        isToday && "bg-brand font-semibold text-brand-foreground",
                        isSel && !isToday && "bg-foreground text-background",
                      )}
                    >
                      {Number(k.slice(8))}
                    </span>
                  </button>
                  {/* phones: dots */}
                  {events.length > 0 && (
                    <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-0.5 md:hidden">
                      {events.slice(0, MAX_CHIPS).map((e) => (
                        <span key={e.id} className={cn("size-1.5 rounded-full", EVENT_DOT[toneOf(e.categories)])} />
                      ))}
                    </div>
                  )}
                  {/* desktop: chips above the day button */}
                  {events.length > 0 && (
                    <ul className="pointer-events-none relative z-10 hidden space-y-0.5 px-1 pt-9 pb-1 md:block">
                      {events.slice(0, MAX_CHIPS).map((e) => (
                        <li key={e.id} className="pointer-events-auto">
                          <EventChip event={e} onOpen={onOpen} />
                        </li>
                      ))}
                      {events.length > MAX_CHIPS && (
                        <li className="pointer-events-auto">
                          <Link
                            href={moreHref(k)}
                            scroll={false}
                            className="block rounded-sm px-1.5 text-xs leading-5 font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                            aria-label={t("day.allOf", { day: dayLabel(k, "EEEE d MMMM", locale) })}
                          >
                            {t.plural("chips.more", events.length - MAX_CHIPS)}
                          </Link>
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-5 md:hidden" aria-live="polite">
        <AgendaDay
          dayKey={selected}
          today={today}
          events={byDay.get(selected) ?? []}
          onCreate={onCreate}
          onOpen={onOpen}
          headingLevel={2}
          idPrefix="month-day"
        />
      </div>
    </div>
  );
}
