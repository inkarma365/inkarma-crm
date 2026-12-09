"use client";

import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { completeTaskAction, reopenTaskAction } from "@/app/(app)/todo/actions";
import { UrgencyBadge } from "@/components/job/status-badge";
import { categoryColorClass } from "@/domain/categories";
import { Checkbox } from "@/components/ui/checkbox";
import type { TodoTask } from "@/domain/priority";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";
import { DRAGGING, type RowProps } from "./row-drag";
import { RowMenu } from "./row-menu";
import { Reasons } from "./todo-row-job";
import { projectHref } from "@/domain/paths";
import { useLocale, useT } from "@/i18n/client";
import { shortDayLabel } from "@/domain/calendar";
import { romeDateKey } from "@/domain/rome-time";
import common from "@/i18n/messages/common";
import jobsList from "@/i18n/messages/jobs-list";
import shellToday from "@/i18n/messages/shell-today";

/**
 * Checkbox slot: the box stays 20 px; its `after:-inset-3` pseudo-element makes the button
 * itself 44×44, filling this slot.
 */
export const CHECK_HIT = "flex size-11 shrink-0 items-center justify-center";

/**
 * Completes a task with an "Annulla" toast. Returns the optimistic checked state and the toggle:
 * the row shows as done at once; the server refresh then removes it (or brings it back on undo).
 */
export function useCompleteTask(id: string, title: string) {
  const t = useT(shellToday);
  const tc = useT(common);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  function complete() {
    setDone(true);
    start(async () => {
      const r = await completeTaskAction(id);
      if (!r.ok) {
        setDone(false);
        toast.error(r.error);
        return;
      }
      toast.success(t("row.taskDone"), {
        description: title,
        duration: 8000, // time to reach "Annulla"
        action: {
          label: tc("undo"),
          onClick: async () => {
            setDone(false);
            const u = await reopenTaskAction(id);
            if (!u.ok) toast.error(u.error);
          },
        },
      });
    });
  }
  return { done, pending, complete };
}

/** One of my tasks in the home list: checkbox (labelled by the title), job, due date, "⋯". */
export function TodoRowTask({ item, pinned, move, drag }: RowProps<TodoTask>) {
  const t = useT(shellToday);
  const tj = useT(jobsList);
  const id = useId();
  const locale = useLocale();
  const hydrated = useHydrated();
  const { done, pending, complete } = useCompleteTask(item.id, item.title);
  return (
    <li
      ref={drag?.ref}
      style={drag?.style}
      className={cn("transition-opacity", drag && "border-l-[3px] border-l-transparent", done && "opacity-60", drag?.dragging && DRAGGING)}
    >
      <div className={cn("flex items-start gap-1 py-1.5 pr-1", drag ? "pl-0" : "pl-1 md:pl-2")}>
        {drag?.handle}
        <span className={CHECK_HIT}>
          <Checkbox
            id={id}
            checked={done}
            disabled={!hydrated || done || pending}
            onCheckedChange={(v) => v === true && complete()}
            className="size-5 rounded-full after:-inset-3"
          />
        </span>
        <div className="min-w-0 flex-1 space-y-1 py-2">
          <label htmlFor={id} className={cn("block text-sm leading-snug font-medium break-words", done && "text-muted-foreground line-through")}>
            {item.title}
          </label>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {item.job ? (
              <Link
                href={projectHref(item.job.id)}
                className="-my-3 inline-flex min-h-11 items-center gap-1.5 font-mono font-medium text-foreground/80 underline-offset-4 hover:underline md:my-0 md:min-h-0"
              >
                <span className={cn("size-2 rounded-full", categoryColorClass(item.job.categories[0]?.color).dot)} aria-hidden />
                {item.job.code}
              </Link>
            ) : (
              <span>{t("row.reminder")}</span>
            )}
            <UrgencyBadge urgency={item.urgency} hideStandard labelText={tj(`urgency.${item.urgency}`)} />
            <Reasons reasons={item.reasons} />
            {item.dueLabel && (
              <span className="inline-flex h-5 items-center gap-1 rounded-full bg-muted px-2 font-medium whitespace-nowrap">
                <CalendarDays className="size-3" aria-hidden />
                <span className="sr-only">{t("row.dueSr")}</span>
                {locale === "it" || !item.dueDate ? item.dueLabel : shortDayLabel(item.dueDate, romeDateKey(new Date()), locale)}
              </span>
            )}
            {item.assignedBy && <span>{t("row.assignedBy", { name: item.assignedBy })}</span>}
          </div>
        </div>
        <RowMenu label={item.title} kind="task" refId={item.id} pinned={pinned} move={move} canDelete disabled={done} />
      </div>
    </li>
  );
}
