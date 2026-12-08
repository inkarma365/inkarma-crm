"use client";

import Link from "next/link";
import { reorderKbDocsAction } from "@/app/(app)/posta/impostazioni/conoscenza/actions";
import { Stamp } from "@/components/mail/primitives";
import { Badge } from "@/components/ui/badge";
import type { MailboxColor } from "@/domain/mail/types";
import { estimateTokens, formatInt } from "./logic";
import { SortableRows } from "./sortable-rows";

export type StampInfo = { id: string; name: string; color: MailboxColor; monogram: string };

export type KbListItem = {
  id: string;
  name: string;
  chars: number;
  /** null = every mailbox. */
  accounts: StampInfo[] | null;
  enabled: boolean;
  updated: string;
};

export function KbList({ items }: { items: KbListItem[] }) {
  return (
    <SortableRows items={items} label="Documenti, nell'ordine in cui l'assistente li legge" nameOf={(d) => d.name} onReorder={reorderKbDocsAction}>
      {(d) => (
        <div className="min-w-0 py-1">
          <p className="flex min-w-0 flex-wrap items-center gap-2">
            <Link href={`/posta/impostazioni/conoscenza/${d.id}`} className="min-w-0 font-medium break-words underline-offset-4 hover:underline">
              {d.name}
            </Link>
            {!d.enabled && <Badge variant="outline">Disattivato</Badge>}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {d.accounts === null ? (
              <span>Tutte le caselle</span>
            ) : d.accounts.length === 0 ? (
              <span>Nessuna casella</span>
            ) : (
              <span className="flex flex-wrap gap-1">
                {d.accounts.map((a) => (
                  <Stamp key={a.id} color={a.color} monogram={a.monogram} name={a.name} size="xs" />
                ))}
              </span>
            )}
            <span>
              {formatInt(d.chars)} caratteri, circa {formatInt(estimateTokens(d.chars))} token
            </span>
            <span>Aggiornato {d.updated}</span>
          </div>
        </div>
      )}
    </SortableRows>
  );
}
