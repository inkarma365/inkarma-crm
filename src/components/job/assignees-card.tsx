"use client";

import { Loader2, UserPlus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { addAssigneeAction, removeAssigneeAction } from "@/app/(app)/progetti/[id]/edit-actions";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import jobsDetail from "@/i18n/messages/jobs-detail";

type Person = { id: string; name: string };

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

/**
 * "Assegnatari": who works on the job. Add from the active users (only the new person is
 * notified), remove with the ×; the last assignee cannot be removed (its × stays focusable and
 * says why). After a removal, focus moves to the next ×, or to "Aggiungi". `closed` (chiuso
 * / annullato): read-only, the server refuses changes too.
 */
export function AssigneesCard({ jobId, assignees, users, closed = false }: { jobId: string; assignees: Person[]; users: Person[]; closed?: boolean }) {
  const router = useRouter();
  const t = useT(jobsDetail);
  const tc = useT(common);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const assigned = new Set(assignees.map((a) => a.id));
  const available = users.filter((u) => !assigned.has(u.id));
  const last = assignees.length <= 1;
  const hintId = useId();
  const [showHint, setShowHint] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  /** The row just removed: once it is gone from the list, focus its successor. */
  const [refocus, setRefocus] = useState<{ id: string; index: number } | null>(null);

  useEffect(() => {
    // after the refresh has dropped the row and the buttons are enabled again
    if (!refocus || pending || assignees.some((a) => a.id === refocus.id)) return;
    const removers = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("button[data-remove]") ?? [])].filter(
      (b) => b.getAttribute("aria-disabled") !== "true",
    );
    (removers[Math.min(refocus.index, removers.length - 1)] ?? addRef.current)?.focus();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot: the focus move is done
    setRefocus(null);
  }, [assignees, refocus, pending]);

  function run(
    userId: string,
    fn: () => Promise<{ ok: true } | { ok: false; error: string }>,
    done: string,
    onOk?: () => void,
  ) {
    setBusy(userId);
    start(async () => {
      const r = await fn();
      setBusy(null);
      if (!r.ok) {
        toast.error(r.error);
        router.refresh();
        return;
      }
      onOk?.();
      toast.success(done); // the action's revalidatePath refreshes the page
    });
  }

  return (
    <div className="space-y-3">
      {assignees.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tc("none")}</p>
      ) : (
        <ul ref={listRef} className="space-y-1" aria-label={t("assignees.list")}>
          {assignees.map((a, index) => (
            <li key={a.id} className="flex min-h-7 items-center gap-2.5">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[0.7rem] font-semibold text-muted-foreground" aria-hidden>
                {initials(a.name)}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">{a.name}</span>
              {!closed && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="size-11 text-muted-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-50 md:size-7"
                  data-remove
                  aria-label={t("assignees.remove", { name: a.name })}
                  // the last one: focusable, with its reason read out (and shown on click)
                  aria-disabled={last || undefined}
                  aria-describedby={last ? hintId : undefined}
                  disabled={pending && !last}
                  onClick={() => {
                    if (last) return setShowHint(true);
                    run(a.id, () => removeAssigneeAction(jobId, a.id), t("assignees.removed", { name: a.name }), () =>
                      setRefocus({ id: a.id, index }),
                    );
                  }}
                >
                  {busy === a.id ? <Loader2 className="animate-spin" aria-hidden /> : <X aria-hidden />}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {last && !closed && (
        <p id={hintId} className={showHint ? "text-xs text-muted-foreground" : "sr-only"} aria-live="polite">
          {t("assignees.lastHint")}
        </p>
      )}
      {closed ? (
        <p className="text-xs text-muted-foreground">{t("assignees.closed")}</p>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={addRef} variant="outline" size="sm" className="h-11 w-full md:h-8 md:w-auto" disabled={pending || available.length === 0}>
              {busy && !assigned.has(busy) ? <Loader2 className="animate-spin" aria-hidden /> : <UserPlus aria-hidden />}
              {available.length === 0 ? t("assignees.allAssigned") : tc("add")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-48">
            <DropdownMenuLabel className="text-xs text-muted-foreground">{t("assignees.assignTo")}</DropdownMenuLabel>
            {available.map((u) => (
              <DropdownMenuItem
                key={u.id}
                className="min-h-11 md:min-h-8"
                onSelect={() => run(u.id, () => addAssigneeAction(jobId, u.id), t("assignees.assigned", { name: u.name }))}
              >
                {u.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
