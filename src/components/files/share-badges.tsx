import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { SHARE_STATUS_LABELS, type ShareStatus } from "./format";

const STATUS_CLASS: Record<ShareStatus, string> = {
  attivo: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  scaduto: "bg-amber-500/15 text-amber-800 dark:text-amber-400",
  revocato: "bg-destructive/10 text-destructive",
  file_eliminati: "bg-muted text-muted-foreground",
};

/** Status chip of a share: always text, never colour alone. */
export function ShareStatusBadge({ status, className }: { status: ShareStatus; className?: string }) {
  return (
    <Badge variant="secondary" className={cn(STATUS_CLASS[status], className)}>
      {SHARE_STATUS_LABELS[status]}
    </Badge>
  );
}

export function ShareKindBadge({ kind }: { kind: "link" | "trasferimento" }) {
  return (
    <Badge variant="outline" className="font-normal">
      {kind === "link" ? "Link" : "Trasferimento"}
    </Badge>
  );
}
