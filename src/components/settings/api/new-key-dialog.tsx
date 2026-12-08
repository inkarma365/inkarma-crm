"use client";

import { Copy, Loader2, TriangleAlert } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createKeyAction } from "@/app/(app)/impostazioni/api/actions";
import { CheckRow, CONTROL, FormError, FormField, NativeSelect } from "@/components/mail/settings/fields";
import { UnsavedGuard } from "@/components/shell/unsaved-guard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { needsSeparationWarning } from "@/server/api/scopes";
import type { AccountView } from "./accounts-card";
import { QuotaFields, quotaDiff, type QuotaValues } from "./quota-fields";
import { PRESET_OPTIONS, presetOf, ScopePicker } from "./scope-picker";
import { cn } from "@/lib/utils";

export function splitCidrs(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

type Created = { plaintext: string; name: string };

/** "Nuova chiave": preset or scopes, expiry, CIDR and quotas; the secret is shown once, with Copia. */
export function NewKeyDialog({
  open,
  onOpenChange,
  accounts,
  defaults,
  defaultDays,
  maxDays,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  accounts: AccountView[];
  defaults: QuotaValues;
  defaultDays: number;
  maxDays: number;
}) {
  const [created, setCreated] = useState<Created | null>(null);
  const change = (o: boolean) => {
    if (!o) setCreated(null);
    onOpenChange(o);
  };
  const hold = (e: Event) => created && e.preventDefault();
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
        showCloseButton={!created}
        onInteractOutside={hold}
        onEscapeKeyDown={hold}
      >
        {created ? (
          <SecretStep created={created} onDone={() => change(false)} />
        ) : (
          open && <NewKeyForm accounts={accounts} defaults={defaults} defaultDays={defaultDays} maxDays={maxDays} onCreated={setCreated} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SecretStep({ created, onDone }: { created: Created; onDone: () => void }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(created.plaintext);
      toast.success("Chiave copiata");
    } catch {
      toast.error("Copia non riuscita: seleziona e copia a mano");
    }
  }
  return (
    <div className="grid gap-4">
      <UnsavedGuard
        dirty
        title="Chiave non ancora copiata?"
        description="La chiave non verrà più mostrata. Se esci ora dovrai crearne un'altra."
      />
      <DialogHeader>
        <DialogTitle>Chiave «{created.name}» creata</DialogTitle>
        <DialogDescription>Copiala adesso e custodiscila: non potrai più rivederla, né recuperarla. Se la perdi, creane una nuova.</DialogDescription>
      </DialogHeader>
      <div className="flex gap-2">
        <Input readOnly aria-label="Chiave API" data-testid="new-api-key" className={cn(CONTROL, "font-mono text-xs")} value={created.plaintext} onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" variant="outline" className="h-11 shrink-0 md:h-9" onClick={copy}>
          <Copy aria-hidden />
          Copia
        </Button>
      </div>
      <DialogFooter>
        <Button type="button" className="h-11 md:h-8" onClick={onDone}>
          Ho copiato la chiave
        </Button>
      </DialogFooter>
    </div>
  );
}

function NewKeyForm({
  accounts,
  defaults,
  defaultDays,
  maxDays,
  onCreated,
}: {
  accounts: AccountView[];
  defaults: QuotaValues;
  defaultDays: number;
  maxDays: number;
  onCreated: (c: Created) => void;
}) {
  const active = accounts.filter((a) => a.active);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [userId, setUserId] = useState(active[0]?.id ?? "");
  const [scopes, setScopes] = useState<string[]>([...PRESET_OPTIONS[0].scopes]);
  const [days, setDays] = useState(defaultDays);
  const [cidrs, setCidrs] = useState("");
  const [quotas, setQuotas] = useState<QuotaValues>(defaults);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const preset = presetOf(scopes);
  const separation = needsSeparationWarning(scopes);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await createKeyAction({
        name,
        note: note.trim() || undefined,
        userId,
        scopes,
        expiresInDays: days,
        allowedCidrs: splitCidrs(cidrs),
        quotas: quotaDiff(quotas, defaults),
        confirmSeparation: separation ? confirmed : undefined,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      onCreated({ plaintext: r.plaintext, name: name.trim() });
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Nuova chiave</DialogTitle>
        <DialogDescription>
          Agisce come l&apos;account di servizio scelto, con al massimo gli scope che selezioni. Non potrai allargarli dopo: per averne di più serve una chiave nuova.
        </DialogDescription>
      </DialogHeader>

      {active.length === 0 ? (
        <p className="text-sm text-destructive">Crea prima un account di servizio attivo.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Nome">
              {(id) => <Input id={id} className={CONTROL} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoFocus />}
            </FormField>
            <FormField label="Account di servizio">
              {(id) => (
                <NativeSelect id={id} value={userId} onChange={(e) => setUserId(e.target.value)}>
                  {active.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
          </div>
          <FormField label="Nota (facoltativa)">
            {(id) => <Textarea id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />}
          </FormField>

          <fieldset className="grid gap-3">
            <legend className="text-sm font-semibold">Permessi</legend>
            <div role="group" aria-label="Preset" className="flex flex-wrap gap-2">
              {PRESET_OPTIONS.map((p) => (
                <Button
                  key={p.key}
                  type="button"
                  variant={preset === p.key ? "default" : "outline"}
                  aria-pressed={preset === p.key}
                  className="h-11 md:h-8"
                  onClick={() => setScopes([...p.scopes])}
                >
                  {p.label}
                </Button>
              ))}
              <Button type="button" variant={preset === "custom" ? "default" : "outline"} aria-pressed={preset === "custom"} className="h-11 md:h-8" disabled>
                Personalizzato
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Sola lettura: tutte le letture tranne posta e documenti dei clienti. Operativo: in più le scritture ordinarie. Gli scope a rischio alto si scelgono solo a mano.
            </p>
            <ScopePicker selected={scopes} onChange={setScopes} />
          </fieldset>

          {separation && (
            <div role="alert" className="grid gap-2 rounded-lg border border-amber-600/40 bg-amber-500/10 p-3 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <TriangleAlert className="size-4 shrink-0" aria-hidden />
                Posta e contatto con terzi nella stessa chiave
              </p>
              <p>
                Con <code className="font-mono text-xs">mail:read</code> insieme a <code className="font-mono text-xs">jobs:notify</code>,{" "}
                <code className="font-mono text-xs">files:share</code> o <code className="font-mono text-xs">customers:contact</code>, un testo ostile in un&apos;email potrebbe spingere l&apos;agente a scrivere a qualcuno (prompt injection). Meglio due chiavi separate.
              </p>
              <CheckRow label="Ho capito il rischio e voglio creare comunque questa chiave" checked={confirmed} onChange={setConfirmed} />
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Scadenza (giorni)" hint={`Predefinita ${defaultDays}, massimo ${maxDays}`}>
              {(id, d) => (
                <Input id={id} aria-describedby={d} className={CONTROL} type="number" inputMode="numeric" min={1} max={maxDays} value={days} onChange={(e) => setDays(Number(e.target.value))} />
              )}
            </FormField>
            <FormField label="Indirizzi IP consentiti (facoltativo)" hint="Uno per riga o separati da virgola: IPv4, IPv6 o CIDR. Vuoto = da qualsiasi indirizzo.">
              {(id, d) => <Textarea id={id} aria-describedby={d} value={cidrs} onChange={(e) => setCidrs(e.target.value)} rows={2} className="font-mono text-xs" />}
            </FormField>
          </div>

          <fieldset className="grid gap-3">
            <legend className="text-sm font-semibold">Limiti giornalieri</legend>
            <QuotaFields value={quotas} max={defaults} onChange={setQuotas} />
          </fieldset>
        </>
      )}

      <FormError error={error} />
      <DialogFooter>
        <Button type="submit" className="h-11 md:h-8" disabled={busy || active.length === 0 || !name.trim() || scopes.length === 0 || (separation && !confirmed)}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          Crea chiave
        </Button>
      </DialogFooter>
    </form>
  );
}
