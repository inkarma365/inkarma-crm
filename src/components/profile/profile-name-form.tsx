"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useLocale, useT } from "@/i18n/client";
import { localizeZodIssue } from "@/i18n/zod";
import shellProfile from "@/i18n/messages/shell-profile";
import { personNameSchema } from "@/domain/users";
import { useHydrated } from "@/hooks/use-hydrated";
import { updateProfileNameAction } from "./actions";

/**
 * Profile → name of the signed-in user. Self-contained: mount it in a profile section with
 * `<ProfileNameForm initialName={user.name} />`.
 */
export function ProfileNameForm({ initialName }: { initialName: string }) {
  const t = useT(shellProfile);
  const locale = useLocale();
  const hydrated = useHydrated();
  const [saved, setSaved] = useState(initialName);
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const changed = name.trim().replace(/\s+/g, " ") !== saved;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = personNameSchema.safeParse(name);
    if (!v.success) {
      setError(localizeZodIssue(v.error.issues[0], locale));
      return;
    }
    start(async () => {
      const r = await updateProfileNameAction(v.data);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setSaved(r.name);
      setName(r.name);
      toast.success(t("name.saved"));
    });
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <Field data-invalid={!!error} className="sm:max-w-sm">
        <FieldLabel htmlFor="profile-name">{t("name.label")}</FieldLabel>
        <Input
          id="profile-name"
          className="h-11 md:h-9"
          autoComplete="name"
          value={name}
          aria-invalid={!!error}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
        />
        {error ? <FieldError>{error}</FieldError> : <FieldDescription>{t("name.hint")}</FieldDescription>}
      </Field>
      <Button type="submit" className="h-11 sm:mt-[1.375rem] md:h-9" disabled={!hydrated || !changed || pending}>
        {pending && <Loader2 className="animate-spin" aria-hidden />}
        {t("name.save")}
      </Button>
    </form>
  );
}
