import { eq } from "drizzle-orm";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { RenewButton } from "@/components/service/renew-button";
import { AgentEditNotice } from "@/components/service/agent-edit-notice";
import { AddServiceButton } from "@/components/service/service-form-dialog";
import { ServiceRowActions } from "@/components/service/service-row-actions";
import { type ServiceFormData, type ServiceFormOptions } from "@/components/service/types";
import { Badge } from "@/components/ui/badge";
import { getDb } from "@/db/client";
import { domainName } from "@/db/schema";
import {
  annualCents,
  BILLING_PERIODS,
  daysUntil,
  nextRenewalKey,
  PERIOD_MONTHS,
  SERVICE_KINDS,
} from "@/domain/billing-period";
import { romeDateKey } from "@/domain/rome-time";
import { getFormat, getT } from "@/i18n/server";
import type { Translator } from "@/i18n/translate";
import common from "@/i18n/messages/common";
import customersCards from "@/i18n/messages/customers-cards";
import labels from "@/i18n/messages/labels";
import servicesExtra from "@/i18n/messages/services-extra";
import { serviceLeadDays, serviceState, type ServiceState } from "@/domain/service-state";
import { formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import { customerServicesSummary, unpaidServiceIds, type Service } from "@/server/services";
import { getSettings } from "@/server/settings";

type CardT = Translator<typeof customersCards.it>;
type Fmt = Awaited<ReturnType<typeof getFormat>>;

/** Renewal date with a colour: overdue red, within 30 days amber, else plain. */
function DueBadge({ dueKey, todayKey, cancelled, t, fmt }: { dueKey: string | null; todayKey: string; cancelled?: boolean; t: CardT; fmt: Fmt }) {
  if (!dueKey) return <span className="text-muted-foreground">{t("services.dueUnknown")}</span>;
  const days = daysUntil(todayKey, dueKey);
  const tone = cancelled
    ? "text-muted-foreground"
    : days < 0
      ? "border-red-600/40 bg-red-500/10 text-red-700 dark:text-red-400"
      : days <= 30
        ? "border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-400"
        : "";
  const hint = cancelled
    ? ""
    : days < 0
      ? t.plural("services.overdue", -days)
      : days === 0
        ? t("services.dueToday")
        : days <= 30
          ? t.plural("services.dueIn", days)
          : "";
  return (
    <Badge variant="outline" className={cn("whitespace-nowrap", tone)}>
      {fmt.date(dueKey)}
      {hint}
    </Badge>
  );
}

const STATE_TONES: Record<ServiceState, string> = {
  attivo: "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  in_scadenza: "border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-400",
  scaduto: "border-red-600/40 bg-red-500/10 text-red-700 dark:text-red-400",
  da_incassare: "border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-400",
  cessato: "text-muted-foreground",
};

function StateBadge({ state, tx }: { state: ServiceState; tx: Translator<typeof servicesExtra.it> }) {
  return (
    <Badge variant="outline" className={cn("whitespace-nowrap", STATE_TONES[state])}>
      {tx(`state.${state}`)}
    </Badge>
  );
}

/** Main services with their add-ons right after them; add-ons whose main one is not listed stay on top level. */
function withAddons(list: Service[]): { s: Service; addon: boolean }[] {
  const ids = new Set(list.map((s) => s.id));
  const nested = (s: Service) => !!s.parentServiceId && ids.has(s.parentServiceId);
  return list
    .filter((s) => !nested(s))
    .flatMap((s) => [
      { s, addon: !!s.parentServiceId },
      ...list.filter((c) => c.parentServiceId === s.id).map((c) => ({ s: c, addon: true })),
    ]);
}

const toForm = (s: Service, children: Service[]): ServiceFormData => ({
  parentServiceId: s.parentServiceId,
  paymentMethod: s.paymentMethod,
  reminderDays: s.reminderDays,
  childCount: children.length,
  activeChildCount: children.filter((c) => !c.cancelledAt).length,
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
  const t = await getT(customersCards);
  const tl = await getT(labels);
  const tc = await getT(common);
  const fmt = await getFormat();
  const tx = await getT(servicesExtra);
  const db = getDb();
  const sum = customerServicesSummary(db, customerId);
  const todayKey = romeDateKey(new Date());
  const { renewals } = getSettings(db);
  const unpaid = unpaidServiceIds(db, customerId);
  const domainNames = new Map(sum.domains.map((d) => [d.id, d.name]));
  const options: ServiceFormOptions = {
    kinds: SERVICE_KINDS.map((k) => ({ value: k, label: tl(`services.kind.${k}`) })),
    periods: BILLING_PERIODS.map((p) => ({ value: p, label: tl(`services.period.${p}`), months: PERIOD_MONTHS[p] })),
    // every domain of the customer (also the ones not managed by us), for the "linked domain" choice
    domains: db.select({ id: domainName.id, name: domainName.name }).from(domainName).where(eq(domainName.customerId, customerId)).all(),
    parents: sum.services
      .filter((s) => !s.parentServiceId)
      .map((s) => ({ id: s.id, description: s.description, nextRenewalAt: s.nextRenewalAt, paymentMethod: s.paymentMethod, cancelled: !!s.cancelledAt })),
    defaultLeadDays: Object.fromEntries(BILLING_PERIODS.map((p) => [p, serviceLeadDays({ period: p, reminderDays: null }, renewals)])),
  };
  const nameOf = (id: string | null) => (id ? (domainNames.get(id) ?? options.domains.find((d) => d.id === id)?.name ?? null) : null);

  const active = sum.services.filter((s) => !s.cancelledAt);
  const cancelled = sum.services.filter((s) => s.cancelledAt);
  const empty = active.length === 0 && sum.domains.length === 0;

  const serviceRow = ({ s, addon }: { s: Service; addon: boolean }) => {
    const isCancelled = !!s.cancelledAt;
    const domain = nameOf(s.domainId);
    return {
      s,
      addon,
      state: serviceState(s, unpaid.has(s.id), renewals, todayKey),
      isCancelled,
      kind: tl(`services.kind.${s.kind}`),
      domain,
      small: [
        s.paymentMethod ? tx("card.paymentBy", { method: tx(`method.${s.paymentMethod}`) }) : null,
        s.provider,
        s.costCents != null ? t("services.cost", { cost: fmt.euro(s.costCents) }) : null,
      ]
        .filter(Boolean)
        .join(" · "),
      actions: (
        <ServiceRowActions
          customerId={customerId}
          service={toForm(s, sum.services.filter((c) => c.parentServiceId === s.id))}
          options={options}
          cancelled={isCancelled}
          renewTo={nextRenewalKey(s.nextRenewalAt, s.period, s.startedAt, s.renewalAnchorDay)}
        />
      ),
    };
  };
  const rows = withAddons(active).map(serviceRow);
  const cancelledRows = withAddons(cancelled).map(serviceRow);
  const domainRenewal = (d: (typeof sum.domains)[number]) =>
    d.dueDate && (
      <RenewButton
        compact
        item={{
          kind: "dominio",
          id: d.id,
          customerId,
          label: t("domains.domain", { name: d.name }),
          from: d.dueDate,
          to: nextRenewalKey(d.dueDate, "annuale"),
          amountCents: d.renewalPriceCents,
          paymentMethod: null,
        }}
      />
    );

  return (
    <section aria-labelledby="servizi-titolo" className="mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="servizi-titolo" className="font-semibold">
          {t("services.title")}
        </h2>
        <AddServiceButton customerId={customerId} options={options} />
      </div>

      <div className="rounded-lg border">
        <div className="border-b px-4 py-3">
          {empty ? (
            <p className="text-sm text-muted-foreground">{t("services.empty")}</p>
          ) : (
            <>
              <p className="text-xl font-semibold tracking-tight">
                {fmt.euro(sum.annualTotalCents)} <span className="text-sm font-normal text-muted-foreground">{t("services.annualSuffix")}</span>
              </p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {sum.marginCents !== null && sum.annualCostCents !== null && (
                  <>
                    {t("services.costSummary", { cost: fmt.euro(sum.annualCostCents), margin: fmt.euro(sum.marginCents) })}
                    {" · "}
                  </>
                )}
                {sum.nextRenewalKey ? t("services.nextRenewal", { date: fmt.date(sum.nextRenewalKey) }) : t("services.noRenewal")}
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
                    <th scope="col" className="px-4 py-2 font-medium">{t("services.columns.service")}</th>
                    <th scope="col" className="px-2 py-2 font-medium">{t("services.columns.period")}</th>
                    <th scope="col" className="px-2 py-2 text-right font-medium">{t("services.columns.price")}</th>
                    <th scope="col" className="px-2 py-2 text-right font-medium">{t("services.columns.yearly")}</th>
                    <th scope="col" className="px-2 py-2 font-medium">{t("services.columns.nextRenewal")}</th>
                    <th scope="col" className="w-12 px-2 py-2"><span className="sr-only">{tc("actions")}</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((r) => (
                    <tr key={r.s.id}>
                      <td className={cn("px-4 py-2.5 align-top", r.addon && "pl-10")}>
                        <p className="font-medium">
                          {r.s.description} {r.addon && <Badge variant="secondary">{tx("card.addon")}</Badge>}
                        </p>
                        <p className="text-xs text-muted-foreground">{[r.kind, r.domain, r.small].filter(Boolean).join(" · ")}</p>
                        {r.s.agentEditedAt && <AgentEditNotice kind="servizio" id={r.s.id} customerId={customerId} />}
                      </td>
                      <td className="px-2 py-2.5 align-top">{tl(`services.period.${r.s.period}`)}</td>
                      <td className="px-2 py-2.5 text-right align-top whitespace-nowrap">{fmt.euro(r.s.priceCents)}</td>
                      <td className="px-2 py-2.5 text-right align-top whitespace-nowrap">{fmt.euro(annualCents(r.s.priceCents, r.s.period))}</td>
                      <td className="px-2 py-2.5 align-top">
                        <div className="flex flex-col items-start gap-1">
                          <DueBadge dueKey={r.s.nextRenewalAt} todayKey={todayKey} t={t} fmt={fmt} />
                          <StateBadge state={r.state} tx={tx} />
                        </div>
                      </td>
                      <td className="px-2 py-1 align-top">{r.actions}</td>
                    </tr>
                  ))}
                  {sum.domains.map((d) => (
                    <tr key={d.id} className="bg-muted/30">
                      <td className="px-4 py-2.5 align-top">
                        <Link href={`/domini/${d.id}`} className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline">
                          {t("domains.domain", { name: d.name })}
                          <ExternalLink className="size-3 text-muted-foreground" aria-hidden />
                        </Link>
                        <p className="text-xs text-muted-foreground">{t("services.managedRenewal")}</p>
                        {d.agentEdited && <AgentEditNotice kind="dominio" id={d.id} customerId={customerId} />}
                      </td>
                      <td className="px-2 py-2.5 align-top">{t("services.yearly")}</td>
                      <td className="px-2 py-2.5 text-right align-top whitespace-nowrap">{d.renewalPriceCents != null ? fmt.euro(d.renewalPriceCents) : "—"}</td>
                      <td className="px-2 py-2.5 text-right align-top whitespace-nowrap">{d.renewalPriceCents != null ? fmt.euro(d.renewalPriceCents) : "—"}</td>
                      <td className="px-2 py-2.5 align-top"><DueBadge dueKey={d.dueDate} todayKey={todayKey} t={t} fmt={fmt} /></td>
                      <td className="px-2 py-1 align-top">{domainRenewal(d)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* mobile: one card per item */}
            <ul className="divide-y md:hidden">
              {rows.map((r) => (
                <li key={r.s.id} className={cn("flex items-start gap-2 px-4 py-3", r.addon && "pl-9")}>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-medium break-words">
                      {r.s.description} {r.addon && <Badge variant="secondary">{tx("card.addon")}</Badge>}
                    </p>
                    <p className="text-xs text-muted-foreground">{[r.kind, r.domain, r.small].filter(Boolean).join(" · ")}</p>
                    {r.s.agentEditedAt && <AgentEditNotice kind="servizio" id={r.s.id} customerId={customerId} />}
                    <p className="text-sm">
                      {fmt.euro(r.s.priceCents)} · {tl(`services.period.${r.s.period}`).toLowerCase()}{" "}
                      <span className="text-muted-foreground">{t("services.perYear", { annual: fmt.euro(annualCents(r.s.priceCents, r.s.period)) })}</span>
                    </p>
                    <div className="flex flex-wrap gap-1">
                      <DueBadge dueKey={r.s.nextRenewalAt} todayKey={todayKey} t={t} fmt={fmt} />
                      <StateBadge state={r.state} tx={tx} />
                    </div>
                  </div>
                  {r.actions}
                </li>
              ))}
              {sum.domains.map((d) => (
                <li key={d.id} className="flex items-start gap-2 bg-muted/30 px-4 py-3">
                  <div className="min-w-0 flex-1 space-y-1">
                  <Link href={`/domini/${d.id}`} className="inline-flex min-h-11 items-center gap-1 font-medium underline-offset-4 hover:underline">
                    {t("domains.domain", { name: d.name })}
                    <ExternalLink className="size-3 text-muted-foreground" aria-hidden />
                  </Link>
                  <p className="text-sm">
                    {d.renewalPriceCents != null ? t("domains.yearlyPrice", { price: fmt.euro(d.renewalPriceCents) }) : t("domains.renewalMissing")}
                  </p>
                  <DueBadge dueKey={d.dueDate} todayKey={todayKey} t={t} fmt={fmt} />
                  </div>
                  {d.agentEdited && <AgentEditNotice kind="dominio" id={d.id} customerId={customerId} />}
                  {domainRenewal(d)}
                </li>
              ))}
            </ul>
          </>
        )}

        {cancelledRows.length > 0 && (
          <details className="border-t">
            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm text-muted-foreground md:min-h-9">
              {t("services.showCancelled", { count: cancelledRows.length })}
            </summary>
            <ul className="divide-y border-t">
              {cancelledRows.map((r) => (
                <li key={r.s.id} className={cn("flex items-start gap-2 px-4 py-3 text-muted-foreground", r.addon && "pl-9")}>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="font-medium break-words">
                      {r.s.description} <Badge variant="secondary">{t("services.cancelled")}</Badge>
                    </p>
                    <p className="text-xs">
                      {[r.kind, r.domain, `${fmt.euro(r.s.priceCents)} · ${tl(`services.period.${r.s.period}`).toLowerCase()}`].filter(Boolean).join(" · ")}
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
