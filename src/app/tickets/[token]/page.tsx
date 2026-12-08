import { CircleCheck, Merge } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { PublicContacts, PublicHeader, PublicShell } from "@/components/public/shell";
import { TicketsFooter } from "@/components/tickets/public/footer";
import { PortalConversation } from "@/components/tickets/public/portal-conversation";
import { ConfirmForm, CsatForm, ReopenForm, ReplyForm, ResolveForm } from "@/components/tickets/public/portal-forms";
import { getDb } from "@/db/client";
import { formatWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { getSettings } from "@/server/settings";
import { loadPortal } from "@/server/tickets/public";

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ voto?: string | string[] }> };

// one read per request for both generateMetadata and the page
const load = cache((token: string) => loadPortal(getDb(), token, new Date()));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await connection();
  const view = load((await params).token);
  return {
    title: view ? `Richiesta ${view.code}` : "Richiesta non trovata",
    robots: { index: false, follow: false, nocache: true },
    referrer: "no-referrer",
  };
}

const card = "rounded-xl border bg-card p-5 shadow-xs sm:p-6";

const STATUS_TONE: Record<string, string> = {
  da_confermare: "bg-amber-500/15 text-amber-900 dark:text-amber-200",
  nuovo: "bg-sky-500/15 text-sky-900 dark:text-sky-200",
  in_lavorazione: "bg-primary/15 text-foreground",
  in_attesa_cliente: "bg-amber-500/15 text-amber-900 dark:text-amber-200",
  risolto: "bg-emerald-500/15 text-emerald-900 dark:text-emerald-200",
  chiuso: "bg-muted text-muted-foreground",
};

function preselected(raw: string | string[] | undefined): number | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v && /^[1-5]$/.test(v) ? Number(v) : null;
}

/**
 * Customer portal (public: no session; the unguessable token in the URL is the access). It shows only
 * what `loadPortal` hands over: code, subject, status, the conversation of messages really sent, never
 * notes, drafts, internal events, staff surnames or emails. The page is dynamic and answers with
 * `Cache-Control: private, no-store`; metadata sets noindex and no-referrer.
 */
export default async function TicketPortalPage({ params, searchParams }: Props) {
  await connection();
  const { token } = await params;
  const view = load(token);
  if (!view) notFound();
  const company = getSettings(getDb()).company;
  const vote = preselected((await searchParams).voto);
  const finished = view.status === "risolto" || view.status === "chiuso";

  return (
    <PublicShell>
      <PublicHeader company={company} />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6 sm:py-10">
        <section aria-labelledby="ticket-title" className={card}>
          <p className="font-mono text-sm text-muted-foreground">{view.code}</p>
          <h1 id="ticket-title" className="mt-1 text-2xl font-semibold tracking-tight break-words">
            {view.subject}
          </h1>
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span
              className={cn("inline-flex h-7 items-center rounded-full px-3 text-sm font-medium", STATUS_TONE[view.status])}
              data-testid="portal-status"
            >
              {view.statusLabel}
            </span>
            <span className="text-sm text-muted-foreground">aperta il {formatWhen(new Date(view.createdAt))}</span>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-pretty">{view.statusHint}</p>
        </section>

        {view.mode === "merged" && (
          <section className={card} data-testid="portal-merged">
            <p className="flex items-start gap-2 text-sm">
              <Merge className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>
                {view.merged ? (
                  <>
                    Questa richiesta è stata unita alla <span className="font-mono font-medium">{view.merged.code}</span>.{" "}
                    <Link href={`/tickets/${view.merged.token}`} className="font-medium underline underline-offset-4">
                      Vada alla richiesta {view.merged.code}
                    </Link>
                    .
                  </>
                ) : (
                  "Questa richiesta è stata unita a un'altra richiesta. Per chiarimenti ci contatti."
                )}
              </span>
            </p>
          </section>
        )}

        {view.can.confirm && (
          <section aria-labelledby="confirm-title" className={card}>
            <h2 id="confirm-title" className="text-base font-semibold">
              Confermi la sua richiesta
            </h2>
            <p className="mt-1 mb-4 text-sm text-muted-foreground text-pretty">
              Per aprirla ci serve la sua conferma. Controlli il riepilogo qui sotto e prema il pulsante.
            </p>
            <PortalConversation messages={view.messages} />
            <div className="mt-4">
              <ConfirmForm token={view.token} />
            </div>
          </section>
        )}

        {!view.can.confirm && <PortalConversation messages={view.messages} />}

        {view.mode === "full" && !view.can.confirm && (
          <section aria-labelledby="reply-title" className={card}>
            <h2 id="reply-title" className="text-base font-semibold">
              Risponda o aggiunga informazioni
            </h2>
            {finished && (
              <p className="mt-1 text-sm text-muted-foreground text-pretty">Se scrive un nuovo messaggio, la richiesta viene riaperta.</p>
            )}
            <div className="mt-4">
              <ReplyForm token={view.token} />
            </div>
            {(view.can.resolve || view.can.reopen) && (
              <div className="mt-5 flex flex-col gap-3 border-t pt-4 sm:flex-row">
                {view.can.resolve && <ResolveForm token={view.token} />}
                {view.can.reopen && <ReopenForm token={view.token} />}
              </div>
            )}
          </section>
        )}

        {view.can.rate && (
          <section aria-labelledby="csat-title" className={card} data-testid="portal-csat">
            <h2 id="csat-title" className="text-base font-semibold">
              Com&apos;è andata?
            </h2>
            <p className="mt-1 mb-4 text-sm text-muted-foreground">Il suo parere ci aiuta a migliorare. Bastano pochi secondi.</p>
            <CsatForm token={view.token} preselect={vote} />
          </section>
        )}
        {view.rating && (
          <section className={card} data-testid="portal-csat-done">
            <p className="flex items-start gap-2 text-sm">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
              <span>
                Grazie per il suo voto: <strong>{view.rating.value} su 5</strong>.
              </span>
            </p>
            {view.rating.comment && <p className="mt-2 text-sm break-words whitespace-pre-wrap text-muted-foreground">{view.rating.comment}</p>}
          </section>
        )}

        <PublicContacts company={company} code={view.code} />
      </main>
      <TicketsFooter company={company} reserved />
    </PublicShell>
  );
}
