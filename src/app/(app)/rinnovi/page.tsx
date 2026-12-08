import { AlertTriangle, BellOff, CalendarCheck, MailX, Send } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { MarkPaidButton } from "@/components/service/mark-paid-button";
import { RenewButton } from "@/components/service/renew-button";
import { formatKey, monthLabel } from "@/components/service/types";
import { PageHeader } from "@/components/shell/page-header";
import { getDb } from "@/db/client";
import { daysUntil, nextRenewalKey, PERIOD_LABELS } from "@/domain/billing-period";
import { PAYMENT_METHOD_LABELS } from "@/domain/payment";
import { romeDateKey } from "@/domain/rome-time";
import { formatDate, formatEuro } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { listUnpaidRenewals, renewalsOverview, type RenewalRow, type UnpaidRenewal } from "@/server/services";

export const metadata: Metadata = { title: "Rinnovi · inKarma CRM" };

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

function Flags({ r, late }: { r: RenewalRow; late: boolean }) {
  const flag = "inline-flex items-center gap-1 text-xs";
  // a negative stage is an overdue reminder («sollecito»)
  const sent = r.reminder && r.reminder.leadDays < 0 ? "Sollecito" : "Promemoria";
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      {late && r.kind === "servizio" && <span className={cn(flag, "font-medium text-red-700 dark:text-red-400")}>scaduto · da pagare</span>}
      {!r.reminderEnabled && (
        <span className={cn(flag, "text-muted-foreground")}>
          <BellOff className="size-3" aria-hidden /> Promemoria disattivato
        </span>
      )}
      {!r.customerEmail && (
        <span className={cn(flag, "font-medium text-amber-800 dark:text-amber-400")}>
          <MailX className="size-3" aria-hidden /> Cliente senza email
        </span>
      )}
      {r.reminder?.status === "inviata" && r.reminder.at && (
        <span className={cn(flag, "text-muted-foreground")}>
          <Send className="size-3" aria-hidden /> {sent} inviato il {formatDate(r.reminder.at)}
        </span>
      )}
      {r.reminder?.status === "errore" && (
        <span className={cn(flag, "text-destructive")}>
          <AlertTriangle className="size-3" aria-hidden /> {sent} non partito
        </span>
      )}
    </span>
  );
}

function Row({ r, todayKey }: { r: RenewalRow; todayKey: string }) {
  const days = daysUntil(todayKey, r.dueDate);
  const late = days < 0;
  return (
    <li className="grid gap-x-4 gap-y-1 px-4 py-3 md:grid-cols-[7rem_1fr_auto_auto] md:items-center">
      <p className={cn("text-sm font-medium whitespace-nowrap", late && "text-red-700 dark:text-red-400")}>
        {formatKey(r.dueDate)}
        {late && <span className="block text-xs font-normal">scaduto da {-days} {-days === 1 ? "giorno" : "giorni"}</span>}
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
          {r.parentDescription && <span className="text-sm text-muted-foreground"> (aggiuntivo di: {r.parentDescription})</span>}
        </p>
        <Flags r={r} late={late} />
      </div>
      <p className="text-sm whitespace-nowrap md:text-right">
        {r.amountCents != null ? <span className="font-medium">{formatEuro(r.amountCents)}</span> : <span className="text-muted-foreground">Importo non indicato</span>}
        <span className="text-muted-foreground"> · {PERIOD_LABELS[r.period].toLowerCase()}</span>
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
function Unpaid({ items }: { items: UnpaidRenewal[] }) {
  const total = items.reduce((n, i) => n + (i.amountCents ?? 0), 0);
  return (
    <section id="da-incassare" aria-labelledby="da-incassare-titolo" className="mb-6 scroll-mt-20">
      <h2 id="da-incassare-titolo" className="mb-2 font-semibold">
        Da incassare{" "}
        <span className="font-normal text-muted-foreground">
          · {items.length} {items.length === 1 ? "voce" : "voci"} · {formatEuro(total)}
        </span>
      </h2>
      <ul className="divide-y rounded-lg border border-amber-600/40 bg-amber-500/5">
        {items.map((i) => (
          <li key={i.id} className="grid gap-x-4 gap-y-1 px-4 py-3 md:grid-cols-[7rem_1fr_auto_auto] md:items-center">
            <p className="text-sm font-medium whitespace-nowrap">
              {formatDate(i.at)}
              <span className="block text-xs font-normal text-muted-foreground">rinnovato</span>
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
                {[`fino al ${formatKey(i.toDate)}`, i.paymentMethod ? PAYMENT_METHOD_LABELS[i.paymentMethod] : null, i.paymentNote].filter(Boolean).join(" · ")}
              </p>
            </div>
            <p className="text-sm whitespace-nowrap md:text-right">
              {i.amountCents != null ? <span className="font-medium">{formatEuro(i.amountCents)}</span> : <span className="text-muted-foreground">Importo non indicato</span>}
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
  const sp = await searchParams;
  const asked = Number(typeof sp.giorni === "string" ? sp.giorni : "");
  const days = (RANGES as readonly number[]).includes(asked) ? asked : 30;
  const todayKey = romeDateKey(new Date());
  const { overdue, months, kpi } = renewalsOverview(getDb(), { days, todayKey });
  const upcomingCount = months.reduce((n, m) => n + m.items.length, 0);
  const unpaid = listUnpaidRenewals(getDb());

  return (
    <>
      <PageHeader title="Rinnovi" description="Servizi e domini che scadono, su tutti i clienti. Gli importi sono IVA esclusa." />

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Kpi label="Ricavi ricorrenti l'anno" value={formatEuro(kpi.annualRecurringCents)} hint="Servizi attivi e domini gestiti" />
        <Kpi label={`In scadenza nei prossimi ${days} giorni`} value={formatEuro(kpi.dueInPeriodCents)} hint={`${upcomingCount} ${upcomingCount === 1 ? "voce" : "voci"}`} />
        <Kpi
          label="Clienti senza email"
          value={String(kpi.withoutEmailCount)}
          hint={kpi.withoutEmailCount ? "Il promemoria non può partire" : "Tutti raggiungibili"}
          warn={kpi.withoutEmailCount > 0}
        />
      </div>

      <nav aria-label="Periodo" className="mb-6 flex flex-wrap gap-2">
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
            {n === 365 ? "1 anno" : `${n} giorni`}
          </Link>
        ))}
      </nav>

      {unpaid.length > 0 && <Unpaid items={unpaid} />}

      {overdue.length > 0 && (
        <section aria-labelledby="scaduti" className="mb-6">
          <h2 id="scaduti" className="mb-2 flex items-center gap-2 font-semibold text-red-700 dark:text-red-400">
            <AlertTriangle className="size-4" aria-hidden />
            Scaduti <span className="font-normal">· {overdue.length} {overdue.length === 1 ? "voce" : "voci"}</span>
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
            {monthLabel(m.monthKey)}{" "}
            <span className="font-normal text-muted-foreground">
              · {m.items.length} {m.items.length === 1 ? "voce" : "voci"} · {formatEuro(m.totalCents)}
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
          <p className="font-medium">Nessun rinnovo in vista</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Nei prossimi {days} giorni non scade nulla. I servizi si aggiungono dalla scheda del cliente, i domini dalla pagina Domini.
          </p>
        </div>
      )}
    </>
  );
}
