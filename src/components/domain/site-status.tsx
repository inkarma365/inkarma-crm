import type { SiteStatus } from "@/db/schema";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { relativeTime } from "./relative-time";

type SiteFields = { monitorEnabled: boolean; siteStatus: SiteStatus | null };

export type SiteState = { key: "online" | "errore" | "offline" | "spento" | "nuovo"; label: string; dot: string; text: string };

/** How a domain's site looks right now: grey when not monitored or not checked yet. */
export function siteState(d: SiteFields): SiteState {
  if (!d.monitorEnabled) return { key: "spento", label: "Non monitorato", dot: "bg-muted-foreground/40", text: "text-muted-foreground" };
  switch (d.siteStatus) {
    case "online":
      return { key: "online", label: "Online", dot: "bg-emerald-500", text: "text-emerald-700 dark:text-emerald-400" };
    case "errore":
      return { key: "errore", label: "Errore", dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-400" };
    case "offline":
      return { key: "offline", label: "Offline", dot: "bg-red-500", text: "text-red-700 dark:text-red-400" };
    default:
      return { key: "nuovo", label: "Non ancora controllato", dot: "bg-muted-foreground/40", text: "text-muted-foreground" };
  }
}

/** Coloured dot plus its text (colour alone is never the only signal). `compact`: the text is for screen readers only. */
export function SiteStatusDot({ domain, compact = false, className }: { domain: SiteFields; compact?: boolean; className?: string }) {
  const s = siteState(domain);
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)} title={compact ? s.label : undefined}>
      <span className={cn("size-2.5 shrink-0 rounded-full", s.dot)} aria-hidden />
      <span className={cn(compact ? "sr-only" : "text-sm font-medium", s.text)}>{s.label}</span>
    </span>
  );
}

/** Expiry as a badge: red when expired, amber within 30 days, neutral otherwise. */
export function ExpiryBadge({ expiryKey, daysLeft, className }: { expiryKey: string | null; daysLeft: number | null; className?: string }) {
  if (!expiryKey || daysLeft === null) {
    return <span className={cn("text-sm text-muted-foreground", className)}>Scadenza non nota</span>;
  }
  const tone =
    daysLeft < 0
      ? "bg-red-500/10 text-red-700 dark:bg-red-500/20 dark:text-red-300"
      : daysLeft <= 30
        ? "bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
        : "bg-muted text-foreground";
  const note = daysLeft < 0 ? `scaduto da ${-daysLeft} ${-daysLeft === 1 ? "giorno" : "giorni"}` : daysLeft === 0 ? "scade oggi" : `tra ${daysLeft} ${daysLeft === 1 ? "giorno" : "giorni"}`;
  return (
    <span
      className={cn("inline-flex w-fit items-center gap-1.5 rounded-4xl px-2 py-0.5 text-xs font-medium whitespace-nowrap", tone, className)}
      title={`Scade il ${formatDate(expiryKey)} (${note})`}
    >
      {formatDate(expiryKey)}
      <span className="font-normal opacity-80">· {note}</span>
    </span>
  );
}

/** "3 min fa" for the last check, or "mai". */
export function LastCheck({ at, now }: { at: Date | null; now: Date }) {
  return <span className="text-muted-foreground">{at ? relativeTime(at, now) : "mai"}</span>;
}
