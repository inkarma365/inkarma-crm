"use client";

import { Copy, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { generatePassword } from "@/domain/users";
import { useT } from "@/i18n/client";
import shared from "@/i18n/messages/settings-shared";

/**
 * Visible temporary password with "Genera" and "Copia" (the admin hands it over in person).
 * `readOnly` (the final handover step) keeps only "Copia".
 */
export function TempPasswordField({
  id,
  value,
  onChange,
  invalid,
  readOnly,
}: {
  id: string;
  value: string;
  onChange?: (v: string) => void;
  invalid?: boolean;
  readOnly?: boolean;
}) {
  const t = useT(shared);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t("tempPassword.copied"));
    } catch {
      toast.error(t("tempPassword.copyFailed"));
    }
  }
  return (
    <div className="flex gap-2">
      <Input
        id={id}
        className="h-11 min-w-0 flex-1 tracking-wide tabular-nums md:h-9"
        autoComplete="off"
        spellCheck={false}
        value={value}
        aria-invalid={invalid}
        readOnly={readOnly}
        onFocus={readOnly ? (e) => e.currentTarget.select() : undefined}
        onChange={(e) => onChange?.(e.target.value)}
      />
      {!readOnly && (
        <Button
          type="button"
          variant="outline"
          className="size-11 md:size-9"
          aria-label={t("tempPassword.regenerate")}
          title={t("tempPassword.regenerate")}
          onClick={() => onChange?.(generatePassword())}
        >
          <RefreshCw aria-hidden />
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        className="size-11 md:size-9"
        aria-label={t("tempPassword.copy")}
        title={t("tempPassword.copy")}
        disabled={!value}
        onClick={copy}
      >
        <Copy aria-hidden />
      </Button>
    </div>
  );
}
