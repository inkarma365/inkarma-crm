"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { useHydrated } from "@/hooks/use-hydrated";
import { LOCALES, LOCALE_NAMES, type Locale } from "@/i18n/locales";
import { useT } from "@/i18n/client";
import profileLanguage from "@/i18n/messages/profile-language";
import { updateLocaleAction } from "./actions";

/** Profile → interface language of the signed-in user. Language names are never translated. */
export function LanguageForm({ initialLocale }: { initialLocale: Locale }) {
  const t = useT(profileLanguage);
  const router = useRouter();
  const hydrated = useHydrated();
  const [saved, setSaved] = useState(initialLocale);
  const [locale, setLocale] = useState(initialLocale);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const r = await updateLocaleAction(locale);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setSaved(r.locale);
      // the whole layout is re-rendered in the new language
      router.refresh();
      toast.success(t("saved"));
    });
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <Field data-invalid={!!error} className="sm:max-w-sm">
        <FieldLabel htmlFor="profile-language">{t("label")}</FieldLabel>
        <select
          id="profile-language"
          className="h-11 w-full rounded-md border bg-background px-3 text-sm md:h-9"
          value={locale}
          aria-invalid={!!error}
          onChange={(e) => {
            setLocale(e.target.value as Locale);
            setError(null);
          }}
        >
          {LOCALES.map((value) => (
            <option key={value} value={value}>
              {LOCALE_NAMES[value]}
            </option>
          ))}
        </select>
        {error ? <FieldError>{error}</FieldError> : <FieldDescription>{t("hint")}</FieldDescription>}
      </Field>
      <Button type="submit" className="h-11 sm:mt-[1.375rem] md:h-9" disabled={!hydrated || locale === saved || pending}>
        {pending && <Loader2 className="animate-spin" aria-hidden />}
        {t("save")}
      </Button>
    </form>
  );
}
