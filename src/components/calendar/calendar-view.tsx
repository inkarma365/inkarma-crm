"use client";

import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useLocale, useT } from "@/i18n/client";
import calendarView from "@/i18n/messages/calendar-view";
import type { Locale } from "@/i18n/locales";
import {
  dayLabel,
  groupByDay,
  shiftKey,
  viewRange,
  type CalView,
  type CalWho,
} from "@/domain/calendar";
import { addDaysKey, monthStartKey, romeTime } from "@/domain/rome-time";
import { categoryColorClass, type CategoryRef } from "@/domain/categories";
import { useHydrated } from "@/hooks/use-hydrated";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import { AgendaView } from "./agenda-view";
import { draftFromEvent, EventDialog, newDraft, type CalendarUser, type EventDraft } from "./event-dialog";
import { MonthView } from "./month-view";
import { WeekView } from "./week-view";

type Chip = { /** Needed when two chips can share an href. */ key?: string; href: string; label: string; active: boolean; dot?: string; /** Toggle in a multi-select group: state is in the link name, not announced as the current page. */ multi?: boolean };

/** One group of link chips (inside the shared horizontal scroller on phones). */
function ChipGroup({ label, chips }: { label: string; chips: Chip[] }) {
  return (
    <nav aria-label={label}>
      <ul className="flex gap-1.5">
        {chips.map((c) => (
          <li key={c.key ?? c.href}>
            <Link
              href={c.href}
              scroll={false}
              aria-current={c.active && !c.multi ? "page" : undefined}
              aria-label={c.multi ? `${c.label}${c.active ? ", filtro attivo — rimuovi" : " — aggiungi filtro"}` : undefined}
              className={cn(
                "inline-flex h-11 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap transition-colors md:h-8",
                c.active ? "border-foreground bg-foreground text-background" : "hover:bg-muted",
              )}
            >
              {c.dot && <span className={cn("size-2 rounded-full", c.dot)} aria-hidden />}
              {c.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** "30 nov – 6 dic 2026", "2 – 15 dic 2026", "dicembre 2026". */
function periodTitle(view: CalView, date: string, locale: Locale): string {
  if (view === "mese") return dayLabel(monthStartKey(date), "LLLL yyyy", locale);
  const { startKey, endKey } = viewRange(view, date);
  const last = addDaysKey(endKey, -1);
  if (startKey.slice(0, 4) !== last.slice(0, 4)) return `${dayLabel(startKey, "d MMM yyyy", locale)} – ${dayLabel(last, "d MMM yyyy", locale)}`;
  if (startKey.slice(0, 7) !== last.slice(0, 7)) return `${dayLabel(startKey, "d MMM", locale)} – ${dayLabel(last, "d MMM yyyy", locale)}`;
  return `${dayLabel(startKey, "d", locale)} – ${dayLabel(last, "d MMM yyyy", locale)}`;
}

type State = { view: CalView | null; date: string; who: CalWho; categoryIds: string[] };

function buildHref(s: State): string {
  const q = new URLSearchParams();
  if (s.view) q.set("vista", s.view);
  if (s.date) q.set("d", s.date);
  if (s.who === "miei") q.set("filtro", "miei");
  else if (s.who !== "tutti") q.set("persona", s.who);
  for (const c of s.categoryIds) q.append("categoria", c);
  const str = q.toString();
  return `/calendario${str ? `?${str}` : ""}`;
}

/**
 * The calendar page body. View, date and filters live in the URL (`?vista=&d=&filtro=miei|persona=&categoria=`). Without
 * `vista` the view is automatic: Agenda below md, Month from md (both rendered, CSS picks one, so
 * there is no layout jump on load).
 */
export function CalendarView({
  view,
  date,
  today,
  who,
  categoryIds,
  events,
  users,
  meId,
  categories,
}: State & { today: string; events: CalendarEvent[]; users: CalendarUser[]; meId: string; /** The filter chips: active categories, plus the archived ones that are selected. */ categories: CategoryRef[] }) {
  const t = useT(calendarView);
  const locale = useLocale();
  const viewLabel: Record<CalView, string> = { mese: t("view.mese"), settimana: t("view.settimana"), agenda: t("view.agenda") };
  const navLabel: Record<CalView, { prev: string; next: string }> = {
    mese: { prev: t("prev.mese"), next: t("next.mese") },
    settimana: { prev: t("prev.settimana"), next: t("next.settimana") },
    agenda: { prev: t("prev.agenda"), next: t("next.agenda") },
  };
  const router = useRouter();
  const hydrated = useHydrated();
  const isMobile = useIsMobile();
  const [dialog, setDialog] = useState<{ open: boolean; draft: EventDraft | null }>({ open: false, draft: null });
  const state: State = { view, date, who, categoryIds };
  const dateParam = date === today ? "" : date;
  const href = (patch: Partial<State>) => buildHref({ ...state, date: dateParam, ...patch });

  function openCreate(d: string, time?: string) {
    const draft = newDraft({ date: d, time, today, nowTime: romeTime(new Date()), assigneeIds: [meId] });
    setDialog({ open: true, draft });
  }
  const openEdit = (e: CalendarEvent) => setDialog({ open: true, draft: draftFromEvent(e) });

  function onSaved(d: string) {
    const shown = view ?? (isMobile ? "agenda" : "mese");
    const r = viewRange(shown, date);
    if (d < r.startKey || d >= r.endKey) router.push(href({ date: d }), { scroll: false });
  }

  const body = (v: CalView, auto: boolean) => {
    const r = viewRange(v, date);
    const byDay = groupByDay(events, r.startKey, r.endKey);
    const titleId = `cal-title-${v}`;
    const { prev: prevLabel, next: nextLabel } = navLabel[v];
    const navView = auto ? null : v;
    return (
      <>
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-3">
          <h2 id={titleId} className="order-1 min-w-0 flex-1 text-lg font-semibold first-letter:uppercase md:order-2 md:flex-none">
            {periodTitle(v, date, locale)}
          </h2>
          <div className="order-2 flex items-center gap-1 md:order-1">
            <Button asChild variant="outline" size="icon" className="size-11 md:size-9">
              <Link href={href({ view: navView, date: shiftKey(v, date, -1) })} scroll={false} aria-label={prevLabel}>
                <ChevronLeft aria-hidden />
              </Link>
            </Button>
            <Button asChild variant="outline" className="h-11 md:h-9">
              <Link href={href({ view: navView, date: "" })} scroll={false}>
                {t("today")}
              </Link>
            </Button>
            <Button asChild variant="outline" size="icon" className="size-11 md:size-9">
              <Link href={href({ view: navView, date: shiftKey(v, date, 1) })} scroll={false} aria-label={nextLabel}>
                <ChevronRight aria-hidden />
              </Link>
            </Button>
          </div>
          <nav aria-label={t("viewGroup")} className="order-3 w-full md:ml-auto md:w-auto">
            <ul className="grid grid-cols-3 rounded-lg bg-muted p-1">
              {(["mese", "settimana", "agenda"] as const).map((k) => (
                <li key={k}>
                  <Link
                    href={href({ view: k })}
                    scroll={false}
                    aria-current={k === v ? "page" : undefined}
                    className={cn(
                      "flex h-11 items-center justify-center rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground md:h-7",
                      k === v && "bg-background text-foreground shadow-sm",
                    )}
                  >
                    {viewLabel[k]}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        {v === "mese" && (
          <MonthView
            key={date.slice(0, 7)}
            date={date}
            today={today}
            byDay={byDay}
            labelledBy={titleId}
            onCreate={openCreate}
            onOpen={openEdit}
            moreHref={(k) => href({ view: "agenda", date: k })}
          />
        )}
        {v === "settimana" && (
          <>
            {/* phones: the 7 days as a list (a 7-column time grid is unreadable at 375px) */}
            <div className="md:hidden">
              <AgendaView
                startKey={r.startKey}
                endKey={r.endKey}
                today={today}
                byDay={byDay}
                onCreate={openCreate}
                onOpen={openEdit}
                allDays
                testId="week-list"
              />
            </div>
            <div className="hidden md:block">
              <WeekView
                days={Array.from({ length: 7 }, (_, i) => addDaysKey(r.startKey, i))}
                today={today}
                events={events}
                onCreate={openCreate}
                onOpen={openEdit}
              />
            </div>
          </>
        )}
        {v === "agenda" && (
          <AgendaView startKey={r.startKey} endKey={r.endKey} today={today} byDay={byDay} onCreate={openCreate} onOpen={openEdit} />
        )}
      </>
    );
  };

  return (
    <div data-hydrated={hydrated}>
      <div className="mb-5 flex items-start justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">{t("heading")}</h1>
        <Button
          type="button"
          className="h-11 md:h-9"
          onClick={() => openCreate(date)}
          disabled={!hydrated}
        >
          <Plus aria-hidden />
          {t("new")}
          {/* phones show "Nuovo", the name is always "Nuovo appuntamento" */}
          <span className="sr-only -ml-0.5 md:not-sr-only">{t("newAppointment")}</span>
        </Button>
      </div>
      <div className="-mx-4 mb-5 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:overflow-visible md:px-0">
        <div className="flex w-max items-center gap-3 md:w-auto md:flex-wrap">
          <ChipGroup
            label={t("persons")}
            chips={[
              { href: href({ who: "tutti" }), label: t("all"), active: who === "tutti" },
              { href: href({ who: "miei" }), label: t("mine"), active: who === "miei" },
              ...users
                .filter((u) => u.id !== meId)
                .map((u) => ({ href: href({ who: u.id }), label: u.name, active: who === u.id })),
            ]}
          />
          <span aria-hidden className="h-6 w-px bg-border" />
          <ChipGroup
            label={t("categories")}
            chips={[
              { key: "tutte", href: href({ categoryIds: [] }), label: t("allCategories"), active: categoryIds.length === 0 },
              ...categories.map((c) => ({
                // a second click on an active category removes it from the filter
                key: `categoria:${c.id}`,
                href: href({ categoryIds: categoryIds.includes(c.id) ? categoryIds.filter((x) => x !== c.id) : [...categoryIds, c.id] }),
                label: c.label,
                dot: categoryColorClass(c.color).dot,
                active: categoryIds.includes(c.id),
                multi: true,
              })),
            ]}
          />
        </div>
      </div>
      {view ? (
        body(view, false)
      ) : (
        <>
          <div className="md:hidden">{body("agenda", true)}</div>
          <div className="hidden md:block">{body("mese", true)}</div>
        </>
      )}
      <EventDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
        draft={dialog.draft}
        users={users}
        onSaved={onSaved}
      />
    </div>
  );
}
