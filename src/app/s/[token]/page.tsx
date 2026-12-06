import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { PublicContacts, PublicFooter, PublicHeader, PublicShell } from "@/components/public/shell";
import { QuotePanel } from "@/components/public/quote-panel";
import { StatusBadge, StatusDot } from "@/components/job/status-badge";
import { WS_DOT } from "@/components/shell/nav-items";
import { getDb } from "@/db/client";
import { STATUS_LABELS, type Status } from "@/domain/status";
import { formatDate, formatEuro, formatTime, formatWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadPublicJob } from "@/server/public-job";

type Props = { params: Promise<{ token: string }> };

// one DB read per request for both generateMetadata and the page
const load = cache((token: string) => loadPublicJob(getDb(), token));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const pub = load((await params).token);
  return {
    title: pub ? `Pratica ${pub.code} · ${pub.company.name}` : "Pratica non trovata",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/** What each status means for the customer (sober, reassuring, no internal detail). */
const STATUS_HINT: Record<Status, string> = {
  preso_in_carico: "Abbiamo ricevuto il dispositivo. A breve inizierà l'analisi tecnica.",
  in_diagnosi: "Stiamo analizzando il dispositivo. Riceverai un preventivo prima di qualsiasi intervento a pagamento.",
  preventivo_inviato: "Il preventivo è pronto: leggilo qui sotto e facci sapere se lo approvi. Non procediamo senza la tua risposta.",
  approvato: "Preventivo approvato: l'intervento partirà a breve.",
  rifiutato: "Preventivo rifiutato: non eseguiremo alcun intervento. Ti contatteremo per la restituzione del dispositivo.",
  in_lavorazione: "Stiamo lavorando sul dispositivo. Ti avviseremo appena sarà pronto.",
  pronto: "Il dispositivo è pronto. Contattaci per il ritiro o per concordare la spedizione.",
  riconsegnato: "Dispositivo riconsegnato. Grazie per averci scelto.",
  annullato: "La pratica è stata annullata. Per chiarimenti contattaci.",
};

const card = "rounded-xl border bg-card p-5 shadow-xs sm:p-6";

/**
 * Customer status page (public: no session; the unguessable token is the access).
 * Shows only code, workspace, device type/brand/model, status history with dates, the quote, the
 * booked shipments and the company contacts. Never: serial, password, notes, problem description, customer contacts,
 * operator names. Not indexed; no referrer is sent (next.config headers + metadata).
 */
export default async function PublicJobPage({ params }: Props) {
  const { token } = await params;
  const pub = load(token);
  if (!pub) notFound();
  const { company } = pub;
  const timeline = pub.timeline;

  return (
    <PublicShell>
      <PublicHeader company={company} />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6 sm:py-10">
        <section aria-labelledby="job-title" className={card}>
          <p className="flex items-center gap-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
            <span className={cn("size-2 rounded-full", WS_DOT[pub.workspace])} aria-hidden />
            {pub.workspaceLabel}
          </p>
          <h1 id="job-title" className="mt-3">
            <span className="block text-sm text-muted-foreground">Stato della pratica</span>
            <span className="mt-0.5 block font-mono text-2xl font-semibold tracking-tight sm:text-3xl">{pub.code}</span>
          </h1>
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <StatusBadge status={pub.status} data-testid="public-status" className="h-7 px-3 text-sm" />
            <span className="text-sm text-muted-foreground">dal {formatWhen(pub.statusChangedAt)}</span>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-pretty">{STATUS_HINT[pub.status]}</p>
          <dl className="mt-5 grid gap-4 border-t pt-4 text-sm sm:grid-cols-[1fr_auto]">
            <div className="min-w-0">
              <dt className="text-muted-foreground">{pub.devices.length > 1 ? "Dispositivi" : "Dispositivo"}</dt>
              {pub.devices.map((d, i) => (
                <dd key={i} className="mt-0.5 font-medium break-words">
                  {[d.type, d.brand, d.model].filter(Boolean).join(" ")}
                </dd>
              ))}
            </div>
            <div>
              <dt className="text-muted-foreground">Aperta il</dt>
              <dd className="mt-0.5 font-medium tabular-nums">{formatDate(pub.createdAt)}</dd>
            </div>
          </dl>
        </section>

        {/* mounted whenever a quote exists, even when it is no longer shown (e.g. job annullato
            while the customer answered), so the outcome message of the answer still renders */}
        {pub.hasQuote && (
          <QuotePanel
            token={token}
            code={pub.code}
            quote={
              pub.quote
                ? {
                    amount: formatEuro(pub.quote.amountCents),
                    description: pub.quote.description,
                    version: pub.quote.version,
                    sentAt: pub.quote.sentAt ? formatDate(pub.quote.sentAt) : null,
                    canRespond: pub.quote.canRespond,
                    response: pub.quote.response
                      ? { decision: pub.quote.response.decision, at: formatWhen(pub.quote.response.at) }
                      : null,
                  }
                : null
            }
          />
        )}

        <section aria-labelledby="progress-title" className={card}>
          <h2 id="progress-title" className="text-base font-semibold">
            Avanzamento
          </h2>
          <ol className="relative mt-4 space-y-4 before:absolute before:top-2 before:bottom-2 before:left-[7px] before:w-px before:bg-border">
            {timeline.map((t, i) => {
              const current = i === timeline.length - 1;
              return (
                <li key={i} className="relative flex items-start justify-between gap-3 pl-7" aria-current={current ? "step" : undefined}>
                  <span
                    className={cn(
                      "absolute top-1 left-0 flex size-4 items-center justify-center rounded-full bg-card",
                      current && "ring-2 ring-ring/40",
                    )}
                  >
                    <StatusDot status={t.status} className="size-2.5" />
                  </span>
                  <span className={cn("text-sm", current ? "font-semibold" : "text-muted-foreground")}>
                    {t.revised ? "Preventivo aggiornato" : STATUS_LABELS[t.status]}
                  </span>
                  <time
                    dateTime={t.at.toISOString()}
                    className="shrink-0 text-right text-xs text-muted-foreground tabular-nums"
                  >
                    {formatDate(t.at)} <span className="hidden sm:inline">· </span>
                    <span className="block sm:inline">{formatTime(t.at)}</span>
                  </time>
                </li>
              );
            })}
          </ol>
        </section>

        <PublicContacts company={company} code={pub.code} />
      </main>
      <PublicFooter company={company} />
    </PublicShell>
  );
}
