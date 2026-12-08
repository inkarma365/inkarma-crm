"use client";

import { ArrowRight, ListChecks, MessageCircle } from "lucide-react";
import Link from "next/link";
import { StatusDot, UrgencyBadge } from "@/components/job/status-badge";
import { Button } from "@/components/ui/button";
import { categoryColorClass } from "@/domain/categories";
import { projectHref } from "@/domain/paths";
import type { TodoJob } from "@/domain/priority";
import { useLocale, useT } from "@/i18n/client";
import { STATUS_LABELS, type Status } from "@/domain/status";
import labels from "@/i18n/messages/labels";
import jobsList from "@/i18n/messages/jobs-list";
import shellToday from "@/i18n/messages/shell-today";
import { cn } from "@/lib/utils";
import { DRAGGING, type RowProps } from "./row-drag";
import { RowMenu } from "./row-menu";


const URGENCY_REASONS = new Set(["Urgente", "Alta"]);

/** Why the row is where it is: overdue in red, today in amber, the rest muted. Urgency has its badge. */
export function Reasons({ reasons, className }: { reasons: string[]; className?: string }) {
  const locale = useLocale();
  const t = useT(shellToday);
  const tl = useT(labels);
  function localize(reason: string): string {
    if (locale === "it") return reason;
    if (reason === "Scade oggi") return t("row.dueToday");
    if (reason === "Scade domani") return t("row.dueTomorrow");
    const match = /^(Scaduta|Ferma|Aperta) da (\d+) (?:giorno|gg)$/.exec(reason);
    if (match) {
      const key = match[1] === "Scaduta" ? "row.overdue" : match[1] === "Ferma" ? "row.stalled" : "row.openSince";
      return t.plural(key, Number(match[2]));
    }
    for (const [status, label] of Object.entries(STATUS_LABELS)) {
      if (reason === `${label} da oggi`) return t("row.waitingToday", { status: tl(`status.${status as Status}`) });
      const prefix = `${label} da `;
      if (reason.startsWith(prefix)) {
        const count = Number.parseInt(reason.slice(prefix.length), 10);
        if (Number.isFinite(count)) return t.plural("row.waitingSince", count, { status: tl(`status.${status as Status}`) });
      }
    }
    return reason;
  }
  const shown = reasons.filter((r) => !URGENCY_REASONS.has(r));
  if (shown.length === 0) return null;
  return (
    <span className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {shown.map((r) => (
        <span
          key={r}
          className={cn(
            "inline-flex h-5 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap",
            r.startsWith("Scaduta")
              ? "bg-red-500/12 text-red-700 dark:text-red-300"
              : r === "Scade oggi"
                ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                : r === "Scade domani"
                  ? "bg-sky-500/12 text-sky-700 dark:text-sky-300"
                  : "bg-muted text-muted-foreground",
          )}
        >
          {localize(r)}
        </span>
      ))}
    </span>
  );
}

/**
 * A project in the home list. The code link covers the whole row (tap opens the project); the "⋯" menu
 * pins and moves it, the grip drags it. `waiting`: jobs waiting on the customer, with the WhatsApp reminder.
 */
export function TodoRowJob({ item, pinned, move, drag, waiting = false }: RowProps<TodoJob> & { waiting?: boolean }) {
  const t = useT(shellToday);
  const tl = useT(labels);
  const tj = useT(jobsList);
  return (
    <li
      ref={drag?.ref}
      style={drag?.style}
      className={cn("relative border-l-[3px] transition-colors has-[a[data-row]:hover]:bg-muted/50", categoryColorClass(item.categories[0]?.color).edge, drag?.dragging && DRAGGING)}
    >
      <div className={cn("flex items-start gap-1 py-2.5 pr-1", drag ? "pl-0" : "pl-3 md:pl-4")}>
        {drag?.handle}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link
              href={projectHref(item.id)}
              data-row
              className="font-mono text-sm font-semibold underline-offset-4 after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
            >
              {item.code}
            </Link>
            <UrgencyBadge urgency={item.urgency} hideStandard labelText={tj(`urgency.${item.urgency}`)} />
            <Reasons reasons={item.reasons} />
          </div>
          <p className="truncate text-sm">
            {item.title}
            <span className="text-muted-foreground"> · {item.customer}</span>
          </p>
          {item.quoteHint && (
            <p
              data-testid="quote-hint"
              className={cn("text-xs", item.quoteHint.tone === "warn" ? "font-medium text-amber-800 dark:text-amber-300" : "text-muted-foreground")}
            >
              {item.quoteHint.text}
            </p>
          )}
          {(!waiting || item.openTasks > 0) && (
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
            {/* waiting rows already say the status in their reason ("Proposta inviata da 3 gg") */}
            {!waiting && (
              <>
                <StatusDot status={item.status} />
                <span className="font-medium text-foreground/80">{tl(`status.${item.status}`)}</span>
                {item.next && (
                  <>
                    <ArrowRight className="size-3" aria-hidden />
                    <span>{t("row.next", { status: tl(`status.${item.next}`) })}</span>
                  </>
                )}
              </>
            )}
            {item.openTasks > 0 && (
              <span className={cn("inline-flex items-center gap-1", !waiting && "ml-1")}>
                <ListChecks className="size-3.5" aria-hidden />
                {t.plural("row.tasks", item.openTasks)}
              </span>
            )}
          </p>
          )}
          {waiting && (
            <div className="relative z-10 pt-1">
              {item.whatsappUrl ? (
                <Button asChild variant="outline" size="sm" className="h-11 md:h-8">
                  <a href={item.whatsappUrl} target="_blank" rel="noopener noreferrer">
                    <MessageCircle aria-hidden />
                    {t("row.remind")}
                  </a>
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">{t("row.noWhatsapp")}</span>
              )}
            </div>
          )}
        </div>
        <RowMenu label={item.code} kind="job" refId={item.id} pinned={pinned} move={move} />
      </div>
    </li>
  );
}
