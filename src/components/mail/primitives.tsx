"use client";

/**
 * Visual primitives of the «Posta» module (docs/posta/UX.md). Every mail screen uses these, so the
 * stamp, the priority rule, the assistant's ink and the perforated approval strip look the same
 * everywhere. A client module (the words follow the language of the viewer), usable from server
 * components for the components; the two `format*` functions are pure and take a `locale`.
 *
 * Meaning of colour, fixed: `brand` (teal) = written by the assistant or waiting for your approval;
 * `mail-urgent` / `mail-important` = priority 3 / 2; a mailbox's colour = that mailbox. Colour is never
 * alone: each primitive carries words for screen readers.
 */
import type { ReactNode } from "react";
import { STAMP_BG, STAMP_TEXT, mailboxColor } from "@/domain/mail/colors";
import type { Category, MailboxColor, Priority } from "@/domain/mail/types";
import { addDaysKey, romeDateKey, romeTime } from "@/domain/rome-time";
import { useLocale, useT } from "@/i18n/client";
import { INTL_TAG, type Locale } from "@/i18n/locales";
import labels from "@/i18n/messages/labels";
import mailClient from "@/i18n/messages/mail-client";
import { tFor } from "@/i18n/translate";
import { cn } from "@/lib/utils";
import { priorityLabel } from "./client/priority-label";

/* ------------------------------------------------------------------------------------------------
 * Stamp: the mailbox identity. Perforated edge via the `stamp-perforated` utility (globals.css).
 * ---------------------------------------------------------------------------------------------- */

const STAMP_SIZE = {
  /** 16 px, no monogram: list rows of multi-mailbox views. */
  xs: "size-4 text-[0px] [--perf-r:1px] [--perf-g:3px]",
  /** 21 px: reader header, «Da» field, tables. */
  sm: "size-[21px] text-[8.5px] [--perf-r:1.2px] [--perf-g:3.4px]",
  /** 28 px: mailbox rail. */
  md: "size-7 text-[11px]",
  /** 40 px: settings, wizard preview. */
  lg: "size-10 text-[15px] [--perf-r:2px] [--perf-g:5.5px]",
} as const;

export type StampSize = keyof typeof STAMP_SIZE;

export function Stamp({
  color,
  monogram,
  name,
  size = "md",
  decorative = false,
  className,
}: {
  color: MailboxColor | string;
  monogram: string;
  /** Mailbox name: the accessible label (and tooltip). */
  name: string;
  size?: StampSize;
  /** True when the mailbox name is already written next to the stamp. */
  decorative?: boolean;
  className?: string;
}) {
  const t = useT(mailClient);
  const key = mailboxColor(color).key;
  return (
    <span
      className={cn(
        "stamp-perforated inline-grid shrink-0 place-items-center leading-none font-semibold tracking-[0.01em] select-none",
        STAMP_BG[key],
        STAMP_TEXT[key],
        STAMP_SIZE[size],
        className,
      )}
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": t("primitives.mailbox", { name }), title: name })}
    >
      {size === "xs" ? null : monogram}
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Priority
 * ---------------------------------------------------------------------------------------------- */

const RULE_BG: Partial<Record<Priority, string>> = { 3: "bg-mail-urgent", 2: "bg-mail-important" };
const SQUARE_BG: Record<Priority, string> = {
  3: "bg-mail-urgent",
  2: "bg-mail-important",
  1: "bg-muted-foreground/40",
  0: "bg-muted-foreground/20",
};

/**
 * The 3 px rule on the left edge of a list row (the row must be `relative`). Priority 0–1 draws
 * nothing visible; the label is always there for screen readers when ≥ 2.
 */
export function PriorityRule({ priority }: { priority: Priority | null | undefined }) {
  const tl = useT(labels);
  if (priority == null || priority < 2) return null;
  return (
    <>
      <span aria-hidden className={cn("absolute top-2 bottom-2 left-0 w-[3px] rounded-r-sm", RULE_BG[priority])} />
      <span className="sr-only">{priorityLabel(tl, priority)}.</span>
    </>
  );
}

/** Small square + word («Importante»), for the assistant panel and tables. */
export function PriorityLabel({ priority, className }: { priority: Priority; className?: string }) {
  const tl = useT(labels);
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-medium text-foreground", className)}>
      <span aria-hidden className={cn("size-2 rounded-[2px]", SQUARE_BG[priority])} />
      {priorityLabel(tl, priority)}
    </span>
  );
}

/** Category as a quiet grey word (never a coloured badge: UX.md «Revisione del piano»). */
export function CategoryLabel({ category, className }: { category: Category; className?: string }) {
  const tl = useT(labels);
  return <span className={cn("text-xs text-muted-foreground", className)}>{tl(`mail.category.${category}`)}</span>;
}

/* ------------------------------------------------------------------------------------------------
 * The assistant's ink
 * ---------------------------------------------------------------------------------------------- */

/**
 * Panel for what the assistant wrote about an email: teal 6 % tint, teal rule on the left, no
 * shadow. `title` defaults to «Assistente» (`label` to «Analisi dell'assistente»); `meta` sits next to it (priority, category…);
 * `action` on the right («Correggi»).
 */
export function AssistantNote({
  title,
  meta,
  action,
  children,
  className,
  label,
}: {
  title?: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  label?: string;
}) {
  const t = useT(mailClient);
  return (
    <section
      aria-label={label ?? t("primitives.analysis")}
      className={cn("rounded-r-[10px] border-l-2 border-brand bg-brand/[0.06] px-4 py-3 dark:bg-brand/10", className)}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
        <span className="font-semibold text-brand">{title ?? t("primitives.assistant")}</span>
        {meta}
        {action && <span className="ml-auto">{action}</span>}
      </div>
      {children && <div className="mt-1.5 text-sm">{children}</div>}
    </section>
  );
}

/** Inline text in the assistant's ink (list summaries, «Bozza pronta», labels). */
export function AssistantInk({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("text-brand", className)}>{children}</span>;
}

/** «Bozza pronta»: teal dot + words. */
export function DraftReadyMark({ className }: { className?: string }) {
  const t = useT(mailClient);
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[11.5px] font-medium text-brand", className)}>
      <span aria-hidden className="size-1.5 rounded-full bg-brand" />
      {t("row.draftReady")}
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The perforated strip: ends every assistant draft, holds «Approva e invia».
 * ---------------------------------------------------------------------------------------------- */

/**
 * A dashed «tear here» line with two notches, then the tinted action bar. Put it as the last child
 * of a bordered, `overflow-hidden` card whose background is `bg-card` (the notches use
 * `bg-background` to look punched out).
 */
export function PerforatedStrip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div aria-hidden className="relative mx-3.5 h-0 border-t-2 border-dashed border-border">
        <span className="absolute -top-[9px] -left-[23px] size-4 rounded-full border border-border bg-background" />
        <span className="absolute -top-[9px] -right-[23px] size-4 rounded-full border border-border bg-background" />
      </div>
      <div className="flex flex-wrap items-center gap-2.5 bg-brand/[0.06] px-4 py-3.5 dark:bg-brand/10">{children}</div>
    </div>
  );
}

