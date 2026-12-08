"use client";

import { CircleCheck, Loader2, Paperclip, Send } from "lucide-react";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { refreshChallengeAction, submitTicketAction, type TicketFormState, type TicketFormValues } from "@/app/tickets/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  TICKET_CATEGORIES,
  TICKET_CATEGORY_HINTS,
  TICKET_CATEGORY_LABELS_CUSTOMER,
  TICKET_LIMITS as L,
} from "@/domain/tickets/types";
import { cn } from "@/lib/utils";
import { Banner, Field, FieldError, Honeypot } from "./form-bits";
import { usePow, type PowChallenge } from "./use-pow";

const EMPTY: TicketFormValues = {
  name: "",
  email: "",
  phone: "",
  company: "",
  domain: "",
  category: "",
  subject: "",
  description: "",
  blocking: false,
  privacy: false,
};

const MB = 1024 * 1024;

/** Quick check of the chosen files in the browser; the server repeats it (and checks the real type). */
function filesProblem(files: FileList | null): string | null {
  const list = Array.from(files ?? []).filter((f) => f.size > 0);
  if (list.length > L.files.count) return `Può allegare al massimo ${L.files.count} file`;
  if (list.some((f) => f.size > L.files.perFileBytes)) return `Ogni file può pesare al massimo ${L.files.perFileBytes / MB} MB`;
  if (list.reduce((n, f) => n + f.size, 0) > L.files.totalBytes) return `Gli allegati possono pesare al massimo ${L.files.totalBytes / MB} MB in tutto`;
  return null;
}

/**
 * The public request form. The antispam proof-of-work runs in the browser from the moment the page
 * is hydrated; the button waits for it. The outcome (always the same message) replaces the form.
 */
