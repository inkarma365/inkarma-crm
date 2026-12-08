"use client";

import { CalendarPlus } from "lucide-react";
import Link from "next/link";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { dayLabel, eventDayKeys, eventTimeLabel, type EventKind } from "@/domain/calendar";
import { romeDateKey, romeTime } from "@/domain/rome-time";
import { useLocale, useT } from "@/i18n/client";
import calendarEvent from "@/i18n/messages/calendar-event";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import { draftFromEvent, EventDialog, newDraft, type CalendarUser, type EventDraft } from "./event-dialog";
import { EventDetails } from "./event-item";
import { EVENT_TONE, KIND_ICON, toneOf } from "./event-style";

type JobEventsApi = {
  openNew: (kind?: EventKind) => void;
  openEdit: (e: CalendarEvent) => void;
};
const Ctx = createContext<JobEventsApi | null>(null);

/** The job page's event dialog opener (null outside a job page): used by the card and the status toast. */
export function useJobEvents(): JobEventsApi | null {
  return useContext(Ctx);
}

/**
 * Wraps the job page: one event dialog prefilled with the job and its assignees
 * (the current user when nobody is assigned).
 */
export function JobEventsProvider({
  job,
  assigneeIds,
  users,
  meId,
  children,
}: {
  job: { id: string; code: string };
  assigneeIds: string[];
  users: CalendarUser[];
  meId: string;
  children: ReactNode;
}) {
  const [dialog, setDialog] = useState<{
    open: boolean;
    draft: EventDraft | null;
  }>({ open: false, draft: null });
  const api = useMemo<JobEventsApi>(
    () => ({
      openNew: (kind = "appuntamento") => {
        const now = new Date();
        const active = assigneeIds.filter((id) => users.some((u) => u.id === id));
        setDialog({
          open: true,
          draft: newDraft({
            date: romeDateKey(now),
            today: romeDateKey(now),
            nowTime: romeTime(now),
            kind,
            job,
            assigneeIds: active.length ? active : [meId],
          }),
        });
      },
      openEdit: (e) => setDialog({ open: true, draft: draftFromEvent(e) }),
    }),
    [assigneeIds, users, meId, job],
  );
  return (
    <Ctx.Provider value={api}>
      {children}
      <EventDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} draft={dialog.draft} users={users} />
    </Ctx.Provider>
  );
}

/**
 * "Appuntamenti" card body: the job's events (past ones dimmed) and "Aggiungi al calendario".
 * `closed` (terminal job): read-only list, no new appointments (the server refuses them too).
 */
export function JobEventsList({ events, today, closed = false }: { events: CalendarEvent[]; today: string; closed?: boolean }) {
  const api = useJobEvents();
  const hydrated = useHydrated();
  const t = useT(calendarEvent);
  const locale = useLocale();
  const upcoming = events.filter((e) => eventDayKeys(e).at(-1)! >= today);
  const past = events.filter((e) => !upcoming.includes(e)).slice(-3);
  const rows = [...past, ...upcoming];
  return (
    <div className="space-y-3" data-hydrated={hydrated}>
      {rows.length > 0 ? (
        <ul className="space-y-1.5" aria-label={t("job.listLabel")}>
          {rows.map((e) => {
            const Icon = KIND_ICON[e.kind];
            const key = romeDateKey(e.startsAt);
            const isPast = !upcoming.includes(e);
            return (
              <li key={e.id}>
                {closed ? (
                  <div
                    className={cn(
                      "flex min-h-12 items-center gap-3 rounded-lg border-l-4 px-3 py-2 text-sm",
                      EVENT_TONE[toneOf(e.categories)],
                      isPast && "opacity-60",
                    )}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{e.title}</span>
                      <span className="block text-xs text-muted-foreground first-letter:uppercase">
                        {key === today ? t("job.today") : dayLabel(key, "EEE d MMM", locale)}
                        {!e.allDay && ` · ${eventTimeLabel(e, locale)}`}
                      </span>
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => api?.openEdit(e)}
                    disabled={!hydrated}
                    className={cn(
                      "flex min-h-12 w-full items-center gap-3 rounded-lg border-l-4 px-3 py-2 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      EVENT_TONE[toneOf(e.categories)],
                      isPast && "opacity-60",
                    )}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{e.title}</span>
                      <span className="block text-xs text-muted-foreground first-letter:uppercase">
                        {key === today ? t("job.today") : dayLabel(key, "EEE d MMM", locale)}
                        {!e.allDay && ` · ${eventTimeLabel(e, locale)}`}
                      </span>
                    </span>
                    <EventDetails event={e} time={false} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("job.empty")}</p>
      )}
      {closed && <p className="text-xs text-muted-foreground">{t("job.closed")}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {!closed && (
          <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => api?.openNew()} disabled={!hydrated || !api}>
            <CalendarPlus aria-hidden />
            {t("job.add")}
          </Button>
        )}
        {upcoming[0] && (
          <Link
            href={`/calendario?d=${romeDateKey(upcoming[0].startsAt)}`}
            className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline md:min-h-0"
          >
            {t("job.open")}
          </Link>
        )}
      </div>
    </div>
  );
}
