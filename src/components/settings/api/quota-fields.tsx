"use client";

import { CONTROL, FormField } from "@/components/mail/settings/fields";
import { Input } from "@/components/ui/input";
import { useFormat, useT } from "@/i18n/client";
import messages from "@/i18n/messages/api-settings";

export const BUCKETS = ["approvals", "drafts", "ai_tokens", "upload_bytes", "download_bytes", "costly"] as const;
export type Bucket = (typeof BUCKETS)[number];
export type QuotaValues = Record<Bucket, number>;

const MB = 1024 * 1024;

const BYTES: readonly Bucket[] = ["upload_bytes", "download_bytes"];

/** A quota number as the admin reads it ("3 / 30", "12 MB / 500 MB"); `number` formats it for the language. */
export function formatQuota(b: Bucket, n: number, number: (n: number) => string): string {
  return BYTES.includes(b) ? `${Math.round((n / MB) * 10) / 10} MB` : number(n);
}

/** Limits that differ from `base`, or undefined when nothing changed. */
export function quotaDiff(value: QuotaValues, base: QuotaValues): Partial<QuotaValues> | undefined {
  const out: Partial<QuotaValues> = {};
  for (const b of BUCKETS) if (value[b] !== base[b]) out[b] = value[b];
  return Object.keys(out).length ? out : undefined;
}

/** One number input per daily limit; none can exceed `max` (new key: the defaults; edit: the current limits). */
export function QuotaFields({ value, max, onChange }: { value: QuotaValues; max: QuotaValues; onChange: (v: QuotaValues) => void }) {
  const t = useT(messages);
  const format = useFormat();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {BUCKETS.map((b) => {
        const bytes = BYTES.includes(b);
        const factor = bytes ? MB : 1;
        return (
          <FormField key={b} label={t(`quota.${b}`)} hint={t("quota.hint", { unit: t(bytes ? "quota.mbPerDay" : "quota.perDay"), max: formatQuota(b, max[b], format.number) })}>
            {(id, describedBy) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                className={CONTROL}
                type="number"
                inputMode="numeric"
                min={0}
                max={Math.floor(max[b] / factor)}
                value={Math.round(value[b] / factor)}
                onChange={(e) => {
                  const n = Math.max(0, Math.floor(Number(e.target.value) || 0));
                  onChange({ ...value, [b]: Math.min(n * factor, max[b]) });
                }}
              />
            )}
          </FormField>
        );
      })}
    </div>
  );
}