export function TicketForm({
  challenge,
  privacyUrl,
  supportEmail,
}: {
  challenge: PowChallenge;
  privacyUrl: string;
  /** Company email shown when JavaScript is off. */
  supportEmail: string;
}) {
  const [state, dispatch, pending] = useActionState<TicketFormState, FormData>(submitTicketAction, { kind: "idle" });
  const pow = usePow(challenge, refreshChallengeAction);
  const [fileError, setFileError] = useState<string | null>(null);
  const okRef = useRef<HTMLDivElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;

  const values = state.kind === "error" ? state.values : EMPTY;
  const errors = state.kind === "error" ? state.fieldErrors : {};
  const refreshAfterError = state.kind === "error" && state.refresh;

  useEffect(() => {
    if (refreshAfterError) void pow.refresh();
    // `state` is the trigger: every refused submission may have spent the challenge
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  useEffect(() => {
    if (state.kind === "ok") okRef.current?.focus();
    if (state.kind === "error") alertRef.current?.focus();
  }, [state]);

  if (state.kind === "ok") {
    return (
      <section
        ref={okRef}
        tabIndex={-1}
        role="status"
        aria-labelledby={id("done")}
        className="rounded-xl border bg-card p-6 text-center shadow-xs outline-none sm:p-8"
        data-testid="ticket-sent"
      >
        <CircleCheck className="mx-auto size-9 text-emerald-600 dark:text-emerald-400" aria-hidden />
        <h1 id={id("done")} className="mt-3 text-xl font-semibold tracking-tight">
          Controlli la sua email
        </h1>
        <p className="mx-auto mt-2 max-w-md text-pretty">
          Le abbiamo inviato un&apos;email a <strong className="break-all">{state.maskedEmail}</strong>: apra il link per confermare la richiesta.
          Se non la trova, controlli la cartella dello spam.
        </p>
        {state.attachmentsDropped && (
          <p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground text-pretty">
            Non siamo riusciti a salvare gli allegati: potrà inviarli rispondendo dalla pagina della richiesta.
          </p>
        )}
      </section>
    );
  }

  const antispamLabel = pow.failed ? "Verifica antispam non riuscita: ricarichi la pagina" : "Verifica antispam in corso…";
  const canSend = pow.ready && !pending;

  return (
    <form action={dispatch} noValidate className="relative space-y-6 rounded-xl border bg-card p-5 shadow-xs sm:p-6" aria-labelledby={id("title")}>
      <div>
        <h1 id={id("title")} className="text-xl font-semibold tracking-tight sm:text-2xl">
          Nuova richiesta di assistenza
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">I campi senza indicazione sono obbligatori.</p>
      </div>

      {state.kind === "error" && state.error && (
        <div ref={alertRef} tabIndex={-1} role="alert" className="outline-none">
          <Banner tone="error">{state.error}</Banner>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={id("name")} label="Nome e cognome" error={errors.name}>
          {(a) => (
            <Input id={id("name")} name="name" defaultValue={values.name} autoComplete="name" maxLength={L.name} aria-describedby={a.describedBy} aria-invalid={a.invalid} />
          )}
        </Field>
        <Field id={id("email")} label="Email" error={errors.email}>
          {(a) => (
            <Input id={id("email")} name="email" type="email" inputMode="email" defaultValue={values.email} autoComplete="email" maxLength={L.email} aria-describedby={a.describedBy} aria-invalid={a.invalid} />
          )}
        </Field>
        <Field id={id("phone")} label="Telefono" optional error={errors.phone}>
          {(a) => (
            <Input id={id("phone")} name="phone" type="tel" defaultValue={values.phone} autoComplete="tel" maxLength={L.phone} aria-describedby={a.describedBy} aria-invalid={a.invalid} />
          )}
        </Field>
        <Field id={id("company")} label="Azienda" optional error={errors.company}>
          {(a) => (
            <Input id={id("company")} name="company" defaultValue={values.company} autoComplete="organization" maxLength={L.company} aria-describedby={a.describedBy} aria-invalid={a.invalid} />
          )}
        </Field>
      </div>

      <Field id={id("domain")} label="Sito o dominio interessato" optional hint="Per esempio www.example.com" error={errors.domain}>
        {(a) => (
          <Input id={id("domain")} name="domain" defaultValue={values.domain} autoComplete="url" autoCapitalize="none" spellCheck={false} aria-describedby={a.describedBy} aria-invalid={a.invalid} />
        )}
      </Field>

      <fieldset aria-describedby={errors.category ? id("category-err") : undefined} className="min-w-0">
        <legend className="mb-2 text-sm font-medium">Di cosa si tratta?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {TICKET_CATEGORIES.map((c) => (
            <label
              key={c}
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border bg-background p-3 text-sm transition-colors hover:bg-muted/50",
                "has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                errors.category && "border-destructive/50",
              )}
            >
              <input
                type="radio"
                name="category"
                value={c}
                defaultChecked={values.category === c}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <span className="min-w-0">
                <span className="block font-medium">{TICKET_CATEGORY_LABELS_CUSTOMER[c]}</span>
                <span className="mt-0.5 block text-muted-foreground">{TICKET_CATEGORY_HINTS[c]}</span>
              </span>
            </label>
          ))}
        </div>
        <FieldError id={id("category-err")} message={errors.category} />
      </fieldset>

      <Field id={id("subject")} label="Oggetto" hint={`Da ${L.subject.min} a ${L.subject.max} caratteri`} error={errors.subject}>
        {(a) => (
          <Input id={id("subject")} name="subject" defaultValue={values.subject} maxLength={L.subject.max} aria-describedby={a.describedBy} aria-invalid={a.invalid} />
        )}
      </Field>

      <Field id={id("description")} label="Descrizione" hint={`Ci racconti cosa è successo e da quando. Almeno ${L.description.min} caratteri.`} error={errors.description}>
        {(a) => (
          <Textarea id={id("description")} name="description" rows={6} defaultValue={values.description} maxLength={L.description.max} aria-describedby={a.describedBy} aria-invalid={a.invalid} />
        )}
      </Field>

      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
        <input type="checkbox" name="blocking" defaultChecked={values.blocking} className="mt-0.5 size-4 shrink-0 accent-primary" />
        <span>Il problema blocca il mio lavoro / il sito è fermo</span>
      </label>

      <Field
        id={id("attachments")}
        label="Allegati"
        optional
        hint={`Fino a ${L.files.count} immagini o PDF, ${L.files.perFileBytes / MB} MB ciascuno.`}
        error={fileError ?? errors.attachments}
      >
        {(a) => (
          <div className="flex items-center gap-2">
            <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <Input
              id={id("attachments")}
              name="attachments"
              type="file"
              multiple
              accept="image/png,image/jpeg,image/gif,image/webp,application/pdf"
              onChange={(e) => setFileError(filesProblem(e.currentTarget.files))}
              aria-describedby={a.describedBy}
              aria-invalid={a.invalid}
              className="h-auto min-h-11 py-1.5 file:mr-3"
            />
          </div>
        )}
      </Field>
      {state.kind === "error" && <p className="-mt-3 text-xs text-muted-foreground">Dopo un errore gli allegati vanno scelti di nuovo.</p>}

      <div>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="privacy"
            defaultChecked={values.privacy}
            aria-describedby={errors.privacy ? id("privacy-err") : undefined}
            aria-invalid={!!errors.privacy}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          <span>
            Ho letto{" "}
            {privacyUrl ? (
              <a href={privacyUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                l&apos;informativa sulla privacy
              </a>
            ) : (
              "l'informativa sulla privacy"
            )}{" "}
            e acconsento al trattamento dei miei dati per rispondere a questa richiesta.
          </span>
        </label>
        <FieldError id={id("privacy-err")} message={errors.privacy} />
      </div>

      <Honeypot />
      <input type="hidden" name="challenge" value={pow.challenge} />
      <input type="hidden" name="nonce" value={pow.nonce} />

      <div className="space-y-2">
        <Button type="submit" size="lg" disabled={!canSend} className="h-11 w-full text-base sm:w-auto sm:min-w-56">
          {pending ? (
            <>
              <Loader2 className="animate-spin" aria-hidden /> Invio in corso…
            </>
          ) : pow.ready ? (
            <>
              <Send aria-hidden /> Invia la richiesta
            </>
          ) : (
            <>
              {!pow.failed && <Loader2 className="animate-spin" aria-hidden />} {antispamLabel}
            </>
          )}
        </Button>
        <noscript>
          <Banner tone="info">
            Per inviare la richiesta da questa pagina serve JavaScript (è la nostra verifica antispam).
            {supportEmail ? (
              <>
                {" "}
                Può scriverci a <a href={`mailto:${supportEmail}`} className="underline underline-offset-4">{supportEmail}</a>.
              </>
            ) : null}
          </Banner>
        </noscript>
      </div>
    </form>
  );
}
