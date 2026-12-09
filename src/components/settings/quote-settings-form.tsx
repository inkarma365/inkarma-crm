"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { saveQuoteSettingsAction } from "@/app/(app)/impostazioni/preventivi/actions";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { QuoteSettings } from "@/domain/defaults";
import { QUOTE_NOTE_MAX, QUOTE_VALIDITY_MAX, quoteSettingsSchema, VAT_RATE_MAX } from "@/domain/settings-validation";
import { useLocale, useT } from "@/i18n/client";
import messages from "@/i18n/messages/settings-company";
import shared from "@/i18n/messages/settings-shared";
import { localizeZodIssue } from "@/i18n/zod";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

type Errors = Partial<Record<keyof QuoteSettings, string>>;

/** Impostazioni › Preventivi: amount note, printed validity and the default way of sending. */
export function QuoteSettingsForm({ initial }: { initial: QuoteSettings }) {
  const t = useT(messages);
  const ts = useT(shared);
  const locale = useLocale();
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
        if (!found[k]) found[k] = localizeZodIssue(i, locale);
      }
      setErrors(found);
      toast.error(ts("form.checkFields"));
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
      toast.success(t("quote.saved"));
    });
  }

  return (
    <div className="space-y-6">
      <SettingsCard
        id="quote-settings"
        title={t("quote.title")}
        description={t("quote.description")}
      >
        <fieldset className="grid min-w-0 gap-5" disabled={saving}>
          <Field data-invalid={errors.amountNote ? true : undefined}>
            <FieldLabel htmlFor="quote-note">{t("quote.amountNote")}</FieldLabel>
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
              <FieldDescription>{t("quote.amountNoteHint")}</FieldDescription>
            )}
          </Field>
          <Field data-invalid={errors.vatRate ? true : undefined}>
            <FieldLabel htmlFor="quote-vat">{t("quote.vatRate")}</FieldLabel>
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
              <FieldDescription>{t("quote.vatRateHint")}</FieldDescription>
            )}
          </Field>
          <Field data-invalid={errors.validityDays ? true : undefined}>
            <FieldLabel htmlFor="quote-validity">{t("quote.validity")}</FieldLabel>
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
              <FieldDescription>{t("quote.validityHint")}</FieldDescription>
            )}
          </Field>
          <FieldLabel htmlFor="quote-attach" className="min-h-11 font-normal">
            <Checkbox id="quote-attach" checked={attach} onCheckedChange={(v) => setAttach(v === true)} />
            {t("quote.attachPdf")}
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
