"use client";

import { Paperclip, Star } from "lucide-react";
import { memo, useRef, useState } from "react";
import { DraftReadyMark, MailTime, PriorityRule, Stamp } from "@/components/mail/primitives";
import { Checkbox } from "@/components/ui/checkbox";
import type { Priority } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";
import labels from "@/i18n/messages/labels";
import { cn } from "@/lib/utils";
import { rowSummary } from "./ai-text";
import { personName } from "./format";
import { rowKey, type Row } from "./list-state";

const SWIPE_PX = 80;

export type RowProps = {
  row: Row;
  href: string;
  open: boolean;
  selected: boolean;
  /** Shows the checkbox without hovering (some rows selected, or «Seleziona» on touch). */
  selecting: boolean;
  /** The one row reachable with Tab (roving tabindex). */
  tabbable: boolean;
  showStamp: boolean;
  showSummary: boolean;
  now: number;
  onOpen: (row: Row) => void;
  onFocusRow: (key: string) => void;
  onToggle: (key: string, range: boolean) => void;
  onSwipe: (row: Row, direction: "left" | "right") => void;
};

/** Horizontal drag with a finger: left = archive, right = read/unread. Vertical scroll stays free. */
function useSwipe(row: Row, onSwipe: RowProps["onSwipe"]) {
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const swiped = useRef(false);
  const [dx, setDx] = useState(0);
  const end = () => {
    start.current = null;
    setDx(0);
  };
  return {
    dx,
    swiped,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        swiped.current = false;
        if (e.pointerType === "touch") start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
      },
      onPointerMove: (e: React.PointerEvent) => {
        const s = start.current;
        if (!s || s.id !== e.pointerId) return;
        const x = e.clientX - s.x;
        if (Math.abs(x) < 12 || Math.abs(x) < Math.abs(e.clientY - s.y) * 2) return setDx(0);
        swiped.current = true;
        setDx(Math.max(-120, Math.min(120, x)));
      },
      onPointerUp: (e: React.PointerEvent) => {
        const s = start.current;
        if (!s) return;
        const x = e.clientX - s.x;
        if (swiped.current && Math.abs(x) >= SWIPE_PX) onSwipe(row, x < 0 ? "left" : "right");
        end();
      },
      onPointerCancel: end,
    },
  };
}

export const MessageRow = memo(function MessageRow({
  row,
  href,
  open,
  selected,
  selecting,
  tabbable,
  showStamp,
  showSummary,
  now,
  onOpen,
  onFocusRow,
  onToggle,
  onSwipe,
}: RowProps) {
  const t = useT(mailClient);
  const tl = useT(labels);
  const locale = useLocale();
  const key = rowKey(row);
  const unread = !row.seen;
  const sender =
    row.folderUse === "sent" || row.folderUse === "drafts"
      ? t("row.to", { names: row.to.map((a) => personName(a, locale)).join(", ") || t("row.noRecipients") })
      : personName(row.from, locale);
  const summary = showSummary ? rowSummary(row, locale) : null;
  const { dx, swiped, handlers } = useSwipe(row, onSwipe);

  return (
    <div role="row" aria-selected={selected} data-row={key} className="relative overflow-hidden border-b">
      {dx !== 0 && (
        <div
          aria-hidden
          className={cn(
            "absolute inset-0 flex items-center bg-muted px-4 text-sm font-medium",
            dx < 0 ? "justify-end" : "justify-start",
          )}
        >
          {dx < 0 ? t("act.archive") : unread ? t("act.markRead") : t("act.markUnread")}
        </div>
      )}
      <div
        {...handlers}
        className={cn(
          "group relative flex touch-pan-y bg-background transition-transform duration-150 motion-reduce:transition-none",
          summary ? "h-19" : "h-15",
          open ? "bg-muted" : selected ? "bg-accent" : "hover:bg-muted/60",
        )}
        style={dx ? { transform: `translateX(${dx}px)`, transitionDuration: "0ms" } : undefined}
      >
        <PriorityRule priority={row.priority as Priority | null} />
        <div role="gridcell" className="relative w-9 shrink-0">
          {showStamp && (
            <Stamp
              color={row.account.color}
              monogram={row.account.monogram}
              name={row.account.name}
              size="xs"
              className={cn(
                "absolute top-3 left-3",
                selecting || selected ? "hidden" : "group-focus-within:opacity-0 md:group-hover:opacity-0",
              )}
            />
          )}
          <label
            className={cn(
              "absolute inset-y-0 left-0 flex w-9 cursor-pointer justify-center pt-3",
              selecting || selected
                ? "opacity-100"
                : "pointer-events-none opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 md:group-hover:pointer-events-auto md:group-hover:opacity-100",
            )}
            // the checkbox itself does not report the Shift key to its change handler
            onClick={(e) => {
              e.preventDefault();
              onToggle(key, e.shiftKey);
            }}
          >
            <Checkbox
              checked={selected}
              tabIndex={-1}
              data-cell="select"
              aria-label={t("row.select", { subject: row.subject || t("noSubject") })}
            />
          </label>
        </div>
        <div role="gridcell" className="flex min-w-0 flex-1">
        <a
          href={href}
          data-cell="open"
          tabIndex={tabbable ? 0 : -1}
          aria-current={open ? "true" : undefined}
          draggable={false}
          onFocus={() => onFocusRow(key)}
          onClick={(e) => {
            if (swiped.current) return e.preventDefault();
            if (e.metaKey || e.ctrlKey) return; // «open in a new tab» stays the browser's
            e.preventDefault();
            if (e.shiftKey) onToggle(key, true);
            else onOpen(row);
          }}
          className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 pr-3 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <span className="flex items-center gap-2 text-[13px]">
            {unread && (
              <>
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-mail-unread" />
                <span className="sr-only">{t("row.unread")}</span>
              </>
            )}
            <span className={cn("truncate", unread ? "font-semibold" : "text-foreground/90")}>{sender}</span>
            {row.threadCount > 1 && (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                <span aria-hidden>{row.threadCount}</span>
                <span className="sr-only">{t.plural("row.messagesNoun", row.threadCount)}</span>
              </span>
            )}
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {row.category && row.category !== "altro" && (
                <span className="text-[11px] text-muted-foreground">{tl(`mail.category.${row.category}`)}</span>
              )}
              <MailTime date={row.wokeAt ?? row.receivedAt} now={new Date(now)} />
            </span>
          </span>
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              <span className={cn("text-[13px] text-foreground", unread && "font-medium")}>{row.subject || t("noSubject")}</span>
              {row.snippet && ` — ${row.snippet}`}
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
              {row.hasDraft && (
                <span title={t("row.draftReady")} className="flex">
                  <DraftReadyMark className="gap-0 text-[0px]" />
                </span>
              )}
              {row.hasAttachments && (
                <>
                  <Paperclip aria-hidden className="size-3.5" />
                  <span className="sr-only">{t("row.withAttachments")}</span>
                </>
              )}
              {row.flagged && (
                <>
                  <Star aria-hidden className="size-3.5 fill-current text-mail-important" />
                  <span className="sr-only">{t("row.withStar")}</span>
                </>
              )}
            </span>
          </span>
          {summary && <span className="truncate text-xs text-brand">{summary}</span>}
        </a>
        </div>
      </div>
    </div>
  );
});
