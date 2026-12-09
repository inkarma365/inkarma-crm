"use client";

import { Eye, EyeOff, X } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n/client";
import shared from "@/i18n/messages/settings-shared";

/**
 * A stored secret (token, API key), the sibling of `TempPasswordField`: the browser only knows its
 * last 4 characters. "Sostituisci" opens an empty password input with "Mostra"/"Nascondi"; the old
 * value is never sent back, so there is nothing to reveal.
 * - `last4`: the stored value's last 4 characters, null when not set;
 * - `value`: null = keep the stored one; a string = the replacement being typed;
 * - `onChange(null)` = "Annulla" (keep the stored one).
 */
export function SecretField({
  id,
  label,
  last4,
  value,
  onChange,
  invalid,
  describedBy,
  disabled,
}: {
  id: string;
  label: string;
  last4: string | null;
  value: string | null;
  onChange: (v: string | null) => void;
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
}) {
  const t = useT(shared);
  const [shown, setShown] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (value === null) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <p
          id={id}
          className="flex h-11 min-w-0 flex-1 items-center rounded-md border border-dashed bg-muted/30 px-3 font-mono text-sm tracking-wider md:h-9"
          aria-describedby={describedBy}
        >
          {last4 ? (
            <>
              <span aria-hidden>••••••••</span>
              <span className="sr-only">{t("secret.savedEndsWith", { label })}</span>
              {last4}
            </>
          ) : (
            <span className="font-sans tracking-normal text-muted-foreground">{t("secret.notSet")}</span>
          )}
        </p>
        <Button
          type="button"
          variant="outline"
          className="h-11 shrink-0 md:h-9"
          aria-label={t(last4 ? "secret.replaceAria" : "secret.insertAria", { label })}
          disabled={disabled}
          onClick={() => {
            setShown(false);
            onChange("");
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
        >
          {t(last4 ? "secret.replace" : "secret.insert")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 gap-2">
      <Input
        ref={inputRef}
        id={id}
        type={shown ? "text" : "password"}
        className="h-11 min-w-0 flex-1 font-mono md:h-9"
        autoComplete="new-password"
        spellCheck={false}
        autoCapitalize="off"
        value={value}
        placeholder={last4 ? t("secret.newValue", { last4 }) : t("secret.paste")}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <Button
        type="button"
        variant="outline"
        className="h-11 shrink-0 md:h-9"
        aria-pressed={shown}
        aria-controls={id}
        disabled={disabled}
        onClick={() => setShown((s) => !s)}
      >
        {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        <span className="hidden sm:inline">{shown ? t("secret.hide") : t("secret.show")}</span>
        <span className="sr-only sm:hidden">{shown ? t("secret.hide") : t("secret.show")}</span>
      </Button>
      {last4 && (
        <Button
          type="button"
          variant="ghost"
          className="size-11 shrink-0 md:size-9"
          aria-label={t("secret.cancelReplace", { label })}
          title={t("secret.cancel")}
          disabled={disabled}
          onClick={() => onChange(null)}
        >
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}
