import type { SiteStatus } from "@/db/schema";
import type { Locale } from "@/i18n/locales";
import calendarDomain from "@/i18n/messages/calendar-domain";
import { tFor } from "@/i18n/translate";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { relativeTime } from "./relative-time";

type SiteFields = { monitorEnabled: boolean; siteStatus: SiteStatus | null };

export type SiteState = { key: "online" | "errore" | "offline" | "spento" | "nuovo"; label: string; dot: string; text: string };

/** How a domain's site looks right now: grey when not monitored or not checked yet. */
export function siteState(d: SiteFields, locale: Locale = "it"): SiteState {
  const t = tFor(calendarDomain, locale);
  if (!d.monitorEnabled) return { key: "spento", label: t("site.unmonitored"), dot: "bg-muted-foreground/40", text: "text-muted-foreground" };
  switch (d.siteStatus) {
    case "online":
      return { key: "online", label: t("site.online"), dot: "bg-emerald-500", text: "text-emerald-700 dark:text-emerald-400" };
    case "errore":
      return { key: "errore", label: t("site.error"), dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-400" };
    case "offline":
      return { key: "offline", label: t("site.offline"), dot: "bg-red-500", text: "text-red-700 dark:text-red-400" };
    default:
      return { key: "nuovo", label: t("site.notChecked"), dot: "bg-muted-foreground/40", text: "text-muted-foreground" };
  }
}

/** Coloured dot plus its text (colour alone is never the only signal). `compact`: the text is for screen readers only. */
export function SiteStatusDot({ domain, compact = false, className, locale = "it" }: { domain: SiteFields; compact?: boolean; className?: string; locale?: Locale }) {
  const s = siteState(domain, locale);
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)} title={compact ? s.label : undefined}>
      <span className={cn("size-2.5 shrink-0 rounded-full", s.dot)} aria-hidden />
      <span className={cn(compact ? "sr-only" : "text-sm font-medium", s.text)}>{s.label}</span>
    </span>
  );
}

/** Expiry as a badge: red when expired, amber within 30 days, neutral otherwise. */
export function ExpiryBadge({
  expiryKey,
  daysLeft,
  className,
  locale = "it",
}: {
  expiryKey: string | null;
  daysLeft: number | null;
  className?: string;
  locale?: Locale;
}) {
  const t = tFor(calendarDomain, locale);
  if (!expiryKey || daysLeft === null) {
    return <span className={cn("text-sm text-muted-foreground", className)}>{t("expiry.unknown")}</span>;
  }
  const tone =
    daysLeft < 0
      ? "bg-red-500/10 text-red-700 dark:bg-red-500/20 dark:text-red-300"
      : daysLeft <= 30
        ? "bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
        : "bg-muted text-foreground";
  const note = daysLeft < 0 ? t.plural("expiry.expiredSince", -daysLeft) : daysLeft === 0 ? t("expiry.today") : t.plural("expiry.inDays", daysLeft);
  return (
    <span
      className={cn("inline-flex w-fit items-center gap-1.5 rounded-4xl px-2 py-0.5 text-xs font-medium whitespace-nowrap", tone, className)}
      title={t("expiry.title", { date: formatDate(expiryKey, locale), note })}
    >
      {formatDate(expiryKey, locale)}
      <span className="font-normal opacity-80">· {note}</span>
    </span>
  );
}

/** "3 min fa" for the last check, or "mai". */
export function LastCheck({ at, now, locale = "it" }: { at: Date | null; now: Date; locale?: Locale }) {
  return <span className="text-muted-foreground">{at ? relativeTime(at, now, locale) : tFor(calendarDomain, locale)("never")}</span>;
}
