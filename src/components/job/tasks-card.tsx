"use client";

import { Loader2, Plus, Trash2 } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { addTaskAction, deleteTaskAction, reopenTaskAction } from "@/app/(app)/todo/actions";
import { DeleteTaskDialog } from "@/components/today/row-menu";
import { AssigneeSelect, addedToast, DueField, dueDateOf, TASK_TITLE_MAX, type DueChoice, type TaskUser } from "@/components/today/quick-add-task";
import { CHECK_HIT, useCompleteTask } from "@/components/today/todo-row-task";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { shortDayLabel } from "@/domain/calendar";
import { addDaysKey } from "@/domain/rome-time";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";
import type { JobTask } from "@/server/tasks";
import { useLocale, useT } from "@/i18n/client";
import type { Locale } from "@/i18n/locales";
import jobsDetail from "@/i18n/messages/jobs-detail";
import type { Translator } from "@/i18n/translate";

export type JobTaskView = JobTask & { canAct: boolean };

type TaskT = Translator<typeof jobsDetail.it>;

function dueText(key: string, today: string, t: TaskT, locale: Locale): string {
  if (key === today) return t("tasks.today");
  if (key === addDaysKey(today, 1)) return t("tasks.tomorrow");
  return shortDayLabel(key, today, locale);
}

function OpenTask({ t, today, closed }: { t: JobTaskView; today: string; closed: boolean }) {
  const tt = useT(jobsDetail);
  const locale = useLocale();
  const id = useId();
  const hydrated = useHydrated();
  const { done, pending, complete } = useCompleteTask(t.id, t.title);
  const [confirm, setConfirm] = useState(false);
  const [deleting, startDelete] = useTransition();
  const overdue = !!t.dueDate && t.dueDate < today;
  return (
    <li className={cn("flex items-start gap-1", done && "opacity-60")}>
      <span className={CHECK_HIT}>
        <Checkbox
          id={id}
          checked={done}
          disabled={closed || !t.canAct || !hydrated || done || pending}
          onCheckedChange={(v) => v === true && complete()}
          className="size-5 rounded-full after:-inset-3"
        />
      </span>
      <div className="min-w-0 flex-1 py-2">
        <label htmlFor={id} className={cn("block text-sm leading-snug font-medium break-words", done && "text-muted-foreground line-through")}>
          {t.title}
        </label>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t.assigneeName}
          {t.dueDate && (
            <span className={cn(overdue && "font-medium text-red-700 dark:text-red-300", t.dueDate === today && "font-medium text-amber-800 dark:text-amber-300")}>
              {" · "}
              {overdue ? tt("tasks.overdue") : tt("tasks.due")}
              {dueText(t.dueDate, today, tt, locale)}
            </span>
          )}
        </p>
      </div>
      {!closed && t.canAct && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11 shrink-0 text-muted-foreground md:size-8"
            aria-label={tt("tasks.delete", { title: t.title })}
            disabled={!hydrated || deleting || done}
            onClick={() => setConfirm(true)}
          >
            {deleting ? <Loader2 className="animate-spin" aria-hidden /> : <Trash2 aria-hidden />}
          </Button>
          <DeleteTaskDialog
            open={confirm}
            onOpenChange={setConfirm}
            title={t.title}
            onConfirm={() =>
              startDelete(async () => {
                const r = await deleteTaskAction(t.id);
                if (r.ok) toast.success(tt("tasks.deleted"));
                else toast.error(r.error);
              })
            }
          />
        </>
      )}
    </li>
  );
}

