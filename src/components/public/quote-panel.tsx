"use client";

import { CircleAlert, CircleCheck, Info, Loader2, RefreshCw, ThumbsDown, ThumbsUp } from "lucide-react";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { respondToQuoteAction, type RespondState } from "@/app/s/[token]/actions";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { staleQuoteBody } from "@/components/public/quote-messages";
import { cleanPersonName, personNameError } from "@/domain/person-name";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

/** Preformatted on the server (Europe/Rome, it-IT), so server and client render the same text. */
export type PublicQuoteView = {
  amount: string;
  description: string;
  version: number;
  sentAt: string | null;
  canRespond: boolean;
  response: { decision: "approvato" | "rifiutato"; at: string } | null;
  /** Imponibile / IVA / Totale lines under the amount (empty without VAT). */
  rows?: { label: string; value: string }[];
  /** "dd/MM/yyyy" when the printed validity is over: a notice shows above the form (answering stays possible). */
  expiredOn?: string | null;
};

type Tone = "success" | "info" | "warning" | "error";
const TONE: Record<Tone, { box: string; icon: typeof Info }> = {
  success: { box: "border-emerald-600/25 bg-emerald-500/8 text-emerald-900 dark:text-emerald-100", icon: CircleCheck },
  info: { box: "border-border bg-muted/60 text-foreground", icon: Info },
  warning: { box: "border-amber-600/30 bg-amber-500/10 text-amber-950 dark:text-amber-100", icon: RefreshCw },
  error: { box: "border-destructive/30 bg-destructive/8 text-destructive", icon: CircleAlert },
};

function outcome(s: RespondState): { tone: Tone; title: string; body: string } | null {
  switch (s.kind) {
    case "ok":
      return s.decision === "approvato"
        ? {
            tone: "success",
            title: "Grazie, abbiamo registrato la sua approvazione",
            body: "Avvieremo le attività a breve. Può seguire l'avanzamento da questa pagina.",
          }
        : {
            tone: "info",
            title: "Abbiamo registrato il rifiuto della proposta",
            body: "Non procederemo con il progetto. La contatteremo per eventuali chiarimenti.",
          };
    case "already":
      return {
        tone: "info",
        title: "Avevamo già registrato la sua risposta",
        body: `Proposta ${s.decision === "approvato" ? "approvata" : "rifiutata"} il ${s.at}.`,
      };
    case "stale":
      return {
        tone: "warning",
        title: "La proposta è stata aggiornata",
        body: staleQuoteBody(s.amount, s.canRespond),
      };
    case "closed":
      return {
        tone: "info",
        title: "La proposta non è più in attesa di risposta",
        body: "Lo stato aggiornato del progetto è indicato in alto. Per chiarimenti ci contatti.",
      };
    case "not_found":
      return { tone: "error", title: "Progetto non trovato", body: "Il link potrebbe non essere più valido. Ci contatti." };
    case "error":
      return { tone: "error", title: "Risposta non registrata", body: s.error };
    default:
      return null;
  }
}

/**
 * Proposal (quote) on the customer page: amount, description and, while it awaits an answer, the
 * "Nome e cognome" field with "Approvo la proposta" / "Rifiuto". Each choice asks for
 * confirmation; the version travels in the request so a revised quote is never approved blindly.
 * The component stays mounted across the post-answer refresh, so the outcome message persists;
 * `quote` is null when the quote is no longer shown (e.g. the job was cancelled meanwhile): then
 * only the outcome message renders (or nothing at all).
 */
