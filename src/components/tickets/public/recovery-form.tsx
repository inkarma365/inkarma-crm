"use client";

import { CircleCheck, Loader2, Mail } from "lucide-react";
import { useActionState, useEffect, useId, useRef } from "react";
import { refreshChallengeAction, requestRecoveryAction, type RecoveryState } from "@/app/tickets/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Banner, Field, Honeypot } from "./form-bits";
import { usePow, type PowChallenge } from "./use-pow";

/** `/tickets/recupera`: the same answer whether or not the address has requests. */
export function RecoveryForm({ challenge, supportEmail }: { challenge: PowChallenge; supportEmail: string }) {
  const [state, dispatch, pending] = useActionState<RecoveryState, FormData>(requestRecoveryAction, { kind: "idle" });
  const pow = usePow(challenge, refreshChallengeAction);
  const doneRef = useRef<HTMLDivElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const emailId = `${uid}-email`;

  useEffect(() => {
    if (state.kind === "error" && state.refresh) void pow.refresh();
    // `state` is the trigger: a refused request may have spent the challenge
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  useEffect(() => {
    if (state.kind === "ok") doneRef.current?.focus();
    if (state.kind === "error") alertRef.current?.focus();
  }, [state]);

  if (state.kind === "ok") {
    return (
      <section ref={doneRef} tabIndex={-1} role="status" className="rounded-xl border bg-card p-6 text-center shadow-xs outline-none sm:p-8" data-testid="recovery-sent">
        <CircleCheck className="mx-auto size-9 text-emerald-600 dark:text-emerald-400" aria-hidden />
        <h1 className="mt-3 text-xl font-semibold tracking-tight">Richiesta ricevuta</h1>
        <p className="mx-auto mt-2 max-w-md text-pretty">
          Se ci sono richieste aperte associate a questo indirizzo, le abbiamo inviato un&apos;email con i link. Se non la trova, controlli la cartella dello spam.
        </p>
      </section>
    );
  }

  const errors = state.kind === "error" ? state.fieldErrors : {};
  return (
    <form action={dispatch} noValidate className="relative space-y-5 rounded-xl border bg-card p-5 shadow-xs sm:p-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Ritrovi le sue richieste</h1>
        <p className="mt-1 text-sm text-muted-foreground text-pretty">
          Scriva l&apos;indirizzo email che ha usato: le invieremo i link delle sue richieste degli ultimi 90 giorni.
        </p>
      </div>
      {state.kind === "error" && state.error && (
        <div ref={alertRef} tabIndex={-1} role="alert" className="outline-none">
          <Banner tone="error">{state.error}</Banner>
        </div>
      )}
      <Field id={emailId} label="Email" error={errors.email}>
        {(a) => (
          <Input
            id={emailId}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            defaultValue={state.kind === "error" ? state.email : ""}
            aria-describedby={a.describedBy}
            aria-invalid={a.invalid}
          />
        )}
      </Field>
      <Honeypot />
      <input type="hidden" name="challenge" value={pow.challenge} />
      <input type="hidden" name="nonce" value={pow.nonce} />
      <Button type="submit" size="lg" disabled={!pow.ready || pending} className="h-11 w-full text-base sm:w-auto sm:min-w-56">
        {pending ? (
          <>
            <Loader2 className="animate-spin" aria-hidden /> Invio in corso…
          </>
        ) : pow.ready ? (
          <>
            <Mail aria-hidden /> Invia i link
          </>
        ) : (
          <>
            {!pow.failed && <Loader2 className="animate-spin" aria-hidden />} {pow.failed ? "Verifica antispam non riuscita: ricarichi la pagina" : "Verifica antispam in corso…"}
          </>
        )}
      </Button>
      <noscript>
        <Banner tone="info">
          Serve JavaScript per la verifica antispam.
          {supportEmail ? (
            <>
              {" "}
              Può scriverci a <a href={`mailto:${supportEmail}`} className="underline underline-offset-4">{supportEmail}</a>.
            </>
          ) : null}
        </Banner>
      </noscript>
    </form>
  );
}
