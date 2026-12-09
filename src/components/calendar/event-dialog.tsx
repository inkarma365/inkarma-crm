"use client";

import { Check, ExternalLink, Loader2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { createEventAction, deleteEventAction, updateEventAction } from "@/app/(app)/calendario/actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { projectHref } from "@/domain/paths";
import { EVENT_KIND_LABELS, EVENT_KINDS, KIND_DURATION, dayLabel, type EventKind } from "@/domain/calendar";
import { romeDateKey, romeTime } from "@/domain/rome-time";
import { useLocale, useT } from "@/i18n/client";
import calendarEvent from "@/i18n/messages/calendar-event";
import common from "@/i18n/messages/common";
import labels from "@/i18n/messages/labels";
import { cn, HIT_44 } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import { KIND_ICON } from "./event-style";

/** What the dialog edits. `id` set = existing event. */
export type EventDraft = {
  id?: string;
  title: string;
  kind: EventKind;
  allDay: boolean;
  date: string;
  startTime: string;
  endTime: string;
  job: { id: string; code: string } | null;
  assigneeIds: string[];
};

export type CalendarUser = { id: string; name: string };

function addMinutes(time: string, min: number): string {
  const [h, m] = time.split(":").map(Number);
  const t = Math.min(h * 60 + m + min, 23 * 60 + 59);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/**
 * A new event: on `date` at `time` (default: the next full hour today within 8–19, else 09:00),
 * lasting the kind's usual duration; a deadline is a whole day.
 */
export function newDraft(o: {
  date: string;
  time?: string;
  kind?: EventKind;
  today?: string;
  nowTime?: string;
  job?: { id: string; code: string } | null;
  assigneeIds: string[];
}): EventDraft {
  const kind = o.kind ?? "appuntamento";
  let start = o.time;
  if (!start) {
    const nextHour = o.nowTime ? Number(o.nowTime.slice(0, 2)) + 1 : 9;
    start = o.date === o.today && nextHour >= 8 && nextHour <= 19 ? `${String(nextHour).padStart(2, "0")}:00` : "09:00";
  }
  const duration = KIND_DURATION[kind];
  return {
    // the title is shared data (team, ICS, Google): its default is Italian whoever creates the event
    title: o.job ? EVENT_KIND_LABELS[kind] : "",
    kind,
    allDay: duration === "allDay" && !o.time,
    date: o.date,
    startTime: start,
    endTime: addMinutes(start, duration === "allDay" ? 60 : duration),
    job: o.job ? { id: o.job.id, code: o.job.code } : null,
    assigneeIds: o.assigneeIds,
  };
}

export function draftFromEvent(e: CalendarEvent): EventDraft {
  const start = romeTime(e.startsAt);
  return {
    id: e.id,
    title: e.title,
    kind: e.kind,
    allDay: e.allDay,
    date: romeDateKey(e.startsAt),
    startTime: start,
    endTime: e.endsAt && !e.allDay ? romeTime(e.endsAt) : addMinutes(start, 60),
    job: e.job ? { id: e.job.id, code: e.job.code } : null,
    assigneeIds: e.assignees.map((a) => a.id),
  };
}

/**
 * Create / edit an appointment. Radix handles the focus trap and returns focus to the opener;
 * on touch devices the title is not auto-focused, so the keyboard does not cover the form.
 */
export function EventDialog({
  open,
  onOpenChange,
  draft,
  users,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: EventDraft | null;
  users: CalendarUser[];
  /** After a save, with the event's date (e.g. to show its week). */
  onSaved?: (date: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100svh-1rem)] overflow-y-auto sm:max-w-lg"
        onOpenAutoFocus={(e) => {
          if (window.matchMedia("(pointer: coarse)").matches) {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }
        }}
      >
        {draft && (
          <EventForm
            key={draft.id ?? `${draft.date}-${draft.startTime}-${draft.kind}`}
            draft={draft}
            users={users}
            onDone={(date) => {
              onOpenChange(false);
              if (date) onSaved?.(date);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type Field = "title" | "date" | "startTime" | "endTime" | "assigneeIds";

function EventForm({ draft, users, onDone }: { draft: EventDraft; users: CalendarUser[]; onDone: (date: string | null) => void }) {
  const ids = {
    title: useId(),
    titleHint: useId(),
    date: useId(),
    start: useId(),
    end: useId(),
    allDay: useId(),
    kind: useId(),
    people: useId(),
    error: useId(),
  };
  const [v, setV] = useState(draft);
  const [allDayTouched, setAllDayTouched] = useState(!!draft.id);
  const [error, setError] = useState<{ field: Field | null; message: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, start] = useTransition();
  const t = useT(calendarEvent);
  const tc = useT(common);
  const tl = useT(labels);
  const locale = useLocale();
  const kindLabel = (kind: EventKind) => tl(`events.kind.${kind}` as const);
  const editing = !!draft.id;
  // people no longer active are kept on the event until someone removes them here
  const people = [
    ...users,
    ...draft.assigneeIds.filter((id) => !users.some((u) => u.id === id)).map((id) => ({ id, name: t("dialog.inactiveUser") })),
  ];

  const set = <K extends keyof EventDraft>(k: K, val: EventDraft[K]) => setV((p) => ({ ...p, [k]: val }));

  function changeKind(kind: EventKind) {
    setV((p) => {
      const untouchedTitle = !p.title.trim() || p.title === EVENT_KIND_LABELS[p.kind];
      return {
        ...p,
        kind,
        title: untouchedTitle ? EVENT_KIND_LABELS[kind] : p.title,
        allDay: allDayTouched ? p.allDay : KIND_DURATION[kind] === "allDay",
      };
    });
  }

  function validate(): { field: Field; message: string } | null {
    if (!v.title.trim()) return { field: "title", message: t("validation.title") };
    if (!v.date) return { field: "date", message: t("validation.date") };
    if (!v.allDay) {
      if (!v.startTime) return { field: "startTime", message: t("validation.startTime") };
      if (!v.endTime) return { field: "endTime", message: t("validation.endTime") };
      if (v.endTime <= v.startTime) return { field: "endTime", message: t("validation.order") };
    }
    if (v.assigneeIds.length === 0) return { field: "assigneeIds", message: t("validation.people") };
    return null;
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const bad = validate();
    if (bad) {
      setError(bad);
      document.getElementById(fieldId(bad.field))?.focus();
      return;
    }
    setError(null);
    const input = {
      title: v.title,
      kind: v.kind,
      allDay: v.allDay,
      date: v.date,
      startTime: v.allDay ? undefined : v.startTime,
      endTime: v.allDay ? undefined : v.endTime,
      jobId: v.job?.id ?? null,
      assigneeIds: v.assigneeIds,
    };
    start(async () => {
      const r = editing ? await updateEventAction(draft.id!, input) : await createEventAction(input);
      if (!r.ok) {
        setError({ field: (r.field as Field) ?? null, message: r.error });
        return;
      }
      toast.success(editing ? t("toast.updated") : t("toast.added"), {
        description: `${dayLabel(v.date, "EEEE d MMMM", locale)}${v.allDay ? "" : `, ${v.startTime}–${v.endTime}`}`,
      });
      onDone(r.date);
    });
  }

  function remove() {
    start(async () => {
      const r = await deleteEventAction(draft.id!);
      if (!r.ok) {
        setError({ field: null, message: r.error });
        setConfirmDelete(false);
        return;
      }
      toast.success(t("toast.deleted"));
      onDone(null);
    });
  }

  function fieldId(f: Field): string {
    return { title: ids.title, date: ids.date, startTime: ids.start, endTime: ids.end, assigneeIds: ids.people }[f];
  }
  const invalid = (f: Field) => (error?.field === f ? true : undefined);
  const describedBy = (f: Field) => (error?.field === f ? ids.error : undefined);

  return (
    <form onSubmit={submit} className="grid gap-5" noValidate>
      <DialogHeader>
        <DialogTitle>{editing ? t("dialog.titleEdit") : t("dialog.titleNew")}</DialogTitle>
        <DialogDescription>
          {v.job ? (
            <span className="inline-flex flex-wrap items-center gap-x-1.5">
              {t("dialog.linkedProject")}
              <Link
                href={projectHref(v.job.id)}
                className="inline-flex min-h-11 items-center gap-1 font-mono font-medium text-foreground underline-offset-4 hover:underline md:min-h-0"
              >
                {v.job.code}
                <ExternalLink className="size-3.5" aria-hidden />
              </Link>
            </span>
          ) : (
            t("dialog.notifyHint")
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <Label htmlFor={ids.title}>{t("dialog.title")}</Label>
        <Input
          id={ids.title}
          value={v.title}
          maxLength={120}
          autoComplete="off"
          placeholder={t("dialog.titlePlaceholder")}
          onChange={(e) => set("title", e.target.value)}
          aria-invalid={invalid("title")}
          aria-describedby={[ids.titleHint, describedBy("title")].filter(Boolean).join(" ")}
          className="h-11 md:h-9"
          disabled={pending}
        />
        <p id={ids.titleHint} className="text-xs text-muted-foreground">
          {t("dialog.titleHint")}
        </p>
      </div>

      <div className="grid gap-2">
        <span id={ids.kind} className="text-sm leading-none font-medium">
          {t("dialog.kind")}
        </span>
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={2}
          value={v.kind}
          onValueChange={(k) => k && changeKind(k as EventKind)}
          aria-labelledby={ids.kind}
          className="w-full flex-wrap"
          disabled={pending}
        >
          {EVENT_KINDS.map((k) => {
            const Icon = KIND_ICON[k];
            return (
              <ToggleGroupItem
                key={k}
                value={k}
                className="h-11 px-3 text-muted-foreground data-[state=on]:border-foreground/40 data-[state=on]:font-semibold data-[state=on]:text-foreground md:h-8"
              >
                <Icon aria-hidden />
                {kindLabel(k)}
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
      </div>

      <fieldset className="grid gap-3">
        <legend className="sr-only">{t("dialog.when")}</legend>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
          <div className="grid gap-2">
            <Label htmlFor={ids.date}>{t("dialog.date")}</Label>
            <Input
              id={ids.date}
              type="date"
              value={v.date}
              required
              onChange={(e) => set("date", e.target.value)}
              aria-invalid={invalid("date")}
              aria-describedby={describedBy("date")}
              className="h-11 md:h-9"
              disabled={pending}
            />
          </div>
          <div className="flex h-11 items-center gap-2 md:h-9">
            <Switch
              id={ids.allDay}
              checked={v.allDay}
              onCheckedChange={(c) => {
                setAllDayTouched(true);
                set("allDay", c);
              }}
              className={HIT_44}
              disabled={pending}
            />
            <Label htmlFor={ids.allDay} className="font-normal">
              {t("dialog.allDay")}
            </Label>
          </div>
        </div>
        {!v.allDay && (
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor={ids.start}>{t("dialog.from")}</Label>
              <Input
                id={ids.start}
                type="time"
                step={300}
                value={v.startTime}
                onChange={(e) => {
                  const s = e.target.value;
                  // keep the duration when the start moves
                  setV((p) => {
                    if (!s || !p.startTime || !p.endTime) return { ...p, startTime: s };
                    const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
                    const dur = toMin(p.endTime) - toMin(p.startTime);
                    return { ...p, startTime: s, endTime: dur > 0 ? addMinutes(s, dur) : p.endTime };
                  });
                }}
                aria-invalid={invalid("startTime")}
                aria-describedby={describedBy("startTime")}
                className="h-11 md:h-9"
                disabled={pending}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={ids.end}>{t("dialog.to")}</Label>
              <Input
                id={ids.end}
                type="time"
                step={300}
                value={v.endTime}
                onChange={(e) => set("endTime", e.target.value)}
                aria-invalid={invalid("endTime")}
                aria-describedby={describedBy("endTime")}
                className="h-11 md:h-9"
                disabled={pending}
              />
            </div>
          </div>
        )}
      </fieldset>

      <div className="grid gap-2">
        <span id={ids.people} tabIndex={-1} className="text-sm leading-none font-medium outline-none">
          {t("dialog.people")}
        </span>
        <ToggleGroup
          type="multiple"
          variant="outline"
          spacing={2}
          value={v.assigneeIds}
          onValueChange={(a) => set("assigneeIds", a)}
          aria-labelledby={ids.people}
          aria-describedby={describedBy("assigneeIds")}
          className="w-full flex-wrap"
          disabled={pending}
        >
          {people.map((u) => (
            <ToggleGroupItem
              key={u.id}
              value={u.id}
              className="group h-11 rounded-full px-3.5 text-muted-foreground data-[state=on]:border-foreground/40 data-[state=on]:text-foreground md:h-8"
            >
              <Check className="hidden group-data-[state=on]:block" aria-hidden />
              {u.name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {error && (
        <p id={ids.error} role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      )}

      {confirmDelete ? (
        <div role="group" aria-label={t("dialog.deleteGroup")} className="grid gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
          <p className="text-sm">{t("dialog.deleteQuestion")}</p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => setConfirmDelete(false)} disabled={pending}>
              {tc("cancel")}
            </Button>
            <Button type="button" variant="destructive" className="h-11 md:h-9" onClick={remove} disabled={pending} autoFocus>
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              {tc("delete")}
            </Button>
          </div>
        </div>
      ) : (
        <DialogFooter className={cn(editing && "sm:justify-between")}>
          {editing && (
            <Button
              type="button"
              variant="ghost"
              className="h-11 text-destructive hover:text-destructive md:h-9"
              onClick={() => setConfirmDelete(true)}
              disabled={pending}
            >
              <Trash2 aria-hidden />
              {tc("delete")}
            </Button>
          )}
          <Button type="submit" className="h-11 md:h-9" disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {editing ? tc("save") : tc("add")}
          </Button>
        </DialogFooter>
      )}
    </form>
  );
}