export function QuotePanel({
  token,
  code,
  quote,
  action = respondToQuoteAction,
  bare = false,
}: {
  token: string;
  code: string;
  quote: PublicQuoteView | null;
  /** The server action that records the answer: `/s/` (project token) or `/preventivo-` (quote token). */
  action?: (prev: RespondState, form: FormData) => Promise<RespondState>;
  /** Only the answer part: the quote page prints amount and description itself, on the letterhead. */
  bare?: boolean;
}) {
  const hydrated = useHydrated();
  const [state, dispatch, pending] = useActionState(action, { kind: "idle" });
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [ask, setAsk] = useState<"approve" | "reject">("approve");
  const [askOpen, setAskOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const ids = { title: useId(), name: useId(), nameHelp: useId(), nameErr: useId() };

  // move focus to the outcome so screen readers and small screens see it
  useEffect(() => {
    if (state.kind !== "idle") bannerRef.current?.focus();
  }, [state]);

  function choose(decision: "approve" | "reject") {
    const err = personNameError(name);
    if (err) {
      setNameError(err);
      nameRef.current?.focus();
      return;
    }
    setNameError(null);
    setAsk(decision);
    setAskOpen(true);
  }

  function confirm() {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current); // token + version (hidden fields) + name
    fd.set("decision", ask);
    fd.set("name", cleanPersonName(name));
    setAskOpen(false);
    startTransition(() => dispatch(fd));
  }

  const msg = outcome(state);
  const Icon = msg ? TONE[msg.tone].icon : Info;
  const banner = msg && (
    <div
      ref={bannerRef}
      tabIndex={-1}
      role="status"
      data-testid="quote-outcome"
      className={cn("flex gap-3 rounded-lg border p-3.5 text-sm outline-none", TONE[msg.tone].box)}
    >
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-0.5">
        <p className="font-semibold">{msg.title}</p>
        <p className="opacity-90">{msg.body}</p>
      </div>
    </div>
  );

  if (!quote) {
    // the quote is no longer shown: keep only the outcome of the answer just sent
    return banner ? (
      <section aria-labelledby={ids.title} className="rounded-xl border bg-card p-5 shadow-xs sm:p-6" data-hydrated={hydrated}>
        <h2 id={ids.title} className="mb-3 text-base font-semibold">
          Proposta
        </h2>
        {banner}
      </section>
    ) : null;
  }

  const showSummary = quote.response && state.kind !== "ok" && state.kind !== "already";

  return (
    <section
      aria-labelledby={ids.title}
      className="overflow-hidden rounded-xl border bg-card shadow-xs"
      data-hydrated={hydrated}
    >
      {!bare && (
      <div className="p-5 sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 id={ids.title} className="text-base font-semibold">
            Proposta
          </h2>
          {quote.sentAt && (
            <p className="text-xs text-muted-foreground">
              {quote.version > 1 ? `Versione ${quote.version} · ` : ""}inviato il {quote.sentAt}
            </p>
          )}
        </div>
        <p className="mt-3 text-3xl font-semibold tracking-tight tabular-nums">{quote.amount}</p>
        {quote.rows && quote.rows.length > 0 && (
          <dl className="mt-1 space-y-0.5 text-sm text-muted-foreground" data-testid="quote-rows">
            {quote.rows.map((r) => (
              <div key={r.label} className="flex max-w-xs justify-between gap-4 tabular-nums">
                <dt>{r.label}</dt>
                <dd>{r.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className="mt-3 text-sm leading-relaxed break-words whitespace-pre-wrap">{quote.description}</p>
      </div>
      )}

      {banner && <div className={cn("px-5 pb-5 sm:px-6", bare && "pt-5")}>{banner}</div>}

      {quote.canRespond ? (
        <form
          ref={formRef}
          className="space-y-4 border-t bg-muted/40 p-5 sm:p-6"
          onSubmit={(e) => {
            e.preventDefault(); // Enter in the name field: nothing is sent without choosing
          }}
        >
          {quote.expiredOn && (
            <p
              role="note"
              data-testid="quote-expired"
              className="flex gap-2 rounded-lg border border-amber-600/30 bg-amber-500/10 p-3 text-sm text-amber-950 dark:text-amber-100"
            >
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                La validità di questa offerta è terminata il {quote.expiredOn}. Può comunque approvarla: le confermeremo noi condizioni e
                tempi.
              </span>
            </p>
          )}
          <div className="space-y-1">
            <p className="text-sm font-semibold">La sua risposta</p>
            <p className="text-sm text-muted-foreground">Non procediamo senza la sua approvazione.</p>
          </div>
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="version" value={quote.version} />
          <div className="space-y-2">
            <Label htmlFor={ids.name}>Nome e cognome</Label>
            <Input
              ref={nameRef}
              id={ids.name}
              name="name"
              autoComplete="name"
              maxLength={120}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (nameError && !personNameError(e.target.value)) setNameError(null);
              }}
              aria-invalid={!!nameError || undefined}
              aria-describedby={nameError ? `${ids.nameErr} ${ids.nameHelp}` : ids.nameHelp}
              className="h-11 bg-background"
              disabled={pending}
            />
            {nameError && (
              <p id={ids.nameErr} className="text-sm text-destructive">
                {nameError}
              </p>
            )}
            <p id={ids.nameHelp} className="text-xs text-muted-foreground">
              Registriamo nome, data, ora e indirizzo IP della risposta.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <Button type="button" className="h-11" disabled={!hydrated || pending} onClick={() => choose("approve")}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <ThumbsUp aria-hidden />}
              Approvo la proposta
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11 bg-background sm:px-6"
              disabled={!hydrated || pending}
              onClick={() => choose("reject")}
            >
              <ThumbsDown aria-hidden />
              Rifiuto
            </Button>
          </div>
        </form>
      ) : (
        showSummary && (
          <p className="flex items-center gap-2 border-t bg-muted/40 px-5 py-3.5 text-sm sm:px-6">
            {quote.response!.decision === "approvato" ? (
              <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
            ) : (
              <Info className="size-4 text-muted-foreground" aria-hidden />
            )}
            Proposta {quote.response!.decision === "approvato" ? "approvata" : "rifiutata"} il {quote.response!.at}
          </p>
        )
      )}

      <AlertDialog open={askOpen} onOpenChange={setAskOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ask === "reject" ? "Confermi il rifiuto?" : "Confermi l'approvazione?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {ask === "reject" ? "Rifiuta" : "Approva"} la proposta di {quote.amount} per il progetto {code}, a nome di{" "}
              <strong className="font-medium text-foreground">{name.trim()}</strong>.{" "}
              {ask === "reject"
                ? "Non procederemo con il progetto."
                : "Avvieremo le attività descritte."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-9">Annulla</AlertDialogCancel>
            <Button type="button" className="h-11 md:h-9" onClick={confirm}>
              {ask === "reject" ? "Sì, rifiuto" : "Sì, approvo"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
