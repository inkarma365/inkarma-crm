"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { bulkAction } from "@/app/(app)/assistenza/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TICKET_CATEGORY_LABELS, TICKET_STATUS_LABELS, type TicketCategory, type TicketPriority, type TicketStatus } from "@/domain/tickets/types";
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
      if (r.failed.length) toast.error(`${what}: ${r.done} fatte, ${r.failed.length} no (${r.failed[0].error})`);
      else toast.success(`${what}: ${r.done} ${r.done === 1 ? "richiesta" : "richieste"}`);
      setSelected(new Set());
      router.refresh();
    });

  if (items.length === 0) return <p className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">{empty}</p>;

  return (
    <div>
      <div className="mb-2 flex min-h-11 items-center gap-3 px-1 md:min-h-9">
        <Checkbox checked={all ? true : chosen.length ? "indeterminate" : false} onCheckedChange={() => setSelected(all ? new Set() : new Set(ids))} aria-label="Seleziona tutte le richieste della pagina" />
        {chosen.length === 0 ? (
          <span className="text-xs text-muted-foreground">{items.length} in questa pagina</span>
        ) : (
          <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Azioni sulle richieste scelte">
            <span className="text-sm font-medium">{chosen.length} {chosen.length === 1 ? "scelta" : "scelte"}</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" disabled={pending}>Assegna a</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuLabel>Assegna a</DropdownMenuLabel>
                {assignees.map((a) => (
                  <DropdownMenuItem key={a.id} onSelect={() => apply({ kind: "assegna", userId: a.id }, "Assegnate")}>{a.name}</DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => apply({ kind: "assegna", userId: null }, "Assegnazione tolta")}>Nessuno</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" disabled={pending}>Cambia stato</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {BULK_STATUSES.map((s) => (
                  <DropdownMenuItem key={s} onSelect={() => apply({ kind: "stato", status: s }, "Stato cambiato")}>{TICKET_STATUS_LABELS[s]}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" size="sm" disabled={pending} onClick={() => apply({ kind: "spam" }, "Segnate come spam")}>Spam</Button>
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>Deseleziona</Button>
          </div>
        )}
      </div>
      <ul className="divide-y overflow-hidden rounded-xl border">
        {items.map((t) => {
          const short = slaShort(t.sla);
          return (
            <li key={t.id} className={cn("flex items-start gap-3 px-3 py-3 hover:bg-muted/40", selected.has(t.id) && "bg-muted/60")}>
              <Checkbox className="mt-1" checked={selected.has(t.id)} onCheckedChange={() => toggle(t.id)} aria-label={`Scegli ${t.code}`} />
              <Wrap unconfirmed={t.status === "da_confermare"} href={`/assistenza/${t.code}`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="font-mono">{t.code}</span>
                  <StatusChip status={t.status} className="text-foreground" />
                  <PriorityChip priority={t.priority} className="text-foreground" />
                  {t.blocking && <span className="font-medium text-destructive">Blocca il lavoro</span>}
                  {t.needsReply && <span className="font-medium text-foreground">Da rispondere</span>}
                </div>
                <p className="mt-1 truncate text-sm font-medium">{t.subject}</p>
                {t.aiSummary && <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{t.aiSummary}</p>}
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="truncate">{t.customerName ?? t.requesterName}</span>
                  <span>{TICKET_CATEGORY_LABELS[t.category]}</span>
                  <span>{t.assigneeName ?? "Non assegnata"}</span>
                  <span>{ago(t.updatedAt, now)}</span>
                  {short && <span className={cn("tabular-nums", slaTone(t.sla.state))}>{short}</span>}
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
function Wrap({ unconfirmed, href, children }: { unconfirmed: boolean; href: string; children: React.ReactNode }) {
  if (unconfirmed) return <div className="min-w-0 flex-1" title="In attesa di conferma del cliente">{children}</div>;
  return (
    <Link href={href} className="min-w-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </Link>
  );
}
