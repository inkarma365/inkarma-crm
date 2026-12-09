import { cn } from "@/lib/utils";
import { STATUS_LABELS, type Status } from "@/domain/status";
import { URGENCY_OPTIONS, type Urgency } from "@/domain/intake";

/** One tone per status (static strings so Tailwind keeps them); readable in light and dark. */
export const STATUS_TONE: Record<Status, { badge: string; dot: string }> = {
  brief: { badge: "bg-slate-500/12 text-slate-700 dark:text-slate-300", dot: "bg-slate-500" },
  analisi: { badge: "bg-violet-500/12 text-violet-700 dark:text-violet-300", dot: "bg-violet-500" },
  proposta_inviata: { badge: "bg-amber-500/15 text-amber-800 dark:text-amber-300", dot: "bg-amber-500" },
  approvato: { badge: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300", dot: "bg-emerald-500" },
  rifiutato: { badge: "bg-rose-500/12 text-rose-700 dark:text-rose-300", dot: "bg-rose-500" },
  in_sviluppo: { badge: "bg-sky-500/12 text-sky-700 dark:text-sky-300", dot: "bg-sky-500" },
  in_revisione: { badge: "bg-orange-500/15 text-orange-700 dark:text-orange-300", dot: "bg-orange-500" },
  online: { badge: "bg-teal-500/15 text-teal-700 dark:text-teal-300", dot: "bg-teal-500" },
  chiuso: { badge: "bg-muted text-muted-foreground", dot: "bg-muted-foreground/60" },
  annullato: { badge: "bg-muted text-muted-foreground line-through decoration-1", dot: "bg-muted-foreground/40" },
};

export function StatusDot({ status, className }: { status: Status; className?: string }) {
  return <span className={cn("size-2 shrink-0 rounded-full", STATUS_TONE[status].dot, className)} aria-hidden />;
}

/** `labelText`: the translated name (operator UI passes `t("status.<key>")`); the default is the Italian domain label. */
export function StatusBadge({ status, className, labelText, ...props }: { status: Status; className?: string; labelText?: string } & React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap",
        STATUS_TONE[status].badge,
        className,
      )}
      {...props}
    >
      <StatusDot status={status} />
      {labelText ?? STATUS_LABELS[status]}
    </span>
  );
}

const URGENCY_TONE: Record<Urgency, string> = {
  standard: "text-muted-foreground",
  priorita: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  emergenza: "bg-red-600 text-white", // white on red-600: 4.6:1 in both themes
};
const URGENCY_LABEL = Object.fromEntries(URGENCY_OPTIONS.map((o) => [o.key, o.label])) as Record<Urgency, string>;

/** Urgency badge; `standard` ("Normale") renders as plain muted text unless `hideStandard`. `labelText` overrides the Italian label. */
export function UrgencyBadge({ urgency, hideStandard = false, labelText }: { urgency: Urgency; hideStandard?: boolean; labelText?: string }) {
  if (urgency === "standard") {
    return hideStandard ? null : <span className="text-xs text-muted-foreground">{labelText ?? "Normale"}</span>;
  }
  return (
    <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap", URGENCY_TONE[urgency])}>
      {labelText ?? URGENCY_LABEL[urgency]}
    </span>
  );
}
