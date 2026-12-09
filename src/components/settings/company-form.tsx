"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveCompanyAction } from "@/app/(app)/impostazioni/actions";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { Settings } from "@/domain/defaults";
import { companySchema, DAYS_LIMITS, daysField } from "@/domain/settings-validation";
import { useLocale, useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import messages from "@/i18n/messages/settings-company";
import shared from "@/i18n/messages/settings-shared";
import { localizeZodIssue } from "@/i18n/zod";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

type Company = Settings["company"];
type Values = { company: Company; staleDays: number };
type Errors = Partial<Record<keyof Company | "staleDays", string>>;

const FIELDS: { key: keyof Company; type?: string; inputMode?: "numeric" | "email" | "tel" | "url"; hint?: "hintName" | "hintVat" | "hintWebsite" | "hintPrivacyUrl"; wide?: boolean }[] = [
  { key: "name", hint: "hintName" },
  { key: "legalName" },
  { key: "vat", inputMode: "numeric", hint: "hintVat" },
  { key: "rea" },
  { key: "address", wide: true },
  { key: "phone", type: "tel", inputMode: "tel" },
  { key: "email", type: "email", inputMode: "email" },
  { key: "pec", type: "email", inputMode: "email" },
  { key: "website", type: "url", inputMode: "url", hint: "hintWebsite" },
  { key: "privacyUrl", type: "url", inputMode: "url", wide: true, hint: "hintPrivacyUrl" },
];

/** Settings → Azienda: company data (printed on project sheets, emails, public pages) + stale threshold. */
export function CompanyForm({ initial }: { initial: Values }) {
  const t = useT(messages);
  const tl = useT(labels);
  const ts = useT(shared);
  const locale = useLocale();
  const [saved, setSaved] = useState(initial);
  const [company, setCompany] = useState(initial.company);
  const [stale, setStale] = useState(String(initial.staleDays));
  const [errors, setErrors] = useState<Errors>({});
  const [pending, start] = useTransition();

  const dirty = useMemo(
    () => JSON.stringify(company) !== JSON.stringify(saved.company) || stale !== String(saved.staleDays),
    [company, stale, saved],
  );

  function set(key: keyof Company, v: string) {
    setCompany((c) => ({ ...c, [key]: v }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  }

  function validate(): Values | null {
    const next: Errors = {};
    const c = companySchema.safeParse(company);
    if (!c.success) for (const i of c.error.issues) next[i.path[0] as keyof Company] ??= localizeZodIssue(i, locale);
    const d = daysField("staleDays").safeParse(Number(stale.trim() === "" ? NaN : stale));
    if (!d.success) next.staleDays = localizeZodIssue(d.error.issues[0], locale);
    setErrors(next);
    if (!c.success || !d.success) {
      const first = Object.keys(next)[0];
      document.getElementById(`company-${first}`)?.focus();
      return null;
    }
    return { company: c.data, staleDays: d.data };
  }

  function onSave() {
    const v = validate();
    if (!v) {
      toast.error(ts("form.checkFields"));
      return;
    }
    start(async () => {
      const r = await saveCompanyAction(v);
      if (!r.ok) {
        const key = r.path?.split(".").filter((p) => p !== "company")[0] as keyof Errors | undefined;
        if (key) setErrors((e) => ({ ...e, [key]: r.error }));
        toast.error(r.error);
        return;
      }
      setSaved(v);
      setCompany(v.company);
      setStale(String(v.staleDays));
      toast.success(t("company.saved"));
    });
  }

  function onReset() {
    setCompany(saved.company);
    setStale(String(saved.staleDays));
    setErrors({});
  }

  return (
    <div className="space-y-6">
      <SettingsCard
        id="azienda-dati"
        title={t("company.dataTitle")}
        description={t("company.dataDescription")}
      >
        <FieldGroup className="grid gap-5 sm:grid-cols-2">
          {FIELDS.map((f) => (
            <Field key={f.key} data-invalid={!!errors[f.key]} className={f.wide ? "sm:col-span-2" : undefined}>
              <FieldLabel htmlFor={`company-${f.key}`}>{tl(`company.${f.key}`)}</FieldLabel>
              <Input
                id={`company-${f.key}`}
                className="h-11 md:h-9"
                type={f.type ?? "text"}
                inputMode={f.inputMode}
                value={company[f.key]}
                aria-invalid={!!errors[f.key]}
                onChange={(e) => set(f.key, e.target.value)}
              />
              {errors[f.key] ? <FieldError>{errors[f.key]}</FieldError> : f.hint && <FieldDescription>{t(`company.${f.hint}`)}</FieldDescription>}
            </Field>
          ))}
        </FieldGroup>
      </SettingsCard>

      <SettingsCard id="azienda-progetti" title={t("company.projectsTitle")} description={t("company.projectsDescription")}>
        <Field data-invalid={!!errors.staleDays} className="max-w-56">
          <FieldLabel htmlFor="company-staleDays">{t("company.staleDays")}</FieldLabel>
          <Input
            id="company-staleDays"
            className="h-11 md:h-9"
            type="number"
            inputMode="numeric"
            min={DAYS_LIMITS.staleDays.min}
            max={DAYS_LIMITS.staleDays.max}
            value={stale}
            aria-invalid={!!errors.staleDays}
            onChange={(e) => {
              setStale(e.target.value);
              setErrors((x) => ({ ...x, staleDays: undefined }));
            }}
          />
          {errors.staleDays && <FieldError>{errors.staleDays}</FieldError>}
        </Field>
      </SettingsCard>

      <SaveBar dirty={dirty} pending={pending} onSave={onSave} onReset={onReset} />
    </div>
  );
}
