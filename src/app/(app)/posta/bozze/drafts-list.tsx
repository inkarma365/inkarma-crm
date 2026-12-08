"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { openCompose } from "@/components/mail/compose/compose-dock";
import { MailTime, Stamp } from "@/components/mail/primitives";
import { DRAFT_STATUS_LABELS, type DraftKind, type DraftStatus, type MailboxColor } from "@/domain/mail/types";
import { romeTime } from "@/domain/rome-time";
import { cn } from "@/lib/utils";

export type DraftRowData = {
  id: string;
  kind: DraftKind;
  status: DraftStatus;
  subject: string;
  to: string[];
  error: string | null;
  sendAt: number | null;
  updatedAt: number;
  account: { name: string; color: MailboxColor; monogram: string };
};

function statusText(row: DraftRowData): string {
  if (row.status === "programmata" && row.sendAt) {
    const at = new Date(row.sendAt);
    return `Parte ${new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", day: "numeric", month: "short" }).format(at)} alle ${romeTime(at)}`;
  }
  return DRAFT_STATUS_LABELS[row.status];
}

export function DraftsList({ rows }: { rows: DraftRowData[] }) {
  const router = useRouter();
  // counts change on every mail event (E dispatches `mail:counts`): the list follows
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("mail:counts", refresh);
    return () => window.removeEventListener("mail:counts", refresh);
  }, [router]);

  if (!rows.length) {
    return (
      <p className="rounded-xl border border-dashed px-6 py-12 text-center text-sm text-muted-foreground">
        Nessuna bozza in sospeso. Le bozze dell&apos;assistente da controllare sono in «Da approvare».
      </p>
    );
  }
  return (
    <ul aria-label="Bozze e programmate" className="divide-y overflow-hidden rounded-xl border bg-card">
      {rows.map((row) => (
        <li key={row.id}>
          <button
            type="button"
            onClick={() => openCompose({ kind: row.kind, draftId: row.id })}
            className="flex w-full items-start gap-3 px-4 py-3 text-left outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <Stamp color={row.account.color} monogram={row.account.monogram} name={row.account.name} size="sm" className="mt-0.5" />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="flex items-baseline gap-2">
                <span className="truncate text-sm font-medium">{row.subject || "(senza oggetto)"}</span>
                <MailTime date={row.updatedAt} className="ml-auto shrink-0" />
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {row.to.length ? `A ${row.to.join(", ")}` : "Nessun destinatario"}
              </span>
              <span
                className={cn(
                  "text-xs font-medium",
                  row.status === "errore" ? "text-destructive" : row.status === "programmata" ? "text-brand" : "text-muted-foreground",
                )}
              >
                {statusText(row)}
                {row.status === "errore" && row.error ? ` · ${row.error}` : ""}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
