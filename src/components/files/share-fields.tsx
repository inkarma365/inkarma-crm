"use client";

import { Plus, X } from "lucide-react";
import { useId, useRef, type KeyboardEvent } from "react";
import { CustomerPicker } from "@/components/intake/customer-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ExpiryPicker } from "./expiry-picker";
import { addRecipients, isEmail, MAX_RECIPIENTS, type DraftErrors, type ShareDraft } from "./share-draft";

/**
 * The fields shared by "Condividi" and "Nuovo trasferimento": title, expiry, password, recipients,
 * message, linked customer, notifications. Controlled: the parent owns the draft.
 */
export function ShareFields({
  draft,
  onChange,
  errors,
  disabled,
  mode,
  now,
}: {
  draft: ShareDraft;
  onChange: (patch: Partial<ShareDraft>) => void;
  errors: DraftErrors;
  disabled?: boolean;
  mode: "link" | "transfer";
  now: Date;
}) {
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const recipientsRef = useRef<HTMLInputElement>(null);
  const customerEmail = draft.customer?.email?.trim().toLowerCase() ?? "";
  const canSuggest = customerEmail !== "" && isEmail(customerEmail) && !draft.recipients.includes(customerEmail);

  function commitRecipients(text: string, keepInvalid = true) {
    const { list, invalid } = addRecipients(draft.recipients, text);
    onChange({ recipients: list, recipientInput: keepInvalid ? invalid.join(" ") : "" });
  }
  function onRecipientKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === "," || e.key === ";" || e.key === " ") {
      if (draft.recipientInput.trim()) {
        e.preventDefault();
        commitRecipients(draft.recipientInput);
      } else if (e.key === "Enter") e.preventDefault(); // never submit the form from an empty box
    } else if (e.key === "Backspace" && draft.recipientInput === "" && draft.recipients.length > 0) {
      onChange({ recipients: draft.recipients.slice(0, -1) });
    }
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor={id("title")}>Titolo</Label>
        <Input
          id={id("title")}
          value={draft.title}
          onChange={(e) => onChange({ title: e.target.value })}
          maxLength={200}
          aria-invalid={errors.title ? true : undefined}
          aria-describedby={errors.title ? id("title-err") : undefined}
          className="h-11 md:h-9"
          disabled={disabled}
          autoComplete="off"
        />
        {errors.title && (
          <p id={id("title-err")} role="alert" className="text-sm text-destructive">
            {errors.title}
          </p>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2 sm:gap-4">
        <ExpiryPicker id={id("expiry")} value={draft.expiry} onChange={(expiry) => onChange({ expiry })} now={now} error={errors.expiry} disabled={disabled} />

        <div className="grid content-start gap-2">
          <Label htmlFor={id("password")}>Password (facoltativa)</Label>
          <Input
            id={id("password")}
            type="password"
            value={draft.password}
            onChange={(e) => onChange({ password: e.target.value })}
            autoComplete="new-password"
            maxLength={128}
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={id("password-hint")}
            className="h-11 md:h-9"
            disabled={disabled}
          />
          {errors.password ? (
            <p id={id("password-hint")} role="alert" className="text-sm text-destructive">
              {errors.password}
            </p>
          ) : (
            <p id={id("password-hint")} className="text-xs text-muted-foreground">
              Almeno 6 caratteri. Comunicala tu al destinatario: non viene scritta nell&apos;email.
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-2">
        <Label htmlFor={id("recipients")}>Invia per email a (facoltativo)</Label>
        <div
          className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-lg border border-input px-2 py-1.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 md:min-h-9 dark:bg-input/30"
          onClick={() => recipientsRef.current?.focus()}
        >
          {draft.recipients.map((email) => (
            <span key={email} className="inline-flex min-h-7 max-w-full items-center gap-1 rounded-full bg-muted py-0.5 pr-1 pl-2.5 text-sm">
              <span className="truncate">{email}</span>
              <button
                type="button"
                aria-label={`Togli ${email}`}
                disabled={disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange({ recipients: draft.recipients.filter((x) => x !== email) });
                }}
                className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </span>
          ))}
          <input
            ref={recipientsRef}
            id={id("recipients")}
            type="email"
            inputMode="email"
            autoComplete="off"
            enterKeyHint="done"
            value={draft.recipientInput}
            onChange={(e) => {
              const v = e.target.value;
              // a pasted list: turn it into chips right away
              if (/[,;\s]/.test(v.trim())) commitRecipients(v);
              else onChange({ recipientInput: v });
            }}
            onKeyDown={onRecipientKey}
            onBlur={() => draft.recipientInput.trim() && commitRecipients(draft.recipientInput)}
            disabled={disabled || draft.recipients.length >= MAX_RECIPIENTS}
            aria-invalid={errors.recipients ? true : undefined}
            aria-describedby={errors.recipients ? id("recipients-err") : undefined}
            placeholder={draft.recipients.length === 0 ? "nome@esempio.it" : ""}
            className="min-w-40 flex-1 bg-transparent py-1 text-base outline-none placeholder:text-muted-foreground md:text-sm"
          />
        </div>
        {errors.recipients ? (
          <p id={id("recipients-err")} role="alert" className="text-sm text-destructive">
            {errors.recipients}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">Ognuno riceve un link personale: così vedi chi ha scaricato. Massimo {MAX_RECIPIENTS} indirizzi.</p>
        )}
        {canSuggest && (
          <Button type="button" variant="outline" size="sm" className="h-11 w-fit md:h-8" disabled={disabled} onClick={() => onChange({ recipients: [...draft.recipients, customerEmail] })}>
            <Plus aria-hidden />
            Aggiungi {customerEmail}
          </Button>
        )}
      </div>

      <div className="grid gap-2">
        <Label htmlFor={id("message")}>Messaggio (facoltativo)</Label>
        <Textarea id={id("message")} rows={3} maxLength={2000} value={draft.message} onChange={(e) => onChange({ message: e.target.value })} disabled={disabled} />
      </div>

      <div className="grid gap-2">
        <Label>Cliente collegato (facoltativo)</Label>
        <CustomerPicker value={draft.customer} onChange={(customer) => onChange({ customer })} />
      </div>

      <div className="grid gap-1">
        <div className="flex min-h-11 items-center gap-3 md:min-h-9">
          <Switch id={id("notify")} checked={draft.notifyOnDownload} onCheckedChange={(v) => onChange({ notifyOnDownload: v })} disabled={disabled} />
          <Label htmlFor={id("notify")} className="flex-1 cursor-pointer font-normal">
            Avvisami quando scaricano
          </Label>
        </div>
        {mode === "transfer" && (
          <div className="grid gap-0.5">
            <div className="flex min-h-11 items-center gap-3 md:min-h-9">
              <Switch
                id={id("delete")}
                checked={draft.deleteFilesOnExpiry}
                onCheckedChange={(v) => onChange({ deleteFilesOnExpiry: v })}
                disabled={disabled || draft.expiry.preset === "mai"}
              />
              <Label htmlFor={id("delete")} className="flex-1 cursor-pointer font-normal">
                Elimina i file alla scadenza
              </Label>
            </div>
            <p className="pl-[44px] text-xs text-muted-foreground">
              {draft.expiry.preset === "mai" ? "Senza scadenza i file restano finché non elimini il trasferimento." : "Libera spazio: dopo la scadenza i file non si recuperano più."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
