import type { Locale } from "@/i18n/locales";
import labels from "@/i18n/messages/labels";
import { tFor } from "@/i18n/translate";
import { type TicketPriority, type TicketStatus } from "@/domain/tickets/types";
import { cn } from "@/lib/utils";
import { PRIORITY_DOT, STATUS_DOT } from "./format";

/** Status with a coloured dot; the word is always there. Usable in server and client components (pass `locale`). */
export function StatusChip({ status, className, locale = "it" }: { status: TicketStatus; className?: string; locale?: Locale }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs whitespace-nowrap", className)}>
      <span aria-hidden className={cn("size-2 rounded-full", STATUS_DOT[status])} />
      {tFor(labels, locale)(`tickets.status.${status}`)}
    </span>
  );
}

export function PriorityChip({ priority, className, locale = "it" }: { priority: TicketPriority; className?: string; locale?: Locale }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs whitespace-nowrap", priority >= 2 && "font-medium", className)}>
      <span aria-hidden className={cn("size-2 rounded-full", PRIORITY_DOT[priority])} />
      {labels[locale].tickets.priority[priority]}
    </span>
  );
}
