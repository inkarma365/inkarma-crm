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
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/api-settings";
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
  const t = useT(messages);
  async function copy() {
    try {
      await navigator.clipboard.writeText(created.plaintext);
      toast.success(t("newKey.copiedToast"));
    } catch {
      toast.error(t("newKey.copyFailed"));
    }
  }
  return (
    <div className="grid gap-4">
      <UnsavedGuard
        dirty
        title={t("newKey.guardTitle")}
        description={t("newKey.guardText")}
      />
      <DialogHeader>
        <DialogTitle>{t("newKey.createdTitle", { name: created.name })}</DialogTitle>
        <DialogDescription>{t("newKey.createdText")}</DialogDescription>
      </DialogHeader>
      <div className="flex gap-2">
        <Input readOnly aria-label={t("newKey.keyLabel")} data-testid="new-api-key" className={cn(CONTROL, "font-mono text-xs")} value={created.plaintext} onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" variant="outline" className="h-11 shrink-0 md:h-9" onClick={copy}>
          <Copy aria-hidden />
          {t("newKey.copy")}
        </Button>
      </div>
      <DialogFooter>
        <Button type="button" className="h-11 md:h-8" onClick={onDone}>
          {t("newKey.done")}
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
  const t = useT(messages);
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
        <DialogTitle>{t("newKey.title")}</DialogTitle>
        <DialogDescription>
          {t("newKey.description")}
        </DialogDescription>
      </DialogHeader>

      {active.length === 0 ? (
        <p className="text-sm text-destructive">{t("newKey.noAccount")}</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t("newKey.name")}>
              {(id) => <Input id={id} className={CONTROL} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoFocus />}
            </FormField>
            <FormField label={t("newKey.account")}>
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
          <FormField label={t("newKey.note")}>
            {(id) => <Textarea id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />}
          </FormField>

          <fieldset className="grid gap-3">
            <legend className="text-sm font-semibold">{t("newKey.permissions")}</legend>
            <div role="group" aria-label={t("newKey.presetLabel")} className="flex flex-wrap gap-2">
              {PRESET_OPTIONS.map((p) => (
                <Button
                  key={p.key}
                  type="button"
                  variant={preset === p.key ? "default" : "outline"}
                  aria-pressed={preset === p.key}
                  className="h-11 md:h-8"
                  onClick={() => setScopes([...p.scopes])}
                >
                  {t(`preset.${p.key}`)}
                </Button>
              ))}
              <Button type="button" variant={preset === "custom" ? "default" : "outline"} aria-pressed={preset === "custom"} className="h-11 md:h-8" disabled>
                {t("preset.custom")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("newKey.presetHint")}
            </p>
            <ScopePicker selected={scopes} onChange={setScopes} />
          </fieldset>

          {separation && (
            <div role="alert" className="grid gap-2 rounded-lg border border-amber-600/40 bg-amber-500/10 p-3 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <TriangleAlert className="size-4 shrink-0" aria-hidden />
                {t("newKey.riskTitle")}
              </p>
              <p>
                {t("newKey.riskWith")} <code className="font-mono text-xs">mail:read</code> {t("newKey.riskTogether")} <code className="font-mono text-xs">jobs:notify</code>,{" "}
                <code className="font-mono text-xs">files:share</code> {t("newKey.riskOr")} <code className="font-mono text-xs">customers:contact</code>{t("newKey.riskText")}
              </p>
              <CheckRow label={t("newKey.riskConfirm")} checked={confirmed} onChange={setConfirmed} />
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t("newKey.expiry")} hint={t("newKey.expiryHint", { days: defaultDays, max: maxDays })}>
              {(id, d) => (
                <Input id={id} aria-describedby={d} className={CONTROL} type="number" inputMode="numeric" min={1} max={maxDays} value={days} onChange={(e) => setDays(Number(e.target.value))} />
              )}
            </FormField>
            <FormField label={t("newKey.ips")} hint={t("newKey.ipsHint")}>
              {(id, d) => <Textarea id={id} aria-describedby={d} value={cidrs} onChange={(e) => setCidrs(e.target.value)} rows={2} className="font-mono text-xs" />}
            </FormField>
          </div>

          <fieldset className="grid gap-3">
            <legend className="text-sm font-semibold">{t("newKey.limits")}</legend>
            <QuotaFields value={quotas} max={defaults} onChange={setQuotas} />
          </fieldset>
        </>
      )}

      <FormError error={error} />
      <DialogFooter>
        <Button type="submit" className="h-11 md:h-8" disabled={busy || active.length === 0 || !name.trim() || scopes.length === 0 || (separation && !confirmed)}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          {t("newKey.create")}
        </Button>
      </DialogFooter>
    </form>
  );
}
