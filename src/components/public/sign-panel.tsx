"use client";

import { CircleAlert, CircleCheck, Clock, Loader2, PenLine } from "lucide-react";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { signByTokenAction, type SignState } from "@/app/firma/[token]/actions";
import { SignaturePadField, type SignaturePadHandle } from "@/components/signature/signature-pad";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cleanPersonName, NAME_MAX, personNameError } from "@/domain/person-name";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

type Tone = "success" | "info" | "error";
const TONE: Record<Tone, string> = {
  success: "border-emerald-600/25 bg-emerald-500/8 text-emerald-900 dark:text-emerald-100",
  info: "border-border bg-muted/60 text-foreground",
  error: "border-destructive/30 bg-destructive/8 text-destructive",
};

function outcome(s: SignState, code: string): { tone: Tone; icon: typeof CircleCheck; title: string; body: string } | null {
  switch (s.kind) {
    case "ok":
      return {
        tone: "success",
        icon: CircleCheck,
        title: "Grazie, la scheda progetto è firmata",
        body: `Abbiamo registrato la sua firma per il progetto ${code}. Non serve fare altro: può chiudere questa pagina.`,
      };
    case "used":
      return {
        tone: "info",
        icon: CircleCheck,
        title: "Scheda progetto già firmata",
        body: "La firma per questa scheda progetto era già stata registrata. Non serve fare altro.",
      };
    case "expired":
      return { tone: "info", icon: Clock, title: "Link scaduto", body: "Ci contatti per ricevere un nuovo link per la firma." };
    case "not_found":
      return { tone: "error", icon: CircleAlert, title: "Link non valido", body: "Il link non è più valido. Ci contatti." };
    case "error":
      return { tone: "error", icon: CircleAlert, title: "Firma non registrata", body: s.error };
    default:
      return null;
  }
}

/**
 * Remote signing form on `/firma/<token>`: declaration, "Nome e cognome", the pad and
 * "Firma la scheda progetto" (disabled while the pad is empty). After the answer the form is replaced by
 * the outcome (errors keep the form so the customer can retry).
 */
export function SignPanel({
  token,
  code,
  declaration,
  conditionsHash,
}: {
  token: string;
  code: string;
  declaration: string;
  /** sha256 of the conditions shown above: the server refuses the signature if they changed since. */
  conditionsHash: string;
}) {
  const hydrated = useHydrated();
  const [state, dispatch, pending] = useActionState(signByTokenAction, { kind: "idle" });
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [padError, setPadError] = useState<string | null>(null);
  const [empty, setEmpty] = useState(true);
  const padRef = useRef<SignaturePadHandle>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const ids = { title: useId(), name: useId(), nameErr: useId(), help: useId() };

  useEffect(() => {
    if (state.kind !== "idle") bannerRef.current?.focus();
  }, [state]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const err = personNameError(name);
    if (err) {
      setNameError(err);
      nameRef.current?.focus();
      return;
    }
    const png = padRef.current?.toPng();
    if (!png) return setPadError("Firma nel riquadro prima di inviare");
    setPadError(null);
    const fd = new FormData();
    fd.set("token", token);
    fd.set("name", cleanPersonName(name));
    fd.set("signature", png);
    fd.set("conditionsHash", conditionsHash);
    startTransition(() => dispatch(fd));
  }

  const msg = outcome(state, code);
  const done = state.kind !== "idle" && state.kind !== "error";
  const banner = msg && (
    <div
      ref={bannerRef}
      tabIndex={-1}
      role="status"
      className={cn("flex gap-3 rounded-lg border p-4 text-sm outline-none", TONE[msg.tone])}
    >
      <msg.icon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-0.5">
        <p className="font-semibold">{msg.title}</p>
        <p className="opacity-90">{msg.body}</p>
      </div>
    </div>
  );

  return (
    <section aria-labelledby={ids.title} className="rounded-xl border bg-card p-5 shadow-xs sm:p-6" data-hydrated={hydrated}>
      <h2 id={ids.title} className="text-base font-semibold">
        Firma
      </h2>
      {done ? (
        <div className="mt-4">{banner}</div>
      ) : (
        <form onSubmit={submit} noValidate className="mt-4 space-y-5">
          {banner}
          <p className="rounded-lg bg-muted/60 p-3 text-sm font-medium text-pretty">{declaration}.</p>
          <div className="space-y-2">
            <Label htmlFor={ids.name}>Nome e cognome</Label>
            <Input
              ref={nameRef}
              id={ids.name}
              autoComplete="name"
              maxLength={NAME_MAX}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (nameError && !personNameError(e.target.value)) setNameError(null);
              }}
              aria-invalid={!!nameError || undefined}
              aria-describedby={nameError ? ids.nameErr : undefined}
              className="h-11 bg-background text-base sm:text-sm"
              disabled={pending}
            />
            {nameError && (
              <p id={ids.nameErr} className="text-sm text-destructive">
                {nameError}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">La sua firma</p>
            <SignaturePadField
              ref={padRef}
              disabled={pending}
              onEmptyChange={(e) => {
                setEmpty(e);
                if (!e) setPadError(null);
              }}
              hint="Firmi con il dito nel riquadro bianco"
            />
            {padError && (
              <p role="alert" className="text-sm text-destructive">
                {padError}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Button type="submit" className="h-12 w-full text-base" disabled={!hydrated || empty || pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <PenLine aria-hidden />}
              Firma la scheda progetto
            </Button>
            <p id={ids.help} className="text-xs text-muted-foreground">
              Registriamo nome, data, ora e indirizzo IP della firma.
            </p>
          </div>
        </form>
      )}
    </section>
  );
}
