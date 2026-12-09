"use client";

import { Badge } from "@/components/ui/badge";
import { useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import filesFormat from "@/i18n/messages/files-format";
import { cn } from "@/lib/utils";
import type { ShareStatus } from "./format";

const STATUS_CLASS: Record<ShareStatus, string> = {
  attivo: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  scaduto: "bg-amber-500/15 text-amber-800 dark:text-amber-400",
  revocato: "bg-destructive/10 text-destructive",
  file_eliminati: "bg-muted text-muted-foreground",
};

/** Status chip of a share: always text, never colour alone. */
export function ShareStatusBadge({ status, className }: { status: ShareStatus; className?: string }) {
  const tl = useT(labels);
  return (
    <Badge variant="secondary" className={cn(STATUS_CLASS[status], className)}>
      {tl(`shares.status.${status}`)}
    </Badge>
  );
}

export function ShareKindBadge({ kind }: { kind: "link" | "trasferimento" }) {
  const tf = useT(filesFormat);
  return (
    <Badge variant="outline" className="font-normal">
      {kind === "link" ? tf("kind.link") : tf("kind.transfer")}
    </Badge>
  );
}
