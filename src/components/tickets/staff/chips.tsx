import { TICKET_PRIORITY_LABELS, TICKET_STATUS_LABELS, type TicketPriority, type TicketStatus } from "@/domain/tickets/types";
import { cn } from "@/lib/utils";
import { PRIORITY_DOT, STATUS_DOT } from "./format";

/** Status with a coloured dot; the word is always there. */
export function StatusChip({ status, className }: { status: TicketStatus; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs whitespace-nowrap", className)}>
      <span aria-hidden className={cn("size-2 rounded-full", STATUS_DOT[status])} />
      {TICKET_STATUS_LABELS[status]}
    </span>
  );
}

export function PriorityChip({ priority, className }: { priority: TicketPriority; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs whitespace-nowrap", priority >= 2 && "font-medium", className)}>
      <span aria-hidden className={cn("size-2 rounded-full", PRIORITY_DOT[priority])} />
      {TICKET_PRIORITY_LABELS[priority]}
    </span>
  );
}
