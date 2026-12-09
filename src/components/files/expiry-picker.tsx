"use client";

import { Input } from "@/components/ui/input";
import { useLocale, useT } from "@/i18n/client";
import filesShareForm from "@/i18n/messages/files-share-form";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { addDaysKey, romeDateKey, romeToUtc } from "@/domain/rome-time";
import { formatDate } from "@/lib/format";
import { EXPIRY_PRESETS, expiryKey, isExpiryPreset, type ExpiryChoice } from "./expiry";

/** Expiry selector (1, 3, 7, 14, 30 days, 3 months, a date, never) with the resulting day spelled out. */
export function ExpiryPicker({
  id,
  value,
  onChange,
  now,
  error,
  disabled,
  label,
}: {
  id: string;
  value: ExpiryChoice;
  onChange: (v: ExpiryChoice) => void;
  now: Date;
  error?: string;
  disabled?: boolean;
  label?: string;
}) {
  const t = useT(filesShareForm);
  const locale = useLocale();
  const key = expiryKey(value, now);
  const tomorrow = addDaysKey(romeDateKey(now), 1);
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>{label ?? t("expiry.label")}</Label>
      <Select
        value={value.preset}
        onValueChange={(v) => isExpiryPreset(v) && onChange({ preset: v, date: v === "data" ? (value.date ?? tomorrow) : undefined })}
        disabled={disabled}
      >
        <SelectTrigger id={id} className="h-11 w-full md:h-9" aria-invalid={error ? true : undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {EXPIRY_PRESETS.map((p) => (
            <SelectItem key={p.id} value={p.id} className="min-h-11 md:min-h-0">
              {t(`expiry.presets.${p.id}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {value.preset === "data" && (
        <Input
          type="date"
          aria-label={t("expiry.dateLabel")}
          value={value.date ?? ""}
          min={tomorrow}
          onChange={(e) => onChange({ preset: "data", date: e.target.value })}
          className="h-11 md:h-9"
          disabled={disabled}
        />
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{key ? t("expiry.until", { date: formatDate(romeToUtc(key, "12:00"), locale) }) : t("expiry.never")}</p>
      )}
    </div>
  );
}
