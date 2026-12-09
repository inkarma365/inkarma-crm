"use client";

import { Loader2, Plus, Search, X } from "lucide-react";
import { useEffect, useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { addTaskAction } from "@/app/(app)/todo/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { categoryColorClass, type CategoryRef } from "@/domain/categories";
import { addDaysKey, romeDateKey } from "@/domain/rome-time";
import { isTerminal } from "@/domain/status";
import { useHydrated } from "@/hooks/use-hydrated";
import { useLocale, useT } from "@/i18n/client";
import type { Locale } from "@/i18n/locales";
import common from "@/i18n/messages/common";
import shellToday from "@/i18n/messages/shell-today";
import { tFor } from "@/i18n/translate";
import { cn } from "@/lib/utils";
import type { SearchJob, SearchResult } from "@/server/search";

export type TaskUser = { id: string; name: string };
export type DueChoice = "nessuna" | "oggi" | "domani" | "data";
export const TASK_TITLE_MAX = 200;

const DUE_OPTIONS: { key: DueChoice; labelKey: "quick.dueNone" | "quick.dueToday" | "quick.dueTomorrow" | "quick.dueDate" }[] = [
  { key: "nessuna", labelKey: "quick.dueNone" },
  { key: "oggi", labelKey: "quick.dueToday" },
  { key: "domani", labelKey: "quick.dueTomorrow" },
  { key: "data", labelKey: "quick.dueDate" },
];

/** Rome day for the chosen chip (computed when saving, so a dialog left open over midnight stays right). */
export function dueDateOf(choice: DueChoice, date: string): string | null {
  const today = romeDateKey(new Date());
  if (choice === "oggi") return today;
  if (choice === "domani") return addDaysKey(today, 1);
  if (choice === "data") return date || null;
  return null;
}

/** "Scadenza": Nessuna / Oggi / Domani / Data (+ a date field). */
export function DueField({
  choice,
  date,
  onChange,
  disabled,
  compact = false,
}: {
  choice: DueChoice;
  date: string;
  onChange: (choice: DueChoice, date: string) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const t = useT(shellToday);
  const labelId = useId();
  const dateId = useId();
  return (
    <div className="grid gap-2">
      <span id={labelId} className={cn("text-sm leading-none font-medium", compact && "sr-only")}>
        {t("quick.dueLabel")}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          value={choice}
          onValueChange={(v) => v && onChange(v as DueChoice, v === "data" && !date ? addDaysKey(romeDateKey(new Date()), 2) : date)}
          aria-labelledby={labelId}
          disabled={disabled}
        >
          {DUE_OPTIONS.map((o) => (
            <ToggleGroupItem
              key={o.key}
              value={o.key}
              className="h-11 px-3 text-muted-foreground data-[state=on]:bg-muted data-[state=on]:font-semibold data-[state=on]:text-foreground md:h-8"
            >
              {t(o.labelKey)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {choice === "data" && (
          <>
            <Label htmlFor={dateId} className="sr-only">
              {t("quick.dueDateLabel")}
            </Label>
            <Input
              id={dateId}
              type="date"
              value={date}
              min="2000-01-01"
              max="2099-12-31"
              onChange={(e) => onChange("data", e.target.value)}
              className="h-11 w-auto md:h-8"
              disabled={disabled}
            />
          </>
        )}
      </div>
    </div>
  );
}

/** "Per chi": active users, me first. */
export function AssigneeSelect({
  users,
  meId,
  value,
  onChange,
  disabled,
  compact = false,
}: {
  users: TaskUser[];
  meId: string;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const t = useT(shellToday);
  const id = useId();
  const me = users.find((u) => u.id === meId);
  const others = users.filter((u) => u.id !== meId);
  return (
    <div className="grid gap-2">
      <Label htmlFor={id} className={cn(compact && "sr-only")}>
        {t("quick.assignee")}
      </Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="h-11! w-full min-w-0 md:h-8!">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {me && (
            <SelectItem value={me.id} className="min-h-11 md:min-h-8">
              {t("quick.assigneeMe", { name: me.name })}
            </SelectItem>
          )}
          {others.map((u) => (
            <SelectItem key={u.id} value={u.id} className="min-h-11 md:min-h-8">
              {u.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

type PickedJob = { id: string; code: string; categories: CategoryRef[] };

/** Optional job: search on /api/search (open jobs only), then a removable chip. */
function JobPicker({ value, onChange, disabled }: { value: PickedJob | null; onChange: (j: PickedJob | null) => void; disabled?: boolean }) {
  const t = useT(shellToday);
  const id = useId();
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ q: string; jobs: SearchJob[] }>({ q: "", jobs: [] });
  const term = q.trim();
  const loading = term.length >= 2 && result.q !== term;

  useEffect(() => {
    if (term.length < 2) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/search?open=1&q=${encodeURIComponent(term)}`, { signal: ctrl.signal, cache: "no-store" })
        .then((res): Promise<Pick<SearchResult, "jobs">> | Pick<SearchResult, "jobs"> => (res.ok ? res.json() : { jobs: [] }))
        .then((data) => setResult({ q: term, jobs: data.jobs.filter((j) => !isTerminal(j.status)).slice(0, 6) }))
        .catch((e: unknown) => {
          if ((e as Error)?.name !== "AbortError") setResult({ q: term, jobs: [] });
        });
    }, 180);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [term]);

  if (value) {
    return (
      <div className="grid gap-2">
        <span className="text-sm leading-none font-medium">{t("quick.job")}</span>
        <div data-testid="task-job" className="flex min-h-11 items-center gap-2 rounded-lg border bg-muted/40 pr-1 pl-3 md:min-h-9">
          <span className={cn("size-2 shrink-0 rounded-full", categoryColorClass(value.categories[0]?.color).dot)} aria-hidden />
          <span className="flex-1 font-mono text-sm font-medium">{value.code}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11 text-muted-foreground md:size-7"
            aria-label={t("quick.jobRemove")}
            onClick={() => onChange(null)}
            disabled={disabled}
          >
            <X aria-hidden />
          </Button>
        </div>
      </div>
    );
  }
  const jobs = term.length >= 2 && result.q === term ? result.jobs : [];
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{t("quick.jobOptional")}</Label>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          id={id}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("quick.jobPlaceholder")}
          autoComplete="off"
          enterKeyHint="search"
          className="h-11 pl-9 md:h-9"
          disabled={disabled}
        />
      </div>
      {term.length >= 2 && (
        <div aria-live="polite" className="text-sm">
          {loading ? (
            <p className="flex items-center gap-2 px-1 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> {t("quick.jobSearching")}
            </p>
          ) : jobs.length === 0 ? (
            <p className="px-1 text-muted-foreground">{t("quick.jobNone")}</p>
          ) : (
            <ul className="divide-y overflow-hidden rounded-lg border">
              {jobs.map((j) => (
                <li key={j.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ id: j.id, code: j.code, categories: j.categories });
                      setQ("");
                    }}
                    className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                  >
                    <span className={cn("size-2 shrink-0 rounded-full", categoryColorClass(j.categories[0]?.color).dot)} aria-hidden />
                    <span className="font-mono font-medium">{j.code}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {j.title} · {j.customer}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Toast after a save: "Attività aggiunta" or "Attività assegnata a <nome>". `locale` is the
 * viewer's language (Italian by default, as before the catalogs).
 */
export function addedToast(users: TaskUser[], meId: string, assigneeId: string, locale: Locale = "it") {
  const t = tFor(shellToday, locale);
  const who = users.find((u) => u.id === assigneeId);
  toast.success(assigneeId === meId || !who ? t("quick.added") : t("quick.assigned", { name: who.name }));
}

/** Home "+ Attività": title, due chips, optional job, assignee (default: me). */
export function QuickAddTask({ users, meId }: { users: TaskUser[]; meId: string }) {
  const t = useT(shellToday);
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  return (
    <>
      <Button
        type="button"
        onClick={() => {
          setSession((s) => s + 1);
          setOpen(true);
        }}
        disabled={!hydrated}
        aria-label={t("quick.open")}
        className="h-11 md:h-9"
      >
        <Plus aria-hidden />
        {t("quick.button")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-h-[calc(100svh-1rem)] overflow-y-auto sm:max-w-lg"
          onOpenAutoFocus={(e) => {
            // touch: no auto-focus, so the keyboard does not cover the form
            if (window.matchMedia("(pointer: coarse)").matches) {
              e.preventDefault();
              (e.currentTarget as HTMLElement).focus();
            }
          }}
        >
          <TaskForm key={session} users={users} meId={meId} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function TaskForm({ users, meId, onDone }: { users: TaskUser[]; meId: string; onDone: () => void }) {
  const t = useT(shellToday);
  const tc = useT(common);
  const locale = useLocale();
  const ids = { title: useId(), error: useId() };
  const [title, setTitle] = useState("");
  const [due, setDue] = useState<{ choice: DueChoice; date: string }>({ choice: "nessuna", date: "" });
  const [job, setJob] = useState<PickedJob | null>(null);
  const [assigneeId, setAssigneeId] = useState(meId);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError(t("quick.required"));
      document.getElementById(ids.title)?.focus();
      return;
    }
    setError(null);
    start(async () => {
      const r = await addTaskAction({ title, jobId: job?.id ?? null, assigneeId, dueDate: dueDateOf(due.choice, due.date) });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      addedToast(users, meId, assigneeId, locale);
      onDone();
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-5" noValidate>
      <DialogHeader>
        <DialogTitle>{t("quick.title")}</DialogTitle>
        <DialogDescription>{t("quick.description")}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={ids.title}>{t("quick.what")}</Label>
        <Input
          id={ids.title}
          value={title}
          maxLength={TASK_TITLE_MAX}
          autoComplete="off"
          enterKeyHint="done"
          placeholder={t("quick.placeholder")}
          onChange={(e) => setTitle(e.target.value)}
          aria-invalid={error && !title.trim() ? true : undefined}
          aria-describedby={error ? ids.error : undefined}
          className="h-11 md:h-9"
          disabled={pending}
        />
      </div>
      <DueField choice={due.choice} date={due.date} onChange={(choice, date) => setDue({ choice, date })} disabled={pending} />
      <JobPicker value={job} onChange={setJob} disabled={pending} />
      <AssigneeSelect users={users} meId={meId} value={assigneeId} onChange={setAssigneeId} disabled={pending} />
      {error && (
        <p id={ids.error} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" className="h-11 md:h-9" onClick={onDone} disabled={pending}>
          {tc("cancel")}
        </Button>
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {tc("add")}
        </Button>
      </DialogFooter>
    </form>
  );
}