function DoneTask({ t, closed }: { t: JobTaskView; closed: boolean }) {
  const tt = useT(jobsDetail);
  const id = useId();
  const hydrated = useHydrated();
  const [pending, start] = useTransition();
  return (
    <li className="flex items-start gap-1">
      <span className={CHECK_HIT}>
        <Checkbox
          id={id}
          checked
          disabled={closed || !t.canAct || !hydrated || pending}
          onCheckedChange={(v) =>
            v === false &&
            start(async () => {
              const r = await reopenTaskAction(t.id);
              if (r.ok) toast.success(tt("tasks.reopened"));
              else toast.error(r.error);
            })
          }
          className="size-5 rounded-full after:-inset-3"
          aria-describedby={`${id}-by`}
        />
      </span>
      <div className="min-w-0 flex-1 py-2">
        <label htmlFor={id} className="block text-sm leading-snug break-words text-muted-foreground line-through">
          {t.title}
        </label>
        <p id={`${id}-by`} className="mt-0.5 text-xs text-muted-foreground">
          {tt("tasks.done")}
          {t.doneByName ? tt("tasks.doneBy", { name: t.doneByName }) : ""}
        </p>
      </div>
    </li>
  );
}

function AddTaskForm({ jobId, users, meId }: { jobId: string; users: TaskUser[]; meId: string }) {
  const tt = useT(jobsDetail);
  const locale = useLocale();
  const hydrated = useHydrated();
  const inputId = useId();
  const errorId = useId();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState<{ choice: DueChoice; date: string }>({ choice: "nessuna", date: "" });
  const [assigneeId, setAssigneeId] = useState(meId);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError(tt("tasks.titleRequired"));
      document.getElementById(inputId)?.focus();
      return;
    }
    setError(null);
    start(async () => {
      const r = await addTaskAction({ title, jobId, assigneeId, dueDate: dueDateOf(due.choice, due.date) });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      addedToast(users, meId, assigneeId, locale);
      setTitle("");
      setDue({ choice: "nessuna", date: "" });
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3 border-t pt-3" noValidate data-hydrated={hydrated}>
      <Input
        id={inputId}
        aria-label={tt("tasks.newLabel")}
        placeholder={tt("tasks.placeholder")}
        value={title}
        maxLength={TASK_TITLE_MAX}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(e) => setTitle(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="h-11 md:h-9"
        disabled={pending}
      />
      <DueField compact choice={due.choice} date={due.date} onChange={(choice, date) => setDue({ choice, date })} disabled={pending} />
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <AssigneeSelect compact users={users} meId={meId} value={assigneeId} onChange={setAssigneeId} disabled={pending} />
        </div>
        <Button type="submit" variant="outline" className="h-11 shrink-0 md:h-8" disabled={!hydrated || pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
          {tt("tasks.add")}
          <span className="sr-only">{tt("tasks.addSr")}</span>
        </Button>
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

/**
 * Job page "Attività": checklist (open first, completed at the bottom) and a quick add with
 * assignee and due date. `closed` (chiuso / annullato): read-only, the server refuses too.
 */
export function TasksCard({
  jobId,
  tasks,
  users,
  meId,
  today,
  closed,
}: {
  jobId: string;
  tasks: JobTaskView[];
  users: TaskUser[];
  meId: string;
  /** Rome day key, from the server. */
  today: string;
  closed: boolean;
}) {
  const tt = useT(jobsDetail);
  const open = tasks.filter((t) => !t.doneAt);
  const done = tasks.filter((t) => t.doneAt);
  return (
    <div className="space-y-3">
      {open.length > 0 ? (
        <ul className="-ml-3 space-y-0.5" aria-label={tt("tasks.openList")}>
          {open.map((t) => (
            <OpenTask key={t.id} t={t} today={today} closed={closed} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{done.length > 0 ? tt("tasks.allDone") : tt("tasks.none")}</p>
      )}
      {done.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-xs font-medium text-muted-foreground">{tt("tasks.doneCount", { count: done.length })}</h3>
          <ul className="-ml-3 space-y-0.5" aria-label={tt("tasks.doneList")}>
            {done.map((t) => (
              <DoneTask key={t.id} t={t} closed={closed} />
            ))}
          </ul>
        </div>
      )}
      {closed ? (
        <p className="text-xs text-muted-foreground">{tt("tasks.closed")}</p>
      ) : (
        <AddTaskForm jobId={jobId} users={users} meId={meId} />
      )}
    </div>
  );
}
