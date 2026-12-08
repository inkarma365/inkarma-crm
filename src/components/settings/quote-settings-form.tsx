"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { saveQuoteSettingsAction } from "@/app/(app)/impostazioni/preventivi/actions";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { QuoteSettings } from "@/domain/defaults";
import { QUOTE_NOTE_MAX, QUOTE_VALIDITY_MAX, quoteSettingsSchema, VAT_RATE_MAX } from "@/domain/settings-validation";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

type Errors = Partial<Record<keyof QuoteSettings, string>>;

/** Impostazioni › Preventivi: amount note, printed validity and the default way of sending. */
export function QuoteSettingsForm({ initial }: { initial: QuoteSettings }) {
  const [saved, setSaved] = useState(initial);
  const [amountNote, setAmountNote] = useState(initial.amountNote);
  const [vat, setVat] = useState(String(initial.vatRate));
  const [validity, setValidity] = useState(String(initial.validityDays));
  const [attach, setAttach] = useState(initial.attachPdfByDefault);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, startSave] = useTransition();

  const current = { amountNote, vatRate: vat.trim() === "" ? NaN : Number(vat), validityDays: validity.trim() === "" ? NaN : Number(validity), attachPdfByDefault: attach };
  const dirty = amountNote !== saved.amountNote || vat !== String(saved.vatRate) || validity !== String(saved.validityDays) || attach !== saved.attachPdfByDefault;

  function onSave() {
    const parsed = quoteSettingsSchema.safeParse(current);
    if (!parsed.success) {
      const found: Errors = {};
      for (const i of parsed.error.issues) {
        const k = i.path[0] as keyof QuoteSettings;
        if (!found[k]) found[k] = i.message;
      }
      setErrors(found);
      toast.error("Controlla i campi evidenziati");
      return;
    }
    setErrors({});
    startSave(async () => {
      const r = await saveQuoteSettingsAction({ quote: parsed.data });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setSaved(parsed.data);
      setAmountNote(parsed.data.amountNote);
      setVat(String(parsed.data.vatRate));
      setValidity(String(parsed.data.validityDays));
      toast.success("Impostazioni salvate");
    });
  }

  return (
    <div className="space-y-6">
      <SettingsCard
        id="quote-settings"
        title="Preventivi"
        description="Cosa stampano la pagina e il PDF del preventivo e come viene inviato di solito. Il testo dell'email resta in Messaggi."
      >
        <fieldset className="grid min-w-0 gap-5" disabled={saving}>
          <Field data-invalid={errors.amountNote ? true : undefined}>
            <FieldLabel htmlFor="quote-note">Nota sull&apos;importo</FieldLabel>
            <Input
              id="quote-note"
              className="h-11 md:h-9"
              maxLength={QUOTE_NOTE_MAX}
              value={amountNote}
              aria-invalid={errors.amountNote ? true : undefined}
              onChange={(e) => setAmountNote(e.target.value)}
            />
            {errors.amountNote ? (
              <FieldError>{errors.amountNote}</FieldError>
            ) : (
              <FieldDescription>Testo facoltativo sotto il totale. Lo scorporo dell&apos;IVA è già stampato: lascia vuoto per non aggiungere nulla.</FieldDescription>
            )}
          </Field>
          <Field data-invalid={errors.vatRate ? true : undefined}>
            <FieldLabel htmlFor="quote-vat">Aliquota IVA %</FieldLabel>
            <Input
              id="quote-vat"
              type="number"
              inputMode="numeric"
              min={0}
              max={VAT_RATE_MAX}
              className="h-11 w-32 md:h-9"
              value={vat}
              aria-invalid={errors.vatRate ? true : undefined}
              onChange={(e) => setVat(e.target.value)}
            />
            {errors.vatRate ? (
              <FieldError>{errors.vatRate}</FieldError>
            ) : (
              <FieldDescription>
                Aliquota IVA %, 0 se non applichi l&apos;IVA. Gli importi dei preventivi restano imponibili: sul documento il cliente vede imponibile, IVA e totale.
              </FieldDescription>
            )}
          </Field>
          <Field data-invalid={errors.validityDays ? true : undefined}>
            <FieldLabel htmlFor="quote-validity">Validità (giorni)</FieldLabel>
            <Input
              id="quote-validity"
              type="number"
              inputMode="numeric"
              min={0}
              max={QUOTE_VALIDITY_MAX}
              className="h-11 w-32 md:h-9"
              value={validity}
              aria-invalid={errors.validityDays ? true : undefined}
              onChange={(e) => setValidity(e.target.value)}
            />
            {errors.validityDays ? (
              <FieldError>{errors.validityDays}</FieldError>
            ) : (
              <FieldDescription>
                «Offerta valida fino al…» stampato sul preventivo, contato dalla data di invio. 0 = nessuna scadenza stampata. È solo informativo:
                il link non scade e il cliente può approvare anche dopo (lo staff ne è avvisato).
              </FieldDescription>
            )}
          </Field>
          <FieldLabel htmlFor="quote-attach" className="min-h-11 font-normal">
            <Checkbox id="quote-attach" checked={attach} onCheckedChange={(v) => setAttach(v === true)} />
            Allega il PDF all&apos;email per impostazione predefinita
          </FieldLabel>
        </fieldset>
      </SettingsCard>
      <SaveBar
        dirty={dirty}
        pending={saving}
        onSave={onSave}
        onReset={() => {
          setAmountNote(saved.amountNote);
          setVat(String(saved.vatRate));
          setValidity(String(saved.validityDays));
          setAttach(saved.attachPdfByDefault);
          setErrors({});
        }}
      />
    </div>
  );
}
