"use client";

import { ExternalLink, MoreHorizontal } from "lucide-react";
import { Stamp } from "@/components/mail/primitives";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SUBSCRIPTION_STATUS_LABELS, UNSUBSCRIBE_METHOD_LABELS, type MailboxColor } from "@/domain/mail/types";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { isOpen, outcomeText, safeHttpUrl, unsubscribeReason, type Cleanup, type SubscriptionRow } from "./logic";

export type RowAccount = { id: string; name: string; color: MailboxColor; monogram: string };
export type RowNote = { text: string; error: boolean };

export type RowHandlers = {
  /** «Disiscrivi»: asks first when an email leaves or mail is moved. */
  unsubscribe: (row: SubscriptionRow, cleanup?: Cleanup) => void;
  /** The link to the sender's page was followed. */
  openedSite: (row: SubscriptionRow) => void;
  confirm: (row: SubscriptionRow, done: boolean) => void;
  block: (row: SubscriptionRow) => void;
  keep: (row: SubscriptionRow) => void;
};

/** Cell of the table that stacks, with its column name, under `@4xl`. */
const CELL = "block @4xl:table-cell @4xl:px-2 @4xl:py-3 @4xl:align-top";
const Label = ({ children }: { children: string }) => <span className="text-muted-foreground @4xl:hidden">{children} </span>;
const BUTTON = "h-11 md:h-8";

