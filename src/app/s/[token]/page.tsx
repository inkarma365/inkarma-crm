import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { PublicContacts, PublicFooter, PublicHeader, PublicShell, PublicTrackingNote } from "@/components/public/shell";
import { QuoteOpenBeacon } from "@/components/public/quote-open-beacon";
import { QuotePanel } from "@/components/public/quote-panel";
import { StatusBadge, StatusDot } from "@/components/job/status-badge";
import { categoryColorClass } from "@/domain/categories";
import { getDb } from "@/db/client";
import { PROJECT_PHASES, STATUS_LABELS, type Status } from "@/domain/status";
import { formatQuoteAmount, quoteBreakdown } from "@/domain/quote-totals";
import { formatDate, formatTime, formatWhen } from "@/lib/format";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { loadPublicJob } from "@/server/public-job";

type Props = { params: Promise<{ token: string }> };

// one DB read per request for both generateMetadata and the page
const load = cache((token: string) => loadPublicJob(getDb(), token));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const pub = load((await params).token);
  return {
    title: pub ? `Progetto ${pub.code} · ${pub.company.name}` : "Progetto non trovato",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/** What each status means for the customer (sober, reassuring, no internal detail; «Lei»). */
const STATUS_HINT: Record<Status, string> = {
  brief: "Abbiamo ricevuto la sua richiesta. A breve la analizzeremo insieme.",
  analisi: "Stiamo analizzando il progetto. Le invieremo una proposta prima di iniziare qualsiasi attività a pagamento.",
  proposta_inviata: "La proposta è pronta: la legga qui sotto e ci faccia sapere se la approva. Non procediamo senza la sua risposta.",
  approvato: "Proposta approvata: le attività partiranno a breve.",
  rifiutato: "Proposta rifiutata: non procederemo con il progetto. Per qualsiasi chiarimento ci contatti.",
  in_sviluppo: "Stiamo lavorando al progetto. La avviseremo appena sarà pronto per la sua revisione.",
  in_revisione: "Il progetto è pronto per la sua revisione: ci mandi i suoi commenti e li recepiremo.",
  online: "Il progetto è online, pronto all'uso. Grazie per averci scelto.",
  chiuso: "Il progetto è concluso. Grazie per aver lavorato con noi.",
  annullato: "Il progetto è stato annullato. Per chiarimenti ci contatti.",
};

/** Terminal states off the phase path get a message of their own, above the phases. */
const OFF_PATH: Partial<Record<Status, string>> = {
  rifiutato: "La proposta è stata rifiutata: il progetto non prosegue.",
  annullato: "Il progetto è stato annullato.",
};

const card = "rounded-xl border bg-card p-5 shadow-xs sm:p-6";

/**
 * Customer status page (public: no session; the unguessable token is the access).
 * Shows only code, title, work line and type, status with the phase bar, expected delivery, status
 * history with dates, the proposal and the company contacts. Never: notes, the brief, customer
 * contacts, domain, operator names. Not indexed; no referrer is sent (next.config headers + metadata).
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
            {pub.categories.length === 0 && <span className="size-2 rounded-full bg-muted-foreground" aria-hidden />}
            {pub.categories.map((c) => (
              <span key={c.label} className={cn("size-2 rounded-full", categoryColorClass(c.color).dot)} aria-hidden />
            ))}
            {[pub.categoriesLabel, pub.servicesLabel].filter(Boolean).join(" · ")}
          </p>
          <h1 id="job-title" className="mt-3">
            <span className="block text-sm text-muted-foreground">Il suo progetto</span>
            <span className="mt-0.5 block text-2xl font-semibold tracking-tight break-words sm:text-3xl">{pub.title}</span>
            <span className="mt-1 block font-mono text-sm text-muted-foreground">{pub.code}</span>
          </h1>
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <StatusBadge status={pub.status} data-testid="public-status" className="h-7 px-3 text-sm" />
            <span className="text-sm text-muted-foreground">dal {formatWhen(pub.statusChangedAt)}</span>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-pretty">{STATUS_HINT[pub.status]}</p>
          {OFF_PATH[pub.status] && (
            <p role="status" className="mt-3 rounded-lg border bg-muted/60 p-3 text-sm font-medium" data-testid="public-offpath">
              {OFF_PATH[pub.status]}
            </p>
          )}
          <dl className="mt-5 grid gap-4 border-t pt-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground">Aperto il</dt>
              <dd className="mt-0.5 font-medium tabular-nums">{formatDate(pub.createdAt)}</dd>
            </div>
            {pub.deadlineLabel && (
              <div>
                <dt className="text-muted-foreground">Consegna prevista</dt>
                <dd className="mt-0.5 font-medium">{pub.deadlineLabel}</dd>
              </div>
            )}
          </dl>
          {pub.phaseIndex >= 0 && (
            <ol aria-label="Fasi del progetto" className="mt-5 grid grid-cols-6 gap-1.5 border-t pt-4" data-testid="public-phases">
              {PROJECT_PHASES.map((ph, i) => {
                const done = i < pub.phaseIndex || (i === pub.phaseIndex && pub.status === "chiuso");
                const current = i === pub.phaseIndex && !done;
                return (
                  <li key={ph.key} aria-current={current ? "step" : undefined} className="min-w-0 text-center">
                    <span
                      className={cn(
                        "block h-1.5 rounded-full",
                        done ? "bg-primary" : current ? "bg-primary/60 ring-2 ring-ring/40" : "bg-border",
                      )}
                      aria-hidden
                    />
                    <span
                      className={cn(
                        "mt-1.5 flex items-center justify-center gap-0.5 text-[11px] leading-tight sm:text-xs",
                        current ? "font-semibold" : done ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {done && <Check className="size-3 shrink-0" aria-hidden />}
                      {ph.label}
                      {done && <span className="sr-only"> (completata)</span>}
                      {current && <span className="sr-only"> (in corso)</span>}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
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
                    amount: formatQuoteAmount(pub.quote.amountCents, pub.quote.customerKind, pub.quote.vatRate),
                    rows: quoteBreakdown(pub.quote.amountCents, pub.quote.customerKind, pub.quote.vatRate).rows,
                    expiredOn: pub.quote.expiredOn ? formatDate(pub.quote.expiredOn) : null,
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

        {pub.quoteLinkToken && pub.quote?.canRespond && (
          <>
            <p className="px-1 text-sm text-muted-foreground">
              <a className="font-medium text-foreground underline underline-offset-4" href={`/preventivo-${pub.quoteLinkToken}`} data-testid="quote-link">
                Apri il preventivo su carta intestata
              </a>{" "}
              per leggerlo per intero e scaricarlo in PDF.
            </p>
            {/* reading the proposal here counts as opening the quote link */}
            <QuoteOpenBeacon token={pub.quoteLinkToken} source="progetto" />
          </>
        )}

        <section aria-labelledby="progress-title" className={card}>
          <h2 id="progress-title" className="text-base font-semibold">
            Cronologia
          </h2>
          <ol className="relative mt-4 space-y-4 before:absolute before:top-2 before:bottom-2 before:left-[7px] before:w-px before:bg-border">
            {timeline.map((t, i) => {
              const current = i === timeline.length - 1;
              return (
                <li key={i} className="relative flex items-start justify-between gap-3 pl-7">
                  <span
                    className={cn(
                      "absolute top-1 left-0 flex size-4 items-center justify-center rounded-full bg-card",
                      current && "ring-2 ring-ring/40",
                    )}
                  >
                    <StatusDot status={t.status} className="size-2.5" />
                  </span>
                  <span className={cn("text-sm", current ? "font-semibold" : "text-muted-foreground")}>
                    {t.revised ? "Proposta aggiornata" : STATUS_LABELS[t.status]}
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
      {pub.quoteLinkToken && pub.quote?.canRespond && <PublicTrackingNote privacyUrl={pub.privacyUrl} />}
      <PublicFooter company={company} />
    </PublicShell>
  );
}
