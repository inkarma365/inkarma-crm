import { Download, FileClock, FolderOpen } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { after } from "next/server";
import { cache } from "react";
import { getDb } from "@/db/client";
import { PublicContacts, PublicFooter, PublicHeader, PublicShell, PublicTrackingNote } from "@/components/public/shell";
import { QuoteOpenBeacon } from "@/components/public/quote-open-beacon";
import { QuotePanel } from "@/components/public/quote-panel";
import { Button } from "@/components/ui/button";
import { clientIp } from "@/lib/client-ip";
import { quoteBreakdown } from "@/domain/quote-totals";
import { formatDate } from "@/lib/format";
import { getSessionUser } from "@/lib/session";
import { getBrandLogo, logoUrl } from "@/server/brand-logo";
import { getDeps } from "@/server/deps";
import { loadPublicQuote, recordQuoteFetch, type PublicQuote } from "@/server/quote-link";
import { respondToQuoteLinkAction } from "./actions";

type Props = { params: Promise<{ token: string }> };

// one DB read per request for both generateMetadata and the page
const load = cache((token: string) => loadPublicQuote(getDb(), token));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const q = load((await params).token);
  if (!q) return { title: "Preventivo non trovato", robots: { index: false, follow: false }, referrer: "no-referrer" };
  return {
    title: `Preventivo ${q.number} · ${q.company.name}`,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
    // link previews (WhatsApp, Telegram) must not expose the amount or the description
    openGraph: { title: `Preventivo · ${q.company.name}` },
  };
}

