"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { bulkAction } from "@/app/(app)/assistenza/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useLocale, useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import ticketsList from "@/i18n/messages/tickets-list";
import type { TicketCategory, TicketPriority, TicketStatus } from "@/domain/tickets/types";
import { cn } from "@/lib/utils";
import { PriorityChip, StatusChip } from "./chips";
import { ago, slaShort, slaTone } from "./format";

export type ListItem = {
  id: string;
  code: string;
  subject: string;
  aiSummary: string | null;
  status: TicketStatus;
  category: TicketCategory;
  priority: TicketPriority;
  blocking: boolean;
  requesterName: string;
  customerName: string | null;
  assigneeName: string | null;
  needsReply: boolean;
  sla: { state: string; remainingMs: number | null };
  updatedAt: number;
};

const BULK_STATUSES: TicketStatus[] = ["in_lavorazione", "in_attesa_cliente", "risolto", "chiuso"];

/** The list of tickets: one row per request (a card on a phone), selection with a bulk bar. */
export function TicketList({ items, assignees, now, empty }: { items: ListItem[]; assignees: { id: string; name: string }[]; now: number; empty: string }) {
  const router = useRouter();
  const locale = useLocale();
  const t = useT(ticketsList);
  const tl = useT(labels);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const ids = items.map((i) => i.id);
  const chosen = ids.filter((i) => selected.has(i));
  const all = chosen.length > 0 && chosen.length === ids.length;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const apply = (action: Parameters<typeof bulkAction>[1], what: string) =>
    start(async () => {
      const r = await bulkAction(chosen, action);
      if (!r.ok) return void toast.error(r.error);
      if (r.failed.length) toast.error(t("bulk.partial", { what, done: r.done, failed: r.failed.length, error: r.failed[0].error }));
      else toast.success(t.plural("bulk.done", r.done, { what }));
      setSelected(new Set());
      router.refresh();
    });

  if (items.length === 0) return <p className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">{empty}</p>;

  return (
    <div>
      <div className="mb-2 flex min-h-11 items-center gap-3 px-1 md:min-h-9">
        <Checkbox checked={all ? true : chosen.length ? "indeterminate" : false} onCheckedChange={() => setSelected(all ? new Set() : new Set(ids))} aria-label={t("select.all")} />
        {chosen.length === 0 ? (
          <span className="text-xs text-muted-foreground">{t("pageCount", { count: items.length })}</span>
        ) : (
          <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label={t("toolbar")}>
            <span className="text-sm font-medium">{t.plural("chosen", chosen.length)}</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" disabled={pending}>{t("bulk.assignTo")}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuLabel>{t("bulk.assignTo")}</DropdownMenuLabel>
                {assignees.map((a) => (
                  <DropdownMenuItem key={a.id} onSelect={() => apply({ kind: "assegna", userId: a.id }, t("bulk.assigned"))}>{a.name}</DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => apply({ kind: "assegna", userId: null }, t("bulk.unassigned"))}>{t("bulk.none")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" disabled={pending}>{t("bulk.changeStatus")}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {BULK_STATUSES.map((s) => (
                  <DropdownMenuItem key={s} onSelect={() => apply({ kind: "stato", status: s }, t("bulk.statusChanged"))}>{tl(`tickets.status.${s}`)}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" size="sm" disabled={pending} onClick={() => apply({ kind: "spam" }, t("bulk.spamMarked"))}>{t("bulk.spam")}</Button>
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>{t("bulk.deselect")}</Button>
          </div>
        )}
      </div>
      <ul className="divide-y overflow-hidden rounded-xl border">
        {items.map((r) => {
          const short = slaShort(r.sla, locale);
          return (
            <li key={r.id} className={cn("flex items-start gap-3 px-3 py-3 hover:bg-muted/40", selected.has(r.id) && "bg-muted/60")}>
              <Checkbox className="mt-1" checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} aria-label={t("select.one", { code: r.code })} />
              <Wrap unconfirmed={r.status === "da_confermare"} title={t("row.unconfirmed")} href={`/assistenza/${r.code}`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="font-mono">{r.code}</span>
                  <StatusChip status={r.status} className="text-foreground" locale={locale} />
                  <PriorityChip priority={r.priority} className="text-foreground" locale={locale} />
                  {r.blocking && <span className="font-medium text-destructive">{t("row.blocking")}</span>}
                  {r.needsReply && <span className="font-medium text-foreground">{t("row.needsReply")}</span>}
                </div>
                <p className="mt-1 truncate text-sm font-medium">{r.subject}</p>
                {r.aiSummary && <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{r.aiSummary}</p>}
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="truncate">{r.customerName ?? r.requesterName}</span>
                  <span>{tl(`tickets.category.${r.category}`)}</span>
                  <span>{r.assigneeName ?? t("row.unassigned")}</span>
                  <span>{ago(r.updatedAt, now, locale)}</span>
                  {short && <span className={cn("tabular-nums", slaTone(r.sla.state))}>{short}</span>}
                </div>
              </Wrap>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The row's link; an unconfirmed request (double opt-in) is shown but cannot be opened by staff. */
function Wrap({ unconfirmed, title, href, children }: { unconfirmed: boolean; title: string; href: string; children: React.ReactNode }) {
  if (unconfirmed) return <div className="min-w-0 flex-1" title={title}>{children}</div>;
  return (
    <Link href={href} className="min-w-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </Link>
  );
}