export function SubscriptionTableRow({
  row,
  account,
  selected,
  onSelect,
  busy,
  note,
  now,
  handlers,
}: {
  row: SubscriptionRow;
  account: RowAccount | undefined;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  busy: boolean;
  note: RowNote | undefined;
  now: Date;
  handlers: RowHandlers;
}) {
  const reason = unsubscribeReason(row);
  const site = safeHttpUrl(row.httpUrl);
  const open = isOpen(row);
  const outcome = outcomeText(row, now);
  const percent = Math.round(row.readRate * 100);
  const reasonId = `motivo-${row.accountId}-${row.key}`.replace(/[^a-zA-Z0-9_-]/g, "-");
  const siteLink = row.method === "link" && !reason && site;

  return (
    <tr role="row" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 border-b p-3 last:border-b-0 @4xl:table-row @4xl:p-0">
      <td role="cell" className="row-span-6 block pt-1 @4xl:table-cell @4xl:w-8 @4xl:px-2 @4xl:py-3 @4xl:align-top">
        <Checkbox checked={selected} onCheckedChange={(v) => onSelect(v === true)} aria-label={`Seleziona ${row.name}`} />
      </td>
      <th role="rowheader" scope="row" className={cn(CELL, "min-w-0 text-left font-normal @4xl:max-w-64")}>
        <span className="flex min-w-0 items-start gap-2">
          {account && <Stamp color={account.color} monogram={account.monogram} name={account.name} size="sm" />}
          <span className="min-w-0">
            <span className="block font-medium break-words">{row.name}</span>
            <span className="block text-xs break-all text-muted-foreground">{row.address}</span>
          </span>
        </span>
      </th>
      <td role="cell" className={cn(CELL, "text-sm tabular-nums @4xl:whitespace-nowrap")}>
        <Label>Email 30 g / 90 g:</Label>
        {row.count30} / {row.count90}
      </td>
      <td role="cell" className={cn(CELL, "text-sm @4xl:whitespace-nowrap")}>
        <Label>Lette:</Label>
        <span className="inline-flex items-center gap-2">
          <span aria-hidden className="inline-block h-1.5 w-12 overflow-hidden rounded-full bg-muted">
            <span className="block h-full bg-foreground/60" style={{ width: `${percent}%` }} />
          </span>
          <span className="tabular-nums">{percent}%</span>
        </span>
      </td>
      <td role="cell" className={cn(CELL, "text-sm tabular-nums @4xl:whitespace-nowrap")}>
        <Label>Ultima:</Label>
        {row.lastReceivedAt ? formatDate(new Date(row.lastReceivedAt)) : "oltre 90 giorni fa"}
      </td>
      <td role="cell" className={cn(CELL, "text-sm @4xl:whitespace-nowrap")}>
        <Label>Metodo:</Label>
        {row.method ? UNSUBSCRIBE_METHOD_LABELS[row.method] : "Nessuno"}
      </td>
      <td role="cell" className={cn(CELL, "text-sm @4xl:min-w-40")}>
        <Label>Stato:</Label>
        <span className="font-medium">{SUBSCRIPTION_STATUS_LABELS[row.status]}</span>
        {row.suggested && <span className="block text-xs text-muted-foreground">Non la apri mai</span>}
        {outcome && <span className={cn("block text-xs break-words", row.status === "errore" ? "text-destructive" : "text-muted-foreground")}>{outcome}</span>}
        {note && <span className={cn("block text-xs break-words", note.error ? "text-destructive" : "text-muted-foreground")}>{note.text}</span>}
      </td>
      <td role="cell" className={cn(CELL, "col-start-2 pt-2 @4xl:max-w-72")}>
        <div className="flex flex-wrap items-center gap-2 @4xl:justify-end">
          {row.status === "da_confermare" ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="basis-full text-sm @4xl:text-right">Hai completato la disiscrizione sul sito?</p>
              <Button type="button" className={BUTTON} disabled={busy} aria-label={`Sì, ho completato la disiscrizione da ${row.name}`} onClick={() => handlers.confirm(row, true)}>
                Sì
              </Button>
              <Button type="button" variant="outline" className={BUTTON} disabled={busy} aria-label={`No, non ho completato la disiscrizione da ${row.name}`} onClick={() => handlers.confirm(row, false)}>
                No
              </Button>
              {site && (
                <Button asChild variant="ghost" className={BUTTON}>
                  <a href={site} target="_blank" rel="noopener noreferrer" aria-label={`Apri il sito di ${row.name} in una nuova scheda`}>
                    <ExternalLink aria-hidden />
                    Apri il sito
                  </a>
                </Button>
              )}
            </div>
          ) : (
            open &&
            (siteLink ? (
              <Button asChild variant="outline" className={BUTTON}>
                <a href={siteLink} target="_blank" rel="noopener noreferrer" aria-label={`Disiscrivi ${row.name}: apre il sito in una nuova scheda`} onClick={() => handlers.openedSite(row)}>
                  <ExternalLink aria-hidden />
                  Disiscrivi
                </a>
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                className={BUTTON}
                disabled={busy || !!reason}
                aria-label={`Disiscrivi ${row.name}`}
                aria-describedby={reason ? reasonId : undefined}
                onClick={() => handlers.unsubscribe(row)}
              >
                Disiscrivi
              </Button>
            ))
          )}
          {row.status === "errore" && row.method !== "link" && site && !reason && (
            <Button asChild variant="ghost" className={BUTTON}>
              <a href={site} target="_blank" rel="noopener noreferrer" aria-label={`Apri il sito di ${row.name} in una nuova scheda`} onClick={() => handlers.openedSite(row)}>
                <ExternalLink aria-hidden />
                Apri il sito
              </a>
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" className="size-11 md:size-8" disabled={busy} aria-label={`Altre azioni per ${row.name}`}>
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem disabled={!!reason || !open} onSelect={() => handlers.unsubscribe(row, "archive")}>
                Disiscrivi e archivia tutte
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!!reason || !open} onSelect={() => handlers.unsubscribe(row, "trash")}>
                Disiscrivi e elimina tutte
              </DropdownMenuItem>
              <DropdownMenuItem disabled={row.status === "bloccata"} onSelect={() => handlers.block(row)}>
                Blocca
              </DropdownMenuItem>
              <DropdownMenuItem disabled={row.status === "tenuta"} onSelect={() => handlers.keep(row)}>
                Tieni
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {open && reason && (
          <p id={reasonId} className="mt-1 text-xs text-muted-foreground @4xl:text-right">
            {reason}
          </p>
        )}
        {row.seenAfterAt && row.status !== "bloccata" && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm @4xl:justify-end">
            <span>Continua a scriverti: blocca?</span>
            <Button type="button" variant="outline" className={BUTTON} disabled={busy} aria-label={`Blocca ${row.name}`} onClick={() => handlers.block(row)}>
              Blocca
            </Button>
          </div>
        )}
      </td>
    </tr>
  );
}