function companyLines(c: PublicQuote["company"]): string[] {
  return [
    [c.legalName, c.address].filter(Boolean).join(" · "),
    [c.vat && `P.IVA ${c.vat}`, c.phone && `Tel. ${c.phone}`, c.email, c.website?.replace(/^https?:\/\//, "")].filter(Boolean).join(" · "),
  ].filter(Boolean);
}

/**
 * Customer quote page (public: no session, the token is the access): the quote on the company
 * letterhead with the answer form and the PDF. A server GET is only logged as `fetch` (link
 * scanners and chat previews load pages too); the open is counted by the browser beacon.
 */
export default async function PublicQuotePage({ params }: Props) {
  const { token } = await params;
  const q = load(token);
  if (!q) notFound();

  const h = await headers();
  const staff = !!(await getSessionUser().catch(() => null));
  const req = { ip: clientIp(h), userAgent: h.get("user-agent"), staff };
  after(() => recordQuoteFetch(getDb(), q.linkId, req, getDeps()));

  const logo = getBrandLogo(getDb());
  const lines = companyLines(q.company);
  const answered = q.response;
  const bd = quoteBreakdown(q.amountCents, q.customerKind, q.vatRate);

  return (
    <PublicShell>
      <PublicHeader company={q.company} />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 py-4 sm:px-4 sm:py-10">
        <article
          aria-labelledby="quote-title"
          data-testid="quote-paper"
          className="space-y-8 bg-white p-6 text-zinc-900 shadow-sm sm:rounded-xl sm:border sm:border-zinc-200 sm:p-10"
        >
          <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4 border-b border-zinc-900 pb-5">
            <div className="min-w-0 space-y-1">
              {logo ? (
                // eslint-disable-next-line @next/next/no-img-element -- public logo, immutable URL, no optimizer
                <img src={logoUrl("", logo)} alt={q.company.name} className="h-12 w-auto max-w-[220px] object-contain" />
              ) : (
                <p className="text-xl font-semibold tracking-tight">{q.company.name}</p>
              )}
              {lines.map((l) => (
                <p key={l} className="text-xs leading-snug break-words text-zinc-600">
                  {l}
                </p>
              ))}
            </div>
            <div className="text-right">
              <h1 id="quote-title" className="text-xl font-semibold tracking-wide">
                Preventivo
              </h1>
              <p className="font-mono text-sm font-medium" data-testid="quote-number">
                n. {q.number}
              </p>
              <p className="text-xs text-zinc-600">Data: {formatDate(q.sentAt)}</p>
              {q.validUntil && <p className="text-xs text-zinc-600">Offerta valida fino al {formatDate(q.validUntil)}</p>}
            </div>
          </header>

          <section aria-label="Destinatario">
            <p className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">Spett.le</p>
            <p className="mt-1 text-base font-semibold break-words">{q.customer.name}</p>
            {q.customer.address && <p className="text-sm break-words text-zinc-700">{q.customer.address}</p>}
            {q.customer.taxCode && <p className="text-sm text-zinc-600">P.IVA / C.F. {q.customer.taxCode}</p>}
          </section>

          <section aria-label="Oggetto">
            <p className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">Oggetto</p>
            <p className="mt-1 text-base font-semibold break-words">{q.title}</p>
          </section>

          <section aria-label="Descrizione">
            <p className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">Descrizione</p>
            <p className="mt-1 text-sm leading-relaxed break-words whitespace-pre-line" data-testid="quote-description">
              {q.description}
            </p>
          </section>

          <section aria-label="Totale" className="rounded-lg bg-zinc-100 p-4">
            <p className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">Totale</p>
            <p className="text-3xl font-semibold tracking-tight tabular-nums" data-testid="quote-amount">
              {bd.headline}
              {bd.headlineNote && <span className="ml-2 text-base font-medium text-zinc-600">{bd.headlineNote}</span>}
            </p>
            {bd.rows.length > 0 && (
              <dl className="mt-2 max-w-xs space-y-0.5 text-sm text-zinc-700 tabular-nums" data-testid="quote-rows">
                {bd.rows.map((r, i) => (
                  <div key={r.label} className={`flex justify-between gap-4 ${i === bd.rows.length - 1 ? "border-t border-zinc-300 pt-0.5 font-semibold" : ""}`}>
                    <dt>{r.label}</dt>
                    <dd>{r.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {q.amountNote && <p className="text-xs text-zinc-600">{q.amountNote}</p>}
          </section>
        </article>

        {q.superseded && (
          <section
            role="status"
            data-testid="quote-superseded"
            className="mx-4 flex gap-3 rounded-lg border border-amber-600/30 bg-amber-500/10 p-4 text-sm text-amber-950 sm:mx-0 dark:text-amber-100"
          >
            <FileClock className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div className="min-w-0 space-y-2">
              <p className="font-semibold">Questa versione è stata sostituita</p>
              <p>Abbiamo inviato un preventivo aggiornato: usi quello per rispondere.</p>
              {q.currentToken && (
                <Button asChild className="h-11 md:h-9">
                  <a href={`/preventivo-${q.currentToken}`}>Vedi il preventivo aggiornato</a>
                </Button>
              )}
            </div>
          </section>
        )}

        {/* always mounted: after an answer the refresh may hide the form (cancelled, superseded) and the outcome message must stay */}
        <div className="mx-4 empty:hidden sm:mx-0">
          <QuotePanel
            bare
            token={q.token}
            code={q.code}
            action={respondToQuoteLinkAction}
            quote={
              !q.superseded && (q.canRespond || answered)
                ? {
                    amount: bd.headlineNote ? `${bd.headline} ${bd.headlineNote}` : bd.headline,
                    expiredOn: q.expired && q.validUntil ? formatDate(q.validUntil) : null,
                    description: q.description,
                    version: q.version,
                    sentAt: formatDate(q.sentAt),
                    canRespond: q.canRespond,
                    response: answered ? { decision: answered.decision, at: formatDate(answered.at) } : null,
                  }
                : null
            }
          />
        </div>

        <div className="mx-4 flex flex-wrap gap-2 sm:mx-0">
          <Button asChild variant="outline" className="h-11 bg-background md:h-9">
            <a href={`/preventivo-${q.token}/pdf`} data-testid="quote-pdf">
              <Download aria-hidden /> Scarica PDF
            </a>
          </Button>
          <Button asChild variant="outline" className="h-11 bg-background md:h-9">
            <a href={`/s/${q.projectToken}`}>
              <FolderOpen aria-hidden /> Segui il progetto
            </a>
          </Button>
        </div>

        <div className="mx-4 sm:mx-0">
          <PublicContacts company={q.company} code={q.code} />
        </div>
      </main>
      <PublicTrackingNote privacyUrl={q.privacyUrl} />
      <PublicFooter company={q.company} />
      <QuoteOpenBeacon token={q.token} source="preventivo" />
    </PublicShell>
  );
}
