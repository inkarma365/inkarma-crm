"use client";

import { ExternalLink, MoreHorizontal } from "lucide-react";
import { Stamp } from "@/components/mail/primitives";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { MailboxColor } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import messages from "@/i18n/messages/mailset-subs";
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
  const t = useT(messages);
  const tl = useT(labels);
  const locale = useLocale();
  const reason = unsubscribeReason(row, locale);
  const site = safeHttpUrl(row.httpUrl);
  const open = isOpen(row);
  const outcome = outcomeText(row, now, locale);
  const percent = Math.round(row.readRate * 100);
  const reasonId = `motivo-${row.accountId}-${row.key}`.replace(/[^a-zA-Z0-9_-]/g, "-");
  const siteLink = row.method === "link" && !reason && site;

  return (
    <tr role="row" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 border-b p-3 last:border-b-0 @4xl:table-row @4xl:p-0">
      <td role="cell" className="row-span-6 block pt-1 @4xl:table-cell @4xl:w-8 @4xl:px-2 @4xl:py-3 @4xl:align-top">
        <Checkbox checked={selected} onCheckedChange={(v) => onSelect(v === true)} aria-label={t("row.select", { name: row.name })} />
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
        <Label>{t("row.counts")}</Label>
        {row.count30} / {row.count90}
      </td>
      <td role="cell" className={cn(CELL, "text-sm @4xl:whitespace-nowrap")}>
        <Label>{t("row.read")}</Label>
        <span className="inline-flex items-center gap-2">
          <span aria-hidden className="inline-block h-1.5 w-12 overflow-hidden rounded-full bg-muted">
            <span className="block h-full bg-foreground/60" style={{ width: `${percent}%` }} />
          </span>
          <span className="tabular-nums">{percent}%</span>
        </span>
      </td>
      <td role="cell" className={cn(CELL, "text-sm tabular-nums @4xl:whitespace-nowrap")}>
        <Label>{t("row.last")}</Label>
        {row.lastReceivedAt ? formatDate(new Date(row.lastReceivedAt), locale) : t("row.older")}
      </td>
      <td role="cell" className={cn(CELL, "text-sm @4xl:whitespace-nowrap")}>
        <Label>{t("row.method")}</Label>
        {row.method ? tl(`mail.unsubscribe.${row.method}`) : t("row.noMethod")}
      </td>
      <td role="cell" className={cn(CELL, "text-sm @4xl:min-w-40")}>
        <Label>{t("row.status")}</Label>
        <span className="font-medium">{tl(`mail.subscription.${row.status}`)}</span>
        {row.suggested && <span className="block text-xs text-muted-foreground">{t("row.neverOpened")}</span>}
        {outcome && <span className={cn("block text-xs break-words", row.status === "errore" ? "text-destructive" : "text-muted-foreground")}>{outcome}</span>}
        {note && <span className={cn("block text-xs break-words", note.error ? "text-destructive" : "text-muted-foreground")}>{note.text}</span>}
      </td>
      <td role="cell" className={cn(CELL, "col-start-2 pt-2 @4xl:max-w-72")}>
        <div className="flex flex-wrap items-center gap-2 @4xl:justify-end">
          {row.status === "da_confermare" ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="basis-full text-sm @4xl:text-right">{t("row.didComplete")}</p>
              <Button type="button" className={BUTTON} disabled={busy} aria-label={t("row.yesLabel", { name: row.name })} onClick={() => handlers.confirm(row, true)}>
                {t("row.yes")}
              </Button>
              <Button type="button" variant="outline" className={BUTTON} disabled={busy} aria-label={t("row.noLabel", { name: row.name })} onClick={() => handlers.confirm(row, false)}>
                {t("row.no")}
              </Button>
              {site && (
                <Button asChild variant="ghost" className={BUTTON}>
                  <a href={site} target="_blank" rel="noopener noreferrer" aria-label={t("row.openSiteLabel", { name: row.name })}>
                    <ExternalLink aria-hidden />
                    {t("row.openSite")}
                  </a>
                </Button>
              )}
            </div>
          ) : (
            open &&
            (siteLink ? (
              <Button asChild variant="outline" className={BUTTON}>
                <a href={siteLink} target="_blank" rel="noopener noreferrer" aria-label={t("row.unsubscribeSiteLabel", { name: row.name })} onClick={() => handlers.openedSite(row)}>
                  <ExternalLink aria-hidden />
                  {t("row.unsubscribe")}
                </a>
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                className={BUTTON}
                disabled={busy || !!reason}
                aria-label={t("row.unsubscribeLabel", { name: row.name })}
                aria-describedby={reason ? reasonId : undefined}
                onClick={() => handlers.unsubscribe(row)}
              >
                {t("row.unsubscribe")}
              </Button>
            ))
          )}
          {row.status === "errore" && row.method !== "link" && site && !reason && (
            <Button asChild variant="ghost" className={BUTTON}>
              <a href={site} target="_blank" rel="noopener noreferrer" aria-label={t("row.openSiteLabel", { name: row.name })} onClick={() => handlers.openedSite(row)}>
                <ExternalLink aria-hidden />
                {t("row.openSite")}
              </a>
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" className="size-11 md:size-8" disabled={busy} aria-label={t("row.more", { name: row.name })}>
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem disabled={!!reason || !open} onSelect={() => handlers.unsubscribe(row, "archive")}>
                {t("row.unsubscribeArchive")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!!reason || !open} onSelect={() => handlers.unsubscribe(row, "trash")}>
                {t("row.unsubscribeTrash")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={row.status === "bloccata"} onSelect={() => handlers.block(row)}>
                {t("row.block")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={row.status === "tenuta"} onSelect={() => handlers.keep(row)}>
                {t("row.keep")}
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
            <span>{t("row.stillWriting")}</span>
            <Button type="button" variant="outline" className={BUTTON} disabled={busy} aria-label={t("row.blockLabel", { name: row.name })} onClick={() => handlers.block(row)}>
              {t("row.block")}
            </Button>
          </div>
        )}
      </td>
    </tr>
  );
}
