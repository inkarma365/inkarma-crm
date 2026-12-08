"use client";

import { CONTROL, FormField } from "@/components/mail/settings/fields";
import { Input } from "@/components/ui/input";

export const BUCKETS = ["approvals", "drafts", "ai_tokens", "upload_bytes", "download_bytes", "costly"] as const;
export type Bucket = (typeof BUCKETS)[number];
export type QuotaValues = Record<Bucket, number>;

const MB = 1024 * 1024;

const META: Record<Bucket, { label: string; unit: string; bytes?: boolean }> = {
  approvals: { label: "Richieste di approvazione", unit: "al giorno" },
  drafts: { label: "Bozze create", unit: "al giorno" },
  ai_tokens: { label: "Token AI", unit: "al giorno" },
  upload_bytes: { label: "Upload", unit: "MB al giorno", bytes: true },
  download_bytes: { label: "Download", unit: "MB al giorno", bytes: true },
  costly: { label: "Operazioni costose (WHOIS, uptime)", unit: "al giorno" },
};

export const bucketLabel = (b: Bucket) => META[b].label;

/** A quota number as the admin reads it ("3 / 30", "12 MB / 500 MB"). */
export function formatQuota(b: Bucket, n: number): string {
  return META[b].bytes ? `${Math.round((n / MB) * 10) / 10} MB` : n.toLocaleString("it-IT");
}

/** Limits that differ from `base`, or undefined when nothing changed. */
export function quotaDiff(value: QuotaValues, base: QuotaValues): Partial<QuotaValues> | undefined {
  const out: Partial<QuotaValues> = {};
  for (const b of BUCKETS) if (value[b] !== base[b]) out[b] = value[b];
  return Object.keys(out).length ? out : undefined;
}

/** One number input per daily limit; none can exceed `max` (new key: the defaults; edit: the current limits). */
export function QuotaFields({ value, max, onChange }: { value: QuotaValues; max: QuotaValues; onChange: (v: QuotaValues) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {BUCKETS.map((b) => {
        const m = META[b];
        const factor = m.bytes ? MB : 1;
        return (
          <FormField key={b} label={m.label} hint={`${m.unit}, massimo ${formatQuota(b, max[b])}`}>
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
