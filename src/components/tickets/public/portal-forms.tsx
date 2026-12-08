"use client";

import { CircleCheck, Loader2, Paperclip, RotateCcw, Send, ThumbsUp } from "lucide-react";
import { useActionState, useId, useState } from "react";
import { confirmAction, csatAction, reopenAction, replyAction, resolveAction, type PortalState } from "@/app/tickets/[token]/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { TICKET_LIMITS as L } from "@/domain/tickets/types";
import { cn } from "@/lib/utils";
import { Banner, Field } from "./form-bits";

const IDLE: PortalState = { kind: "idle" };

/** Result line under a form: `role="status"` for success, `role="alert"` for a refusal. */
function Outcome({ state }: { state: PortalState }) {
  if (state.kind === "ok") {
    return (
      <p role="status" className="flex items-start gap-2 text-sm text-emerald-800 dark:text-emerald-300">
        <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        {state.message}
      </p>
    );
  }
  if (state.kind === "error" && state.error) {
    return (
      <div role="alert">
        <Banner tone="error">{state.error}</Banner>
      </div>
    );
  }
  return null;
}

/** «Confermo la richiesta»: a POST, never a GET (mail filters open links). */
export function ConfirmForm({ token }: { token: string }) {
  const [state, dispatch, pending] = useActionState<PortalState, FormData>(confirmAction, IDLE);
  return (
    <form action={dispatch} className="space-y-3">
      <input type="hidden" name="token" value={token} />
      <Button type="submit" size="lg" disabled={pending} className="h-11 w-full text-base sm:w-auto sm:min-w-56" data-testid="portal-confirm">
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <CircleCheck aria-hidden />} Confermo la richiesta
      </Button>
      <Outcome state={state} />
    </form>
  );
}

const MB = 1024 * 1024;

function filesProblem(files: FileList | null): string | null {
  const list = Array.from(files ?? []).filter((f) => f.size > 0);
  if (list.length > L.files.count) return `Può allegare al massimo ${L.files.count} file`;
  if (list.some((f) => f.size > L.files.perFileBytes)) return `Ogni file può pesare al massimo ${L.files.perFileBytes / MB} MB`;
  if (list.reduce((n, f) => n + f.size, 0) > L.files.totalBytes) return `Gli allegati possono pesare al massimo ${L.files.totalBytes / MB} MB in tutto`;
  return null;
}

export function ReplyForm({ token }: { token: string }) {
  const [state, dispatch, pending] = useActionState<PortalState, FormData>(replyAction, IDLE);
  const [fileError, setFileError] = useState<string | null>(null);
  const uid = useId();
  const errors = state.kind === "error" ? state.fieldErrors : {};
  return (
    <form action={dispatch} noValidate className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <Field id={`${uid}-body`} label="Scriva un messaggio" error={errors.body}>
        {(a) => <Textarea id={`${uid}-body`} name="body" rows={5} maxLength={L.reply.max} aria-describedby={a.describedBy} aria-invalid={a.invalid} />}
      </Field>
      <Field
        id={`${uid}-files`}
        label="Allegati"
        optional
        hint={`Fino a ${L.files.count} immagini o PDF, ${L.files.perFileBytes / MB} MB ciascuno.`}
        error={fileError ?? errors.attachments}
      >
        {(a) => (
          <div className="flex items-center gap-2">
            <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <Input
              id={`${uid}-files`}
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
      <Button type="submit" disabled={pending} className="h-11 w-full sm:w-auto sm:min-w-44" data-testid="portal-reply-send">
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />} Invia il messaggio
      </Button>
      <Outcome state={state} />
    </form>
  );
}

/** «Il problema è risolto». */
export function ResolveForm({ token }: { token: string }) {
  const [state, dispatch, pending] = useActionState<PortalState, FormData>(resolveAction, IDLE);
  return (
    <form action={dispatch} className="space-y-2">
      <input type="hidden" name="token" value={token} />
      <Button type="submit" variant="outline" disabled={pending} className="h-11 w-full sm:w-auto" data-testid="portal-resolve">
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <ThumbsUp aria-hidden />} Il problema è risolto
      </Button>
      <Outcome state={state} />
    </form>
  );
}

/** «Non è risolto: riapri». */
export function ReopenForm({ token }: { token: string }) {
  const [state, dispatch, pending] = useActionState<PortalState, FormData>(reopenAction, IDLE);
  return (
    <form action={dispatch} className="space-y-2">
      <input type="hidden" name="token" value={token} />
      <Button type="submit" variant="outline" disabled={pending} className="h-11 w-full sm:w-auto" data-testid="portal-reopen">
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />} Non è risolto: riapri
      </Button>
      <Outcome state={state} />
    </form>
  );
}

const RATING_WORDS = ["", "Per niente soddisfatto", "Poco soddisfatto", "Abbastanza soddisfatto", "Soddisfatto", "Molto soddisfatto"];

/** Rating 1-5 with an optional comment. `preselect` comes from the `?voto=n` link of the email, but still needs the POST. */
export function CsatForm({ token, preselect }: { token: string; preselect: number | null }) {
  const [state, dispatch, pending] = useActionState<PortalState, FormData>(csatAction, IDLE);
  const uid = useId();
  const errors = state.kind === "error" ? state.fieldErrors : {};
  return (
    <form action={dispatch} noValidate className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <fieldset aria-describedby={errors.rating ? `${uid}-rating-err` : undefined}>
        <legend className="mb-2 text-sm font-medium">Come valuta l&apos;assistenza ricevuta?</legend>
        <div className="grid grid-cols-5 gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <label
              key={n}
              className={cn(
                "flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-lg border bg-background px-1 py-2 text-center text-lg font-semibold transition-colors hover:bg-muted/50",
                "has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
              )}
            >
              <input type="radio" name="rating" value={n} defaultChecked={preselect === n} className="sr-only" />
              {n}
              <span className="sr-only"> su 5: {RATING_WORDS[n]}</span>
            </label>
          ))}
        </div>
        <p className="mt-1.5 flex justify-between text-xs text-muted-foreground">
          <span>1 = per niente soddisfatto</span>
          <span>5 = molto soddisfatto</span>
        </p>
        {errors.rating && (
          <p id={`${uid}-rating-err`} className="mt-1.5 text-sm text-destructive">
            {errors.rating}
          </p>
        )}
      </fieldset>
      <Field id={`${uid}-comment`} label="Un commento" optional error={errors.comment}>
        {(a) => <Textarea id={`${uid}-comment`} name="comment" rows={3} maxLength={L.csatComment} aria-describedby={a.describedBy} aria-invalid={a.invalid} />}
      </Field>
      <Button type="submit" disabled={pending} className="h-11 w-full sm:w-auto sm:min-w-44" data-testid="portal-csat-send">
        {pending && <Loader2 className="animate-spin" aria-hidden />} Invia il voto
      </Button>
      <Outcome state={state} />
    </form>
  );
}
