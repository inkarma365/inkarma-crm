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
import { SUBSCRIPTION_STATUSES, type SubscriptionStatus } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import messages from "@/i18n/messages/mailset-subs";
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

const HEADERS = ["sender", "counts", "read", "last", "method", "status"] as const;

export function SubscriptionsView({ rows, accounts, now }: { rows: SubscriptionRow[]; accounts: RowAccount[]; now: number }) {
  const t = useT(messages);
  const tl = useT(labels);
  const locale = useLocale();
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
        const result = await action(row).catch(() => ({ ok: false as const, error: t("view.offline") }));
        const note = result.ok ? noteOf(result as T) : { text: result.error, error: true };
        if (!result.ok || note?.error) failed++;
        setNotes((n) => {
          const next = { ...n };
          if (note) next[id] = note;
          else delete next[id];
          return next;
        });
        setBusy((s) => toggle(s, id, false));
        setAnnouncement(`${row.name}: ${note?.text ?? t("view.done")}`);
      }
      if (targets.length > 1) {
        setAnnouncement(
          failed
            ? t("view.finishedFailed", { failed, total: targets.length })
            : t.plural("view.finished", targets.length),
        );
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
        if (result.cleanup && cleanup) return { text: cleanupMessage(cleanup, result.cleanup, locale), error: result.cleanup.failed > 0 };
        return null;
      },
    );
  }

  const ask = (targets: SubscriptionRow[], cleanup?: Cleanup) => setPending({ plan: unsubscribePlan(targets, locale), cleanup });

  const block = (targets: SubscriptionRow[]) =>
    perRow(targets, (r) => blockSenderAction({ accountId: r.accountId, key: r.key }), () => null);
  const keep = (targets: SubscriptionRow[]) =>
    perRow(targets, (r) => keepSubscriptionAction({ accountId: r.accountId, key: r.key }), () => null);

  const handlers: RowHandlers = {
    unsubscribe(row, cleanup) {
      // a single one-click with nothing to move goes straight away
      if (!cleanup && row.method === "one_click") runUnsubscribe({ plan: unsubscribePlan([row], locale) });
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
        <p className="max-w-2xl text-lg font-medium text-balance">{headline(summary, locale)}</p>
        {summary.suggested > 0 && (
          <Button type="button" className="h-11 md:h-9" onClick={review}>
            {t("view.review", { number: summary.suggested })}
          </Button>
        )}
      </div>

      <div role="group" aria-label={t("view.filters")} className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {accounts.length > 1 && (
          <NativeSelect aria-label={t("view.filterAccount")} className="w-auto max-w-full" value={filters.accountId} onChange={(e) => changeFilters({ accountId: e.target.value })}>
            <option value="">{t("view.allAccounts")}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </NativeSelect>
        )}
        <NativeSelect aria-label={t("view.filterStatus")} className="w-auto max-w-full" value={filters.status} onChange={(e) => changeFilters({ status: e.target.value as SubscriptionStatus | "" })}>
          <option value="">{t("view.allStatuses")}</option>
          {SUBSCRIPTION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {tl(`mail.subscription.${s}`)}
            </option>
          ))}
        </NativeSelect>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm md:min-h-9">
          <Checkbox checked={filters.suggestedOnly} onCheckedChange={(v) => changeFilters({ suggestedOnly: v === true })} />
          {t("view.suggestedOnly")}
        </label>
      </div>

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {chosen.length > 0 && (
        <div role="group" aria-label={t("view.bulk")} className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-xl border bg-background/95 p-2 pl-4 shadow-lg backdrop-blur">
          <p className="mr-auto text-sm font-medium">{t.plural("view.selected", chosen.length)}</p>
          <Button type="button" className="h-11 md:h-8" disabled={busy.size > 0} onClick={() => ask(chosen)}>
            {t("view.unsubscribe")}
          </Button>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={busy.size > 0} onClick={() => ask(chosen, "archive")}>
            {t("view.andArchive")}
          </Button>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={busy.size > 0} onClick={() => ask(chosen, "trash")}>
            {t("view.andTrash")}
          </Button>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={busy.size > 0} onClick={() => block(chosen)}>
            {t("view.block")}
          </Button>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={busy.size > 0} onClick={() => keep(chosen)}>
            {t("view.keep")}
          </Button>
          <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={() => setSelected(new Set())}>
            {t("view.clear")}
          </Button>
        </div>
      )}

      {shown.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{rows.length === 0 ? t("view.emptyTitle") : t("view.noMatchTitle")}</EmptyTitle>
            <EmptyDescription>
              {rows.length === 0 ? t("view.emptyDescription") : t("view.noMatchDescription")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="@container">
          <div className="rounded-xl border bg-card">
            <table role="table" aria-label={t("view.table")} className="block w-full @4xl:table">
              <thead role="rowgroup" className="block border-b @4xl:table-header-group">
                <tr role="row" className="flex items-center gap-3 p-3 @4xl:table-row @4xl:p-0">
                  <th role="columnheader" scope="col" className="block text-left @4xl:table-cell @4xl:px-2 @4xl:py-2">
                    <Checkbox
                      checked={allSelected ? true : chosen.length > 0 ? "indeterminate" : false}
                      onCheckedChange={(v) => setSelected(v === true ? new Set(shown.map(rowId)) : new Set())}
                      aria-label={t("view.selectAll")}
                    />
                  </th>
                  <th aria-hidden className="text-sm font-medium text-muted-foreground @4xl:hidden">
                    {t("view.selectAll")}
                  </th>
                  {HEADERS.map((h) => (
                    <th key={h} role="columnheader" scope="col" className="text-left text-xs font-medium text-muted-foreground @max-4xl:sr-only @4xl:table-cell @4xl:px-2 @4xl:py-2">
                      {t(`column.${h}`)}
                    </th>
                  ))}
                  <th role="columnheader" scope="col" className="@max-4xl:sr-only @4xl:table-cell">
                    <span className="sr-only">{t("view.actions")}</span>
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
