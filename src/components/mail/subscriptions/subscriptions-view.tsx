"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  blockSenderAction,
  confirmUnsubscribeAction,
  keepSubscriptionAction,
  unsubscribeAction,
} from "@/app/(app)/posta/iscrizioni/actions";
import type { ActionState } from "@/components/mail/settings/logic";
import { NativeSelect } from "@/components/mail/settings/fields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { SUBSCRIPTION_STATUS_LABELS, SUBSCRIPTION_STATUSES, type SubscriptionStatus } from "@/domain/mail/types";
import { ConfirmPlan, type Pending } from "./confirm-plan";
import {
  cleanupMessage,
  filterRows,
  headline,
  NO_FILTERS,
  planned,
  rowId,
  summarize,
  unsubscribePlan,
  type Cleanup,
  type SubscriptionRow,
} from "./logic";
import { SubscriptionTableRow, type RowAccount, type RowHandlers, type RowNote } from "./subscription-row";

const OFFLINE = "Operazione non riuscita. Controlla la connessione e riprova.";
const HEADERS = ["Mittente", "Email 30 g / 90 g", "Lette", "Ultima", "Metodo", "Stato"];

export function SubscriptionsView({ rows, accounts, now }: { rows: SubscriptionRow[]; accounts: RowAccount[]; now: number }) {
  const router = useRouter();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [acted, setActed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState<Record<string, RowNote>>({});
  const [announcement, setAnnouncement] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  // actions run one after the other, whatever was clicked meanwhile
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const shown = filterRows(rows, filters, acted);
  const chosen = shown.filter((r) => selected.has(rowId(r)));
  const summary = summarize(rows, filters.accountId);

  const toggle = (set: Set<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };

  /** Runs one action per row, writing each outcome beside its sender. */
  function perRow<T>(targets: SubscriptionRow[], action: (row: SubscriptionRow) => Promise<ActionState<T>>, noteOf: (result: T) => RowNote | null) {
    if (!targets.length) return;
    const ids = targets.map(rowId);
    setActed((s) => new Set([...s, ...ids]));
    setBusy((s) => new Set([...s, ...ids]));
    queue.current = queue.current.then(async () => {
      let failed = 0;
      for (const row of targets) {
        const id = rowId(row);
        const result = await action(row).catch(() => ({ ok: false as const, error: OFFLINE }));
        const note = result.ok ? noteOf(result as T) : { text: result.error, error: true };
        if (!result.ok || note?.error) failed++;
        setNotes((n) => {
          const next = { ...n };
          if (note) next[id] = note;
          else delete next[id];
          return next;
        });
        setBusy((s) => toggle(s, id, false));
        setAnnouncement(`${row.name}: ${note?.text ?? "fatto"}`);
      }
      if (targets.length > 1) {
        setAnnouncement(failed ? `Finito: ${failed} di ${targets.length} non riusciti` : `Finito: ${targets.length} mittenti`);
      }
      setSelected((s) => new Set([...s].filter((id) => !ids.includes(id))));
      router.refresh();
    });
  }

  function runUnsubscribe({ plan, cleanup }: Pending) {
    setPending(null);
    perRow(
      planned(plan),
      // the method and recipient the person saw: the server refuses if they changed meanwhile
      (row) =>
        unsubscribeAction(
          { accountId: row.accountId, key: row.key },
          { cleanup, method: row.method ?? undefined, mailtoTo: row.method === "mailto" ? row.mailto?.to : undefined },
        ),
      (result) => {
        // the row already says what happened; the note adds the clean-up
        if (result.failed) return { text: result.message, error: true };
        if (result.cleanup && cleanup) return { text: cleanupMessage(cleanup, result.cleanup), error: result.cleanup.failed > 0 };
        return null;
      },
    );
  }

  const ask = (targets: SubscriptionRow[], cleanup?: Cleanup) => setPending({ plan: unsubscribePlan(targets), cleanup });

  const block = (targets: SubscriptionRow[]) =>
    perRow(targets, (r) => blockSenderAction({ accountId: r.accountId, key: r.key }), () => null);
  const keep = (targets: SubscriptionRow[]) =>
    perRow(targets, (r) => keepSubscriptionAction({ accountId: r.accountId, key: r.key }), () => null);

  const handlers: RowHandlers = {
    unsubscribe(row, cleanup) {
      // a single one-click with nothing to move goes straight away
      if (!cleanup && row.method === "one_click") runUnsubscribe({ plan: unsubscribePlan([row]) });
      else ask([row], cleanup);
    },
    openedSite(row) {
      perRow([row], (r) => unsubscribeAction({ accountId: r.accountId, key: r.key }, { method: "link" }), () => null);
    },
    confirm(row, done) {
      perRow([row], (r) => confirmUnsubscribeAction({ accountId: r.accountId, key: r.key }, done), () => null);
    },
    block: (row) => block([row]),
    keep: (row) => keep([row]),
  };

  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const allSelected = shown.length > 0 && chosen.length === shown.length;

  function review() {
    const next = { ...filters, status: "" as const, suggestedOnly: true };
    setFilters(next);
    setSelected(new Set(filterRows(rows, next, new Set()).map(rowId)));
    setActed(new Set());
  }

  const changeFilters = (patch: Partial<typeof filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setActed(new Set());
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-lg font-medium text-balance">{headline(summary)}</p>
        {summary.suggested > 0 && (
          <Button type="button" className="h-11 md:h-9" onClick={review}>
            Rivedi le {summary.suggested}
          </Button>
        )}
      </div>

      <div role="group" aria-label="Filtri" className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {accounts.length > 1 && (
          <NativeSelect aria-label="Filtra per casella" className="w-auto max-w-full" value={filters.accountId} onChange={(e) => changeFilters({ accountId: e.target.value })}>
            <option value="">Tutte le caselle</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </NativeSelect>
        )}
        <NativeSelect aria-label="Filtra per stato" className="w-auto max-w-full" value={filters.status} onChange={(e) => changeFilters({ status: e.target.value as SubscriptionStatus | "" })}>
          <option value="">Tutti gli stati</option>
          {SUBSCRIPTION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {SUBSCRIPTION_STATUS_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm md:min-h-9">
          <Checkbox checked={filters.suggestedOnly} onCheckedChange={(v) => changeFilters({ suggestedOnly: v === true })} />
          Solo suggeriti
        </label>
      </div>

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {chosen.length > 0 && (
        <div role="group" aria-label="Azioni sui selezionati" className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-xl border bg-background/95 p-2 pl-4 shadow-lg backdrop-blur">
          <p className="mr-auto text-sm font-medium">{chosen.length === 1 ? "1 selezionato" : `${chosen.length} selezionati`}</p>
          <Button type="button" className="h-11 md:h-8" disabled={busy.size > 0} onClick={() => ask(chosen)}>
            Disiscrivi
          </Button>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={busy.size > 0} onClick={() => ask(chosen, "archive")}>
            e archivia tutte
          </Button>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={busy.size > 0} onClick={() => ask(chosen, "trash")}>
            e elimina tutte
          </Button>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={busy.size > 0} onClick={() => block(chosen)}>
            Blocca
          </Button>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={busy.size > 0} onClick={() => keep(chosen)}>
            Tieni
          </Button>
          <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={() => setSelected(new Set())}>
            Annulla selezione
          </Button>
        </div>
      )}

      {shown.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{rows.length === 0 ? "Nessuna iscrizione trovata" : "Nessun mittente con questi filtri"}</EmptyTitle>
            <EmptyDescription>
              {rows.length === 0
                ? "Le newsletter e le liste compaiono qui dopo la sincronizzazione."
                : "Cambia i filtri per vedere gli altri."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="@container">
          <div className="rounded-xl border bg-card">
            <table role="table" aria-label="Iscrizioni" className="block w-full @4xl:table">
              <thead role="rowgroup" className="block border-b @4xl:table-header-group">
                <tr role="row" className="flex items-center gap-3 p-3 @4xl:table-row @4xl:p-0">
                  <th role="columnheader" scope="col" className="block text-left @4xl:table-cell @4xl:px-2 @4xl:py-2">
                    <Checkbox
                      checked={allSelected ? true : chosen.length > 0 ? "indeterminate" : false}
                      onCheckedChange={(v) => setSelected(v === true ? new Set(shown.map(rowId)) : new Set())}
                      aria-label="Seleziona tutti"
                    />
                  </th>
                  <th aria-hidden className="text-sm font-medium text-muted-foreground @4xl:hidden">
                    Seleziona tutti
                  </th>
                  {HEADERS.map((h) => (
                    <th key={h} role="columnheader" scope="col" className="text-left text-xs font-medium text-muted-foreground @max-4xl:sr-only @4xl:table-cell @4xl:px-2 @4xl:py-2">
                      {h}
                    </th>
                  ))}
                  <th role="columnheader" scope="col" className="@max-4xl:sr-only @4xl:table-cell">
                    <span className="sr-only">Azioni</span>
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup" className="block @4xl:table-row-group">
                {shown.map((row) => {
                  const id = rowId(row);
                  return (
                    <SubscriptionTableRow
                      key={id}
                      row={row}
                      account={accountById.get(row.accountId)}
                      selected={selected.has(id)}
                      onSelect={(on) => setSelected((s) => toggle(s, id, on))}
                      busy={busy.has(id)}
                      note={notes[id]}
                      now={new Date(now)}
                      handlers={handlers}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmPlan pending={pending} onCancel={() => setPending(null)} onConfirm={runUnsubscribe} />
    </div>
  );
}
