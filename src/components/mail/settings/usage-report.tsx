import { SettingsCard } from "@/components/settings/section";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getLocale, getT } from "@/i18n/server";
import labels from "@/i18n/messages/labels";
import messages from "@/i18n/messages/mailset-ai-assistant";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { BudgetState, UsageReport, UsageTotals } from "@/server/ai/usage";
import { budgetPercent, formatInt, formatUsd, groupedCount } from "./logic";

export async function BudgetBar({ budget }: { budget: BudgetState }) {
  const t = await getT(messages);
  const locale = await getLocale();
  const percent = budgetPercent(budget.spent, budget.budget);
  const text = t("budget.spent", { spent: formatUsd(budget.spent, locale), budget: formatUsd(budget.budget, locale) });
  return (
    <div className="space-y-1.5">
      <p className="text-sm">{text}</p>
      <div role="meter" aria-label={t("budget.meter")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} aria-valuetext={text} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", budget.exceeded ? "bg-destructive" : "bg-foreground/70")} style={{ width: `${percent}%` }} />
      </div>
      {budget.exceeded && (
        <p className="text-sm text-destructive">{t("budget.exceeded")}</p>
      )}
    </div>
  );
}

async function Totals({ caption, rows }: { caption: string; rows: ({ label: string; key: string } & UsageTotals)[] }) {
  const t = await getT(messages);
  const locale = await getLocale();
  return (
    <div className="min-w-0">
      <h3 className="mb-1 text-sm font-semibold">{caption}</h3>
      <ul className="divide-y text-sm">
        {rows.map((r) => (
          <li key={r.key} className="flex items-baseline justify-between gap-3 py-1.5">
            <span className="min-w-0 break-words">
              {r.label}
              <span className="block text-xs text-muted-foreground">
                {groupedCount(t.plural("usage.row", r.runs, { tokens: formatInt(r.tokens, locale) }), r.runs, locale)}
              </span>
            </span>
            <span className="shrink-0 tabular-nums">{formatUsd(r.costUsd, locale)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export async function UsageCard({ report, monthLabel, action }: { report: UsageReport; monthLabel: string; action: React.ReactNode }) {
  const t = await getT(messages);
  const tl = await getT(labels);
  const locale = await getLocale();
  const summary = t.plural("usage.summary", report.total.runs, { month: monthLabel, cost: formatUsd(report.total.costUsd, locale) });
  return (
    <SettingsCard id="costi" title={t("usage.title")} description={groupedCount(summary, report.total.runs, locale)} action={action}>
      {report.total.runs === 0 ? (
        <p className="text-sm text-muted-foreground">{t("usage.empty")}</p>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-6 md:grid-cols-3">
            <Totals caption={t("usage.byMailbox")} rows={report.byAccount.map((r) => ({ ...r, key: r.accountId ?? "-", label: r.name ?? t("usage.noMailbox") }))} />
            <Totals caption={t("usage.byActivity")} rows={report.byKind.map((r) => ({ ...r, key: r.kind, label: tl(`mail.aiRunKind.${r.kind}`) }))} />
            <Totals caption={t("usage.byModel")} rows={report.byModel.map((r) => ({ ...r, key: r.model, label: r.model }))} />
          </div>
          <div className="min-w-0">
            <h3 className="mb-1 text-sm font-semibold">{t("usage.latest")}</h3>
            <div className="overflow-x-auto" role="region" aria-label={t("usage.latestRegion")} tabIndex={0}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("usage.when")}</TableHead>
                    <TableHead>{t("usage.activity")}</TableHead>
                    <TableHead>{t("usage.mailbox")}</TableHead>
                    <TableHead>{t("usage.model")}</TableHead>
                    <TableHead>{t("usage.outcome")}</TableHead>
                    <TableHead className="text-right">{t("usage.cost")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.lastRuns.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-nowrap tabular-nums">{formatDateTime(r.createdAt, locale)}</TableCell>
                      <TableCell>{tl(`mail.aiRunKind.${r.kind}`)}</TableCell>
                      <TableCell>{r.accountName ?? "—"}</TableCell>
                      <TableCell className="font-mono text-xs">{r.model}</TableCell>
                      <TableCell className={r.status === "ok" ? undefined : "max-w-64 whitespace-normal text-destructive"}>
                        {r.status === "ok" ? t("usage.succeeded") : (r.error ?? t("usage.failed"))}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatUsd(r.costUsd, locale)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        </div>
      )}
    </SettingsCard>
  );
}
