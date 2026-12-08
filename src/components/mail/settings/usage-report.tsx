import { SettingsCard } from "@/components/settings/section";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AI_RUN_KIND_LABELS } from "@/domain/mail/types";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { BudgetState, UsageReport, UsageTotals } from "@/server/ai/usage";
import { budgetPercent, formatInt, formatUsd } from "./logic";

export function BudgetBar({ budget }: { budget: BudgetState }) {
  const percent = budgetPercent(budget.spent, budget.budget);
  const text = `${formatUsd(budget.spent)} spesi su ${formatUsd(budget.budget)} questo mese`;
  return (
    <div className="space-y-1.5">
      <p className="text-sm">{text}</p>
      <div role="meter" aria-label="Budget mensile usato" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} aria-valuetext={text} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", budget.exceeded ? "bg-destructive" : "bg-foreground/70")} style={{ width: `${percent}%` }} />
      </div>
      {budget.exceeded && (
        <p className="text-sm text-destructive">Budget raggiunto: smistamento e bozze automatiche sono fermi fino al mese prossimo.</p>
      )}
    </div>
  );
}

function Totals({ caption, rows }: { caption: string; rows: ({ label: string; key: string } & UsageTotals)[] }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1 text-sm font-semibold">{caption}</h3>
      <ul className="divide-y text-sm">
        {rows.map((r) => (
          <li key={r.key} className="flex items-baseline justify-between gap-3 py-1.5">
            <span className="min-w-0 break-words">
              {r.label}
              <span className="block text-xs text-muted-foreground">
                {formatInt(r.runs)} {r.runs === 1 ? "richiesta" : "richieste"} · {formatInt(r.tokens)} token
              </span>
            </span>
            <span className="shrink-0 tabular-nums">{formatUsd(r.costUsd)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function UsageCard({ report, monthLabel, action }: { report: UsageReport; monthLabel: string; action: React.ReactNode }) {
  return (
    <SettingsCard id="costi" title="Costi" description={`${monthLabel}: ${formatUsd(report.total.costUsd)} per ${formatInt(report.total.runs)} richieste.`} action={action}>
      {report.total.runs === 0 ? (
        <p className="text-sm text-muted-foreground">Nessuna richiesta ai modelli in questo periodo.</p>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-6 md:grid-cols-3">
            <Totals caption="Per casella" rows={report.byAccount.map((r) => ({ ...r, key: r.accountId ?? "-", label: r.name ?? "Senza casella" }))} />
            <Totals caption="Per attività" rows={report.byKind.map((r) => ({ ...r, key: r.kind, label: AI_RUN_KIND_LABELS[r.kind] }))} />
            <Totals caption="Per modello" rows={report.byModel.map((r) => ({ ...r, key: r.model, label: r.model }))} />
          </div>
          <div className="min-w-0">
            <h3 className="mb-1 text-sm font-semibold">Ultime richieste</h3>
            <div className="overflow-x-auto" role="region" aria-label="Ultime richieste ai modelli" tabIndex={0}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Quando</TableHead>
                    <TableHead>Attività</TableHead>
                    <TableHead>Casella</TableHead>
                    <TableHead>Modello</TableHead>
                    <TableHead>Esito</TableHead>
                    <TableHead className="text-right">Costo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.lastRuns.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-nowrap tabular-nums">{formatDateTime(r.createdAt)}</TableCell>
                      <TableCell>{AI_RUN_KIND_LABELS[r.kind]}</TableCell>
                      <TableCell>{r.accountName ?? "—"}</TableCell>
                      <TableCell className="font-mono text-xs">{r.model}</TableCell>
                      <TableCell className={r.status === "ok" ? undefined : "max-w-64 whitespace-normal text-destructive"}>
                        {r.status === "ok" ? "Riuscita" : (r.error ?? "Non riuscita")}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatUsd(r.costUsd)}</TableCell>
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
