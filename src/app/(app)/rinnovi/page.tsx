import { AlertTriangle, BellOff, CalendarCheck, MailX, Send } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { MarkPaidButton } from "@/components/service/mark-paid-button";
import { AgentEditNotice } from "@/components/service/agent-edit-notice";
import { RenewButton } from "@/components/service/renew-button";
import { formatKey, monthLabel } from "@/components/service/types";
import { PageHeader } from "@/components/shell/page-header";
import { getDb } from "@/db/client";
import { daysUntil, nextRenewalKey } from "@/domain/billing-period";
import { romeDateKey } from "@/domain/rome-time";
import { getLocale, getT } from "@/i18n/server";
import calendarRenewals from "@/i18n/messages/calendar-renewals";
import labels from "@/i18n/messages/labels";
import servicesExtra from "@/i18n/messages/services-extra";
import { formatDate, formatEuro } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { listUnpaidRenewals, renewalsOverview, type RenewalRow, type UnpaidRenewal } from "@/server/services";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(calendarRenewals))("pageTitle") };
}

const RANGES = [30, 60, 90, 365] as const;

function Kpi({ label, value, hint, warn }: { label: string; value: string; hint?: string; warn?: boolean }) {
  return (
    <div className={cn("rounded-lg border px-4 py-3", warn && "border-amber-600/40 bg-amber-500/5")}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-xl font-semibold tracking-tight">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

async function Flags({ r, late }: { r: RenewalRow; late: boolean }) {
  const t = await getT(calendarRenewals);
  const tx = await getT(servicesExtra);
  const locale = await getLocale();
  const flag = "inline-flex items-center gap-1 text-xs";
  // a negative stage is an overdue reminder («sollecito»)
  const overdueReminder = !!r.reminder && r.reminder.leadDays < 0;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      {late && r.kind === "servizio" && <span className={cn(flag, "font-medium text-red-700 dark:text-red-400")}>{tx("renewals.overdueUnpaid")}</span>}
      {r.agentEdited && <AgentEditNotice kind={r.kind} id={r.id} customerId={r.customerId} />}
      {!r.reminderEnabled && (
        <span className={cn(flag, "text-muted-foreground")}>
          <BellOff className="size-3" aria-hidden /> {t("flag.reminderOff")}
        </span>
      )}
      {!r.customerEmail && (
        <span className={cn(flag, "font-medium text-amber-800 dark:text-amber-400")}>
          <MailX className="size-3" aria-hidden /> {t("flag.noEmail")}
        </span>
      )}
      {r.reminder?.status === "inviata" && r.reminder.at && (
        <span className={cn(flag, "text-muted-foreground")}>
          <Send className="size-3" aria-hidden />{" "}
          {overdueReminder ? tx("renewals.overdueSent", { date: formatDate(r.reminder.at, locale) }) : t("flag.sent", { date: formatDate(r.reminder.at, locale) })}
        </span>
      )}
      {r.reminder?.status === "errore" && (
        <span className={cn(flag, "text-destructive")}>
          <AlertTriangle className="size-3" aria-hidden /> {overdueReminder ? tx("renewals.overdueFailed") : t("flag.failed")}
        </span>
      )}
    </span>
  );
}

async function Row({ r, todayKey }: { r: RenewalRow; todayKey: string }) {
  const t = await getT(calendarRenewals);
  const tl = await getT(labels);
  const tx = await getT(servicesExtra);
  const locale = await getLocale();
  const days = daysUntil(todayKey, r.dueDate);
  const late = days < 0;
  return (
    <li className="grid gap-x-4 gap-y-1 px-4 py-3 md:grid-cols-[7rem_1fr_auto_auto] md:items-center">
      <p className={cn("text-sm font-medium whitespace-nowrap", late && "text-red-700 dark:text-red-400")}>
        {formatKey(r.dueDate, locale)}
        {late && <span className="block text-xs font-normal">{t.plural("row.overdue", -days)}</span>}
      </p>
      <div className="min-w-0 space-y-0.5">
        <p className="break-words">
          <Link href={`/clienti/${r.customerId}`} className="font-medium underline-offset-4 hover:underline">
            {r.customerLabel}
          </Link>
          <span className="text-muted-foreground"> · </span>
          {r.kind === "dominio" ? (
            <Link href={`/domini/${r.id}`} className="underline-offset-4 hover:underline">
              {r.label}
            </Link>
          ) : (
            r.label
          )}
          {r.parentDescription && <span className="text-sm text-muted-foreground">{tx("renewals.addonOf", { parent: r.parentDescription })}</span>}
        </p>
        <Flags r={r} late={late} />
      </div>
      <p className="text-sm whitespace-nowrap md:text-right">
        {r.amountCents != null ? <span className="font-medium">{formatEuro(r.amountCents, locale)}</span> : <span className="text-muted-foreground">{t("row.noAmount")}</span>}
        <span className="text-muted-foreground"> · {tl(`services.period.${r.period}` as const).toLowerCase()}</span>
      </p>
      <div className="md:w-44 md:text-right">
        <RenewButton
          item={{
            kind: r.kind,
            id: r.id,
            customerId: r.customerId,
            label: r.label,
            from: r.dueDate,
            to: r.renewTo ?? nextRenewalKey(r.dueDate, r.period),
            amountCents: r.amountCents,
            paymentMethod: r.paymentMethod,
          }}
        />
      </div>
    </li>
  );
}

/** Renewals recorded as «da incassare», whatever the period filter. */
async function Unpaid({ items }: { items: UnpaidRenewal[] }) {
  const tx = await getT(servicesExtra);
  const locale = await getLocale();
  const total = items.reduce((n, i) => n + (i.amountCents ?? 0), 0);
  return (
    <section id="da-incassare" aria-labelledby="da-incassare-titolo" className="mb-6 scroll-mt-20">
      <h2 id="da-incassare-titolo" className="mb-2 font-semibold">
        {tx("renewals.toCollect")}{" "}
        <span className="font-normal text-muted-foreground">
          · {tx.plural("renewals.entries", items.length)} · {formatEuro(total, locale)}
        </span>
      </h2>
      <ul className="divide-y rounded-lg border border-amber-600/40 bg-amber-500/5">
        {items.map((i) => (
          <li key={i.id} className="grid gap-x-4 gap-y-1 px-4 py-3 md:grid-cols-[7rem_1fr_auto_auto] md:items-center">
            <p className="text-sm font-medium whitespace-nowrap">
              {formatDate(i.at, locale)}
              <span className="block text-xs font-normal text-muted-foreground">{tx("renewals.renewed")}</span>
            </p>
            <div className="min-w-0 space-y-0.5">
              <p className="break-words">
                <Link href={`/clienti/${i.customerId}`} className="font-medium underline-offset-4 hover:underline">
                  {i.customerLabel}
                </Link>
                <span className="text-muted-foreground"> · </span>
                {i.label}
              </p>
              <p className="text-xs break-words text-muted-foreground">
                {[tx("renewals.until", { date: formatKey(i.toDate, locale) }), i.paymentMethod ? tx(`method.${i.paymentMethod}`) : null, i.paymentNote].filter(Boolean).join(" · ")}
              </p>
            </div>
            <p className="text-sm whitespace-nowrap md:text-right">
              {i.amountCents != null ? <span className="font-medium">{formatEuro(i.amountCents, locale)}</span> : <span className="text-muted-foreground">{tx("renewals.noAmount")}</span>}
            </p>
            <div className="md:w-44 md:text-right">
              <MarkPaidButton logId={i.id} customerId={i.customerId} label={i.label} paymentMethod={i.paymentMethod} paymentNote={i.paymentNote} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What expires and how much comes in: overdue items first, then the next N days grouped by month. */
export default async function RinnoviPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUser();
  const t = await getT(calendarRenewals);
  const locale = await getLocale();
  const sp = await searchParams;
  const asked = Number(typeof sp.giorni === "string" ? sp.giorni : "");
  const days = (RANGES as readonly number[]).includes(asked) ? asked : 30;
  const todayKey = romeDateKey(new Date());
  const { overdue, months, kpi } = renewalsOverview(getDb(), { days, todayKey, locale });
  const upcomingCount = months.reduce((n, m) => n + m.items.length, 0);
  const unpaid = listUnpaidRenewals(getDb(), locale);

  return (
    <>
      <PageHeader title={t("heading")} description={t("description")} />

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Kpi label={t("kpi.recurring")} value={formatEuro(kpi.annualRecurringCents, locale)} hint={t("kpi.recurringHint")} />
        <Kpi label={t("kpi.due", { days })} value={formatEuro(kpi.dueInPeriodCents, locale)} hint={t.plural("items", upcomingCount)} />
        <Kpi
          label={t("kpi.withoutEmail")}
          value={String(kpi.withoutEmailCount)}
          hint={kpi.withoutEmailCount ? t("kpi.withoutEmailHint") : t("kpi.allReachable")}
          warn={kpi.withoutEmailCount > 0}
        />
      </div>

      <nav aria-label={t("period")} className="mb-6 flex flex-wrap gap-2">
        {RANGES.map((n) => (
          <Link
            key={n}
            href={`/rinnovi?giorni=${n}`}
            aria-current={n === days ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center rounded-full border px-4 text-sm md:min-h-8 md:px-3",
              n === days ? "border-foreground bg-foreground font-medium text-background" : "hover:bg-muted",
            )}
          >
            {n === 365 ? t("range.year") : t("range.days", { count: n })}
          </Link>
        ))}
      </nav>

      {unpaid.length > 0 && <Unpaid items={unpaid} />}

      {overdue.length > 0 && (
        <section aria-labelledby="scaduti" className="mb-6">
          <h2 id="scaduti" className="mb-2 flex items-center gap-2 font-semibold text-red-700 dark:text-red-400">
            <AlertTriangle className="size-4" aria-hidden />
            {t("overdue")} <span className="font-normal">· {t.plural("items", overdue.length)}</span>
          </h2>
          <ul className="divide-y rounded-lg border border-red-600/40 bg-red-500/5">
            {overdue.map((r) => (
              <Row key={`${r.kind}:${r.id}`} r={r} todayKey={todayKey} />
            ))}
          </ul>
        </section>
      )}

      {months.map((m) => (
        <section key={m.monthKey} aria-labelledby={`m-${m.monthKey}`} className="mb-6">
          <h2 id={`m-${m.monthKey}`} className="mb-2 font-semibold">
            {monthLabel(m.monthKey, locale)}{" "}
            <span className="font-normal text-muted-foreground">
              · {t.plural("items", m.items.length)} · {formatEuro(m.totalCents, locale)}
            </span>
          </h2>
          <ul className="divide-y rounded-lg border">
            {m.items.map((r) => (
              <Row key={`${r.kind}:${r.id}`} r={r} todayKey={todayKey} />
            ))}
          </ul>
        </section>
      ))}

      {overdue.length === 0 && months.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <CalendarCheck className="size-6" aria-hidden />
          </span>
          <p className="font-medium">{t("empty.title")}</p>
          <p className="max-w-sm text-sm text-muted-foreground">{t("empty.text", { days })}</p>
        </div>
      )}
    </>
  );
}
