"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createAccountAction } from "@/app/(app)/posta/impostazioni/caselle/actions";
import { SettingsCard } from "@/components/settings/section";
import { UnsavedGuard } from "@/components/shell/unsaved-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isEmailAddress } from "@/domain/mail/addresses";
import { MAILBOX_COLORS } from "@/domain/mail/colors";
import type { MailboxColor } from "@/domain/mail/types";
import { cn } from "@/lib/utils";
import accounts from "@/i18n/messages/mailset-accounts";
import common from "@/i18n/messages/common";
import { useT } from "@/i18n/client";
import { CONTROL, FormError, FormField } from "./fields";
import { AccessFields, IdentityFields, type IdentityDraft, type Person } from "./identity-fields";
import { ACCOUNT_PRESETS, presetServers, type AccountPreset } from "./logic";
import { ConnectionTester, serverValues, ServerFields, type ServerDraft } from "./server-fields";
import { useAction } from "./use-action";

const STEPS = ["address", "server", "identity"] as const;

const asDraft = (preset: AccountPreset, presetHost: string, username: string): ServerDraft => {
  const s = presetServers(preset, presetHost);
  return { ...s, imapPort: String(s.imapPort), smtpPort: String(s.smtpPort), username };
};

/** «Aggiungi casella» in three steps (UX.md §6). Nothing is saved before the last button. */
export function AccountWizard({
  presetHost,
  operators,
  usedColors,
}: {
  presetHost: string;
  operators: Person[];
  usedColors: MailboxColor[];
}) {
  const router = useRouter();
  const t = useT(accounts);
  const tc = useT(common);
  const [step, setStep] = useState(0);
  const [preset, setPreset] = useState<AccountPreset>(presetHost ? "mailcow" : "altro");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [server, setServer] = useState<ServerDraft>(() => asDraft(presetHost ? "mailcow" : "altro", presetHost, ""));
  const [identity, setIdentity] = useState<IdentityDraft>({
    name: "",
    color: (MAILBOX_COLORS.find((c) => !usedColors.includes(c.key)) ?? MAILBOX_COLORS[0]).key,
    monogram: "",
    displayName: "",
    signature: "",
    purpose: "",
  });
  const [access, setAccess] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  const { pending, error, setError, run } = useAction();
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  // each step starts from its title, for keyboard and screen reader users
  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [step]);

  const go = (next: number) => {
    setError(null);
    moved.current = true;
    setStep(next);
  };

  function next() {
    if (step === 0) {
      if (!isEmailAddress(email.trim().toLowerCase())) return setError(t("wizard.errorEmail"));
      if (!password) return setError(t("wizard.errorPassword"));
      if (!server.username) setServer((s) => ({ ...s, username: email.trim() }));
      return go(1);
    }
    if (step === 1) {
      const v = serverValues(server);
      if (!v.imapHost || !v.smtpHost || !v.username) return setError(t("wizard.errorServer"));
      return go(2);
    }
    if (!identity.name.trim()) return setError(t("wizard.errorName"));
    const { monogram, ...rest } = identity;
    run(
      () =>
        createAccountAction(
          {
            ...serverValues(server),
            ...rest,
            ...(monogram.trim() ? { monogram: monogram.trim() } : {}),
            email: email.trim(),
            password,
          },
          access,
        ),
      {
        success: t("wizard.created"),
        refresh: false,
        then: ({ id }) => {
          setDone(true);
          // after the guard has seen that nothing is left to lose
          setTimeout(() => router.push(`/posta/impostazioni/caselle/${id}`), 0);
        },
      },
    );
  }

  return (
    <SettingsCard id="nuova-casella" title={t("wizard.title")}>
      <UnsavedGuard dirty={!done && (email !== "" || password !== "")} />
      <ol className="mb-5 flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label={t("wizard.stepsLabel")}>
        {STEPS.map((key, i) => (
          <li key={key} aria-current={i === step ? "step" : undefined} className={cn("flex items-center gap-1.5", i === step ? "font-semibold" : "text-muted-foreground")}>
            <span aria-hidden className="grid size-5 place-items-center rounded-full border text-xs tabular-nums">
              {i < step ? <Check className="size-3" /> : i + 1}
            </span>
            {t(`wizard.steps.${key}`)}
            {i < step && <span className="sr-only">{t("wizard.stepDone")}</span>}
          </li>
        ))}
      </ol>

      <form
        noValidate
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          next();
        }}
      >
        <h3 ref={heading} tabIndex={-1} className="font-semibold outline-none">
          {t("wizard.stepOf", { step: step + 1, title: t(`wizard.steps.${STEPS[step]}`) })}
        </h3>

        {step === 0 && (
          <>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">{t("wizard.where")}</legend>
              <div className="flex flex-wrap gap-2">
                {ACCOUNT_PRESETS.map((p) => (
                  <label
                    key={p.key}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm has-focus-visible:ring-3 has-focus-visible:ring-ring/50 md:min-h-9",
                      preset === p.key && "border-foreground/50 bg-muted font-medium",
                    )}
                  >
                    <input
                      type="radio"
                      name="preset"
                      value={p.key}
                      checked={preset === p.key}
                      onChange={() => {
                        setPreset(p.key);
                        setServer((s) => asDraft(p.key, presetHost, s.username));
                      }}
                    />
                    {t(`wizard.presets.${p.key}`)}
                  </label>
                ))}
              </div>
              {preset === "mailcow" && !presetHost && (
                <p className="mt-2 text-sm text-muted-foreground">
                  {t("wizard.noPresetHost")}
                </p>
              )}
              {preset === "gmail" && (
                <p className="mt-2 text-sm text-muted-foreground">
                  {t("wizard.gmailHint")}
                </p>
              )}
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t("wizard.email")}>
                {(id) => <Input id={id} className={CONTROL} type="email" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="info@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />}
              </FormField>
              <FormField label={t("wizard.password")} hint={t("wizard.passwordHint")}>
                {(id, d) => <Input id={id} aria-describedby={d} className={CONTROL} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
              </FormField>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <ServerFields value={server} onChange={(patch) => setServer((s) => ({ ...s, ...patch }))} />
            <ConnectionTester input={() => ({ ...serverValues(server), email: email.trim(), password })} />
          </>
        )}

        {step === 2 && (
          <>
            <IdentityFields value={identity} onChange={(patch) => setIdentity((v) => ({ ...v, ...patch }))} />
            <AccessFields operators={operators} selected={access} onChange={setAccess} />
          </>
        )}

        <FormError error={error} />
        <div className="flex flex-wrap justify-between gap-2">
          {step > 0 ? (
            <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={() => go(step - 1)} disabled={pending}>
              {tc("back")}
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" className="h-11 md:h-8" disabled={pending}>
            {step === 2 ? t("wizard.create") : tc("next")}
          </Button>
        </div>
      </form>
    </SettingsCard>
  );
}
