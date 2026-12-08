import { eq } from "drizzle-orm";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { AgentEditNotice } from "@/components/service/agent-edit-notice";
import { AddServiceButton } from "@/components/service/service-form-dialog";
import { ServiceRowActions } from "@/components/service/service-row-actions";
import { formatKey, type ServiceFormData, type ServiceFormOptions } from "@/components/service/types";
import { Badge } from "@/components/ui/badge";
import { getDb } from "@/db/client";
import { domainName } from "@/db/schema";
import {
  annualCents,
  BILLING_PERIODS,
  daysUntil,
  nextRenewalKey,
  PERIOD_LABELS,
  PERIOD_MONTHS,
  SERVICE_KIND_LABELS,
  SERVICE_KINDS,
} from "@/domain/billing-period";
import { romeDateKey } from "@/domain/rome-time";
import { formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import { customerServicesSummary, type Service } from "@/server/services";

/** Renewal date with a colour: overdue red, within 30 days amber, else plain. */
function DueBadge({ dueKey, todayKey, cancelled }: { dueKey: string | null; todayKey: string; cancelled?: boolean }) {
  if (!dueKey) return <span className="text-muted-foreground">Scadenza non nota</span>;
  const days = daysUntil(todayKey, dueKey);
  const tone = cancelled
    ? "text-muted-foreground"
    : days < 0
      ? "border-red-600/40 bg-red-500/10 text-red-700 dark:text-red-400"
      : days <= 30
        ? "border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-400"
        : "";
  const hint = cancelled ? "" : days < 0 ? ` · scaduto da ${-days} ${-days === 1 ? "giorno" : "giorni"}` : days === 0 ? " · oggi" : days <= 30 ? ` · tra ${days} ${days === 1 ? "giorno" : "giorni"}` : "";
  return (
    <Badge variant="outline" className={cn("whitespace-nowrap", tone)}>
      {formatKey(dueKey)}
      {hint}
    </Badge>
  );
}

const toForm = (s: Service): ServiceFormData => ({
  id: s.id,
  kind: s.kind,
  description: s.description,
  domainId: s.domainId,
  provider: s.provider,
  priceCents: s.priceCents,
  costCents: s.costCents,
  period: s.period,
  startedAt: s.startedAt,
  nextRenewalAt: s.nextRenewalAt,
  autoRenew: s.autoRenew,
  reminderEnabled: s.reminderEnabled,
  notes: s.notes,
});

/** "Servizi e costi": recurring services and managed-domain renewals of a customer, with the yearly total. */
export async function CustomerServicesCard({ customerId }: { customerId: string }) {
  const db = getDb();
  const sum = customerServicesSummary(db, customerId);
  const todayKey = romeDateKey(new Date());
  const domainNames = new Map(sum.domains.map((d) => [d.id, d.name]));
  const options: ServiceFormOptions = {
    kinds: SERVICE_KINDS.map((k) => ({ value: k, label: SERVICE_KIND_LABELS[k] })),
    periods: BILLING_PERIODS.map((p) => ({ value: p, label: PERIOD_LABELS[p], months: PERIOD_MONTHS[p] })),
    // every domain of the customer (also the ones not managed by us), for the "linked domain" choice
    domains: db.select({ id: domainName.id, name: domainName.name }).from(domainName).where(eq(domainName.customerId, customerId)).all(),
  };
  const nameOf = (id: string | null) => (id ? (domainNames.get(id) ?? options.domains.find((d) => d.id === id)?.name ?? null) : null);

  const active = sum.services.filter((s) => !s.cancelledAt);
  const cancelled = sum.services.filter((s) => s.cancelledAt);
  const empty = active.length === 0 && sum.domains.length === 0;

  const serviceRow = (s: Service) => {
    const isCancelled = !!s.cancelledAt;
    const domain = nameOf(s.domainId);
    return {
      s,
      isCancelled,
      kind: SERVICE_KIND_LABELS[s.kind],
      domain,
      small: [s.provider, s.costCents != null ? `costo ${formatEuro(s.costCents)}` : null].filter(Boolean).join(" · "),
      actions: (
        <ServiceRowActions
          customerId={customerId}
          service={toForm(s)}
          options={options}
          cancelled={isCancelled}
          renewTo={nextRenewalKey(s.nextRenewalAt, s.period, s.startedAt)}
        />
      ),
    };
  };
  const rows = active.map(serviceRow);
  const cancelledRows = cancelled.map(serviceRow);

  return (
    <section aria-labelledby="servizi-titolo" className="mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="servizi-titolo" className="font-semibold">
          Servizi e costi
        </h2>
        <AddServiceButton customerId={customerId} options={options} />
      </div>

      <div className="rounded-lg border">
        <div className="border-b px-4 py-3">
          {empty ? (
            <p className="text-sm text-muted-foreground">Nessun servizio ricorrente. Aggiungi hosting, caselle email o altro per vedere il totale annuo.</p>
          ) : (
            <>
              <p className="text-xl font-semibold tracking-tight">
                {formatEuro(sum.annualTotalCents)} <span className="text-sm font-normal text-muted-foreground">l&apos;anno + IVA</span>
              </p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {sum.marginCents !== null && sum.annualCostCents !== null && (
                  <>
                    Costo per noi {formatEuro(sum.annualCostCents)} l&apos;anno · margine {formatEuro(sum.marginCents)}
                    {" · "}
                  </>
                )}
                {sum.nextRenewalKey ? `prossimo rinnovo il ${formatKey(sum.nextRenewalKey)}` : "nessun rinnovo in programma"}
              </p>
            </>
          )}
        </div>

        {!empty && (
          <>
            {/* desktop: table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th scope="col" className="px-4 py-2 font-medium">Servizio</th>
                    <th scope="col" className="px-2 py-2 font-medium">Periodicità</th>
                    <th scope="col" className="px-2 py-2 text-right font-medium">Prezzo</th>
                    <th scope="col" className="px-2 py-2 text-right font-medium">All&apos;anno</th>
                    <th scope="col" className="px-2 py-2 font-medium">Prossimo rinnovo</th>
                    <th scope="col" className="w-12 px-2 py-2"><span className="sr-only">Azioni</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((r) => (
                    <tr key={r.s.id}>
                      <td className="px-4 py-2.5 align-top">
                        <p className="font-medium">{r.s.description}</p>
                        <p className="text-xs text-muted-foreground">{[r.kind, r.domain, r.small].filter(Boolean).join(" · ")}</p>
                        {r.s.agentEditedAt && <AgentEditNotice kind="servizio" id={r.s.id} customerId={customerId} />}
                      </td>
                      <td className="px-2 py-2.5 align-top">{PERIOD_LABELS[r.s.period]}</td>
                      <td className="px-2 py-2.5 text-right align-top whitespace-nowrap">{formatEuro(r.s.priceCents)}</td>
                      <td className="px-2 py-2.5 text-right align-top whitespace-nowrap">{formatEuro(annualCents(r.s.priceCents, r.s.period))}</td>
                      <td className="px-2 py-2.5 align-top"><DueBadge dueKey={r.s.nextRenewalAt} todayKey={todayKey} /></td>
                      <td className="px-2 py-1 align-top">{r.actions}</td>
                    </tr>
                  ))}
                  {sum.domains.map((d) => (
                    <tr key={d.id} className="bg-muted/30">
                      <td className="px-4 py-2.5 align-top">
                        <Link href={`/domini/${d.id}`} className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline">
                          Dominio {d.name}
                          <ExternalLink className="size-3 text-muted-foreground" aria-hidden />
                        </Link>
                        <p className="text-xs text-muted-foreground">Rinnovo gestito da noi</p>
                        {d.agentEdited && <AgentEditNotice kind="dominio" id={d.id} customerId={customerId} />}
                      </td>
                      <td className="px-2 py-2.5 align-top">Annuale</td>
                      <td className="px-2 py-2.5 text-right align-top whitespace-nowrap">{d.renewalPriceCents != null ? formatEuro(d.renewalPriceCents) : "—"}</td>
                      <td className="px-2 py-2.5 text-right align-top whitespace-nowrap">{d.renewalPriceCents != null ? formatEuro(d.renewalPriceCents) : "—"}</td>
                      <td className="px-2 py-2.5 align-top"><DueBadge dueKey={d.dueDate} todayKey={todayKey} /></td>
                      <td />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* mobile: one card per item */}
            <ul className="divide-y md:hidden">
              {rows.map((r) => (
                <li key={r.s.id} className="flex items-start gap-2 px-4 py-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-medium break-words">{r.s.description}</p>
                    <p className="text-xs text-muted-foreground">{[r.kind, r.domain, r.small].filter(Boolean).join(" · ")}</p>
                    {r.s.agentEditedAt && <AgentEditNotice kind="servizio" id={r.s.id} customerId={customerId} />}
                    <p className="text-sm">
                      {formatEuro(r.s.priceCents)} · {PERIOD_LABELS[r.s.period].toLowerCase()}{" "}
                      <span className="text-muted-foreground">({formatEuro(annualCents(r.s.priceCents, r.s.period))} l&apos;anno)</span>
                    </p>
                    <DueBadge dueKey={r.s.nextRenewalAt} todayKey={todayKey} />
                  </div>
                  {r.actions}
                </li>
              ))}
              {sum.domains.map((d) => (
                <li key={d.id} className="space-y-1 bg-muted/30 px-4 py-3">
                  <Link href={`/domini/${d.id}`} className="inline-flex min-h-11 items-center gap-1 font-medium underline-offset-4 hover:underline">
                    Dominio {d.name}
                    <ExternalLink className="size-3 text-muted-foreground" aria-hidden />
                  </Link>
                  <p className="text-sm">
                    {d.renewalPriceCents != null ? `${formatEuro(d.renewalPriceCents)} · annuale` : "Prezzo di rinnovo non indicato"}
                  </p>
                  <DueBadge dueKey={d.dueDate} todayKey={todayKey} />
                  {d.agentEdited && <AgentEditNotice kind="dominio" id={d.id} customerId={customerId} />}
                </li>
              ))}
            </ul>
          </>
        )}

        {cancelledRows.length > 0 && (
          <details className="border-t">
            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm text-muted-foreground md:min-h-9">
              Mostra cessati ({cancelledRows.length})
            </summary>
            <ul className="divide-y border-t">
              {cancelledRows.map((r) => (
                <li key={r.s.id} className="flex items-start gap-2 px-4 py-3 text-muted-foreground">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="font-medium break-words">
                      {r.s.description} <Badge variant="secondary">Cessato</Badge>
                    </p>
                    <p className="text-xs">
                      {[r.kind, r.domain, `${formatEuro(r.s.priceCents)} · ${PERIOD_LABELS[r.s.period].toLowerCase()}`].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  {r.actions}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}
