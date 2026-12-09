"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { PASSWORD_MIN, passwordChangeSchema } from "@/domain/users";
import { useHydrated } from "@/hooks/use-hydrated";
import { useLocale, useT } from "@/i18n/client";
import { localizeZodIssue } from "@/i18n/zod";
import shellProfile from "@/i18n/messages/shell-profile";
import { changePasswordAction } from "./actions";

type Key = "currentPassword" | "newPassword" | "confirm";
const EMPTY: Record<Key, string> = { currentPassword: "", newPassword: "", confirm: "" };
const FIELDS: { key: Key; label: "password.current" | "password.new" | "password.repeat"; autoComplete: string; hint?: boolean }[] = [
  { key: "currentPassword", label: "password.current", autoComplete: "current-password" },
  { key: "newPassword", label: "password.new", autoComplete: "new-password", hint: true },
  { key: "confirm", label: "password.repeat", autoComplete: "new-password" },
];

/**
 * Profile → change own password (Better Auth changePassword). Self-contained: mount it with
 * `<PasswordForm />`. "Esci dagli altri dispositivi" (on by default) closes every other session.
 */
export function PasswordForm() {
  const t = useT(shellProfile);
  const locale = useLocale();
  const hydrated = useHydrated();
  const [values, setValues] = useState(EMPTY);
  const [revoke, setRevoke] = useState(true);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = { ...values, revokeOtherSessions: revoke };
    const v = passwordChangeSchema.safeParse(input);
    if (!v.success) {
      const next: Partial<Record<Key, string>> = {};
      for (const i of v.error.issues) next[i.path[0] as Key] ??= localizeZodIssue(i, locale);
      setErrors(next);
      document.getElementById(`pw-${Object.keys(next)[0]}`)?.focus();
      return;
    }
    start(async () => {
      const r = await changePasswordAction(input);
      if (!r.ok) {
        const key: Key = r.path;
        setErrors({ [key]: r.error });
        document.getElementById(`pw-${key}`)?.focus();
        return;
      }
      setValues(EMPTY);
      setErrors({});
      toast.success(t("password.saved"), revoke ? { description: t("password.savedDescription") } : undefined);
    });
  }

  return (
    <form onSubmit={submit} noValidate className="max-w-sm">
      <FieldGroup>
        {FIELDS.map((f) => (
          <Field key={f.key} data-invalid={!!errors[f.key]}>
            <FieldLabel htmlFor={`pw-${f.key}`}>{t(f.label)}</FieldLabel>
            <Input
              id={`pw-${f.key}`}
              type="password"
              className="h-11 md:h-9"
              autoComplete={f.autoComplete}
              value={values[f.key]}
              aria-invalid={!!errors[f.key]}
              onChange={(e) => {
                setValues((v) => ({ ...v, [f.key]: e.target.value }));
                setErrors((x) => ({ ...x, [f.key]: undefined }));
              }}
            />
            {errors[f.key] ? (
              <FieldError>{errors[f.key]}</FieldError>
            ) : (
              f.hint && <FieldDescription>{t("password.minHint", { min: PASSWORD_MIN })}</FieldDescription>
            )}
          </Field>
        ))}
        <Label htmlFor="pw-revoke" className="flex min-h-11 items-center gap-3 font-normal md:min-h-8">
          <Switch id="pw-revoke" checked={revoke} onCheckedChange={setRevoke} />
          {t("password.revoke")}
        </Label>
      </FieldGroup>
      <Button type="submit" className="mt-5 h-11 md:h-9" disabled={!hydrated || pending}>
        {pending && <Loader2 className="animate-spin" aria-hidden />}
        {t("password.submit")}
      </Button>
    </form>
  );
}
