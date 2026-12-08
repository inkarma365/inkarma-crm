"use client";

import { CheckCheck, ChevronRight, Hourglass, Pin, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useId, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { resetTodoOrderAction } from "@/app/(app)/todo/actions";
import { KIND_ICON, EVENT_TONE, toneOf } from "@/components/calendar/event-style";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { eventTimeLabel } from "@/domain/calendar";
import type { Ranked } from "@/domain/priority";
import { romeDateKey } from "@/domain/rome-time";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import { useT, useLocale } from "@/i18n/client";
import shellToday from "@/i18n/messages/shell-today";
import { SortableList } from "./sortable-list";
import { LIST, TodoRow } from "./todo-row";
import { projectHref } from "@/domain/paths";

export type TodoListData = {
  todayEvents: CalendarEvent[];
  pinned: Ranked[];
  todo: Ranked[];
  waiting: Ranked[];
  manualOrder: boolean;
};

function Section({
  title,
  icon,
  count,
  action,
  children,
  className,
}: {
  title: string;
  icon?: ReactNode;
  count?: number;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("space-y-2", className)}>
      <div className="flex items-center gap-2 px-1">
        {icon}
        <h2 id={id} className="text-sm font-semibold tracking-tight">
          {title}
        </h2>
        {count !== undefined && count > 0 && (
          <span className="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground tabular-nums" aria-hidden>
            {count}
          </span>
        )}
        {action && <div className="-my-2 ml-auto md:-my-1.5">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/** Drops the user's own order of "Da fare". */
function AutoOrderButton({ disabled }: { disabled: boolean }) {
  const t = useT(shellToday);
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-11 text-muted-foreground md:h-8"
      disabled={disabled || pending}
      onClick={() =>
        start(async () => {
          const r = await resetTodoOrderAction();
          if (!r.ok) toast.error(r.error);
          else toast.success(t("todo.autoOrderDone"));
        })
      }
    >
      <RotateCcw aria-hidden />
      {t("todo.autoOrder")}
    </Button>
  );
}

/** Today's appointments: compact rows to the job (or the calendar day). */
function TodayEvents({ events }: { events: CalendarEvent[] }) {
  const t = useT(shellToday);
  const locale = useLocale();
  return (
    <ul className="space-y-1.5">
      {events.map((e) => {
        const Icon = KIND_ICON[e.kind];
        return (
          <li key={e.id}>
            <Link
              href={e.job ? projectHref(e.job.id) : `/calendario?d=${romeDateKey(e.startsAt)}`}
              className={cn(
                "flex min-h-12 items-center gap-3 rounded-lg border-l-4 px-3 py-2 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                EVENT_TONE[toneOf(e.categories)],
              )}
            >
              <span className="w-12 shrink-0 font-medium tabular-nums">{e.allDay ? t("events.allDay") : eventTimeLabel(e, locale).split("–")[0]}</span>
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{e.title}</span>
                {e.job && !e.title.includes(e.job.code) && <span className="font-mono text-muted-foreground"> · {e.job.code}</span>}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Empty({ pinned }: { pinned: boolean }) {
  const t = useT(shellToday);
  if (pinned) {
    return <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{t("todo.emptyPinned")}</p>;
  }
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-brand/12 text-brand">
        <CheckCheck className="size-6" aria-hidden />
      </span>
      <p className="font-medium">{t("todo.emptyTitle")}</p>
      <p className="max-w-xs text-sm text-muted-foreground">{t("todo.emptyText")}</p>
    </div>
  );
}

/**
 * Home "Da fare": Appuntamenti, In cima (pinned), Da fare (by priority until the user drags it),
 * In attesa del cliente (by waiting time). In cima and Da fare are reordered by drag and drop.
 */
export function TodoList({ data }: { data: TodoListData }) {
  const t = useT(shellToday);
  const hydrated = useHydrated();
  const [waitingOpen, setWaitingOpen] = useState(false);
  const waitingId = useId();
  const { pinned, todo, waiting, todayEvents, manualOrder } = data;
  return (
    <div className="space-y-6" data-hydrated={hydrated}>
      {todayEvents.length > 0 && (
        <Section title={t("todo.appointments")} count={todayEvents.length}>
          <TodayEvents events={todayEvents} />
        </Section>
      )}

      {pinned.length > 0 && (
        <Section title={t("todo.pinned")} icon={<Pin className="size-4 text-brand" aria-hidden />} count={pinned.length}>
          <SortableList list="pinned" items={pinned} />
        </Section>
      )}

      <Section
        title={t("todo.todo")}
        count={todo.length}
        action={manualOrder && todo.length > 1 ? <AutoOrderButton disabled={!hydrated} /> : undefined}
      >
        {todo.length === 0 ? (
          <Empty pinned={pinned.length > 0} />
        ) : (
          <SortableList list="todo" items={todo} />
        )}
      </Section>

      {waiting.length > 0 && (
        <section aria-labelledby={waitingId}>
          <Collapsible open={waitingOpen} onOpenChange={setWaitingOpen} className="space-y-2">
            <h2 id={waitingId} className="text-sm font-semibold tracking-tight">
              <CollapsibleTrigger className="-mx-1 flex min-h-11 w-full items-center gap-2 rounded-md px-1 text-left hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:min-h-8">
                <Hourglass className="size-4 text-muted-foreground" aria-hidden />
                {t("todo.waiting", { count: waiting.length })}
                <ChevronRight className={cn("ml-auto size-4 text-muted-foreground transition-transform", waitingOpen && "rotate-90")} aria-hidden />
              </CollapsibleTrigger>
            </h2>
            <CollapsibleContent>
              <ul className={LIST}>
                {waiting.map((item) => (
                  <TodoRow key={item.id} item={item} pinned={false} move={null} waiting />
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        </section>
      )}
    </div>
  );
}
