"use client";

import { ArrowRight, ListChecks, MessageCircle } from "lucide-react";
import Link from "next/link";
import { StatusDot, UrgencyBadge } from "@/components/job/status-badge";
import { Button } from "@/components/ui/button";
import { categoryColorClass } from "@/domain/categories";
import { projectHref } from "@/domain/paths";
import type { TodoJob } from "@/domain/priority";
import { STATUS_LABELS } from "@/domain/status";
import { cn } from "@/lib/utils";
import { DRAGGING, type RowProps } from "./row-drag";
import { RowMenu } from "./row-menu";


const URGENCY_REASONS = new Set(["Urgente", "Alta"]);

/** Why the row is where it is: overdue in red, today in amber, the rest muted. Urgency has its badge. */
export function Reasons({ reasons, className }: { reasons: string[]; className?: string }) {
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
          {r}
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
            <UrgencyBadge urgency={item.urgency} hideStandard />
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
                <span className="font-medium text-foreground/80">{STATUS_LABELS[item.status]}</span>
                {item.next && (
                  <>
                    <ArrowRight className="size-3" aria-hidden />
                    <span>prossimo: {STATUS_LABELS[item.next]}</span>
                  </>
                )}
              </>
            )}
            {item.openTasks > 0 && (
              <span className={cn("inline-flex items-center gap-1", !waiting && "ml-1")}>
                <ListChecks className="size-3.5" aria-hidden />
                {item.openTasks === 1 ? "1 attività" : `${item.openTasks} attività`}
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
                    Sollecita su WhatsApp
                  </a>
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">Nessun numero WhatsApp valido per il cliente.</span>
              )}
            </div>
          )}
        </div>
        <RowMenu label={item.code} kind="job" refId={item.id} pinned={pinned} move={move} />
      </div>
    </li>
  );
}