/** The circular postmark shown once after approval («Inviata 10:42»). */
export function Postmark({ label, time }: { label?: string; time: string }) {
  const t = useT(mailClient);
  return (
    <span
      aria-hidden
      className="animate-postmark inline-grid size-[68px] shrink-0 place-items-center rounded-full border-2 border-brand px-1 text-center text-[9px] leading-tight font-semibold tracking-tight text-brand outline outline-1 outline-offset-2 outline-brand/40"
    >
      <span>
        {label ?? t("primitives.sent")}
        <br />
        {time}
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Time
 * ---------------------------------------------------------------------------------------------- */

const WEEKDAYS = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
const MONTHS = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];

/**
 * Compact list time in Rome time: «9:41» today, «ieri», weekday within 6 days («lun»), «3 dic» this
 * year, «3 dic 2025» before. Pure: pass `now`.
 */
export function formatMailTime(date: Date, now: Date, locale: Locale = "it"): string {
  const key = romeDateKey(date);
  const today = romeDateKey(now);
  if (key === today) return romeTime(date).replace(/^0/, "");
  if (key === addDaysKey(today, -1)) return tFor(mailClient, locale)("primitives.yesterday");
  const [y, m, d] = key.split("-").map(Number);
  for (let i = 2; i <= 6; i++) {
    if (key === addDaysKey(today, -i)) {
      const day = new Date(Date.UTC(y, m - 1, d));
      return locale === "it" ? WEEKDAYS[day.getUTCDay()] : new Intl.DateTimeFormat(INTL_TAG[locale], { timeZone: "UTC", weekday: "short" }).format(day);
    }
  }
  const sameYear = key.slice(0, 4) === today.slice(0, 4);
  if (locale !== "it") {
    const options: Intl.DateTimeFormatOptions = sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" };
    return new Intl.DateTimeFormat(INTL_TAG[locale], { timeZone: "UTC", ...options }).format(new Date(Date.UTC(y, m - 1, d)));
  }
  return `${d} ${MONTHS[m - 1]}${sameYear ? "" : ` ${y}`}`;
}

/** Full date for tooltips: «lunedì 8 dicembre 2026, 09:41». */
export function formatMailDateFull(date: Date, locale: Locale = "it"): string {
  return new Intl.DateTimeFormat(INTL_TAG[locale], {
    timeZone: "Europe/Rome",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** `<time>` with the compact text and the full date as tooltip. */
export function MailTime({ date, now, className }: { date: Date | string | number; now?: Date; className?: string }) {
  const locale = useLocale();
  const d = new Date(date);
  return (
    <time
      dateTime={d.toISOString()}
      title={formatMailDateFull(d, locale)}
      suppressHydrationWarning
      className={cn("text-xs text-muted-foreground tabular-nums", className)}
    >
      {formatMailTime(d, now ?? new Date(), locale)}
    </time>
  );
}
