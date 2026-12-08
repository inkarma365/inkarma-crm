"use client";

import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PAYMENT_METHOD_OPTIONS, PAYMENT_NOTE_MAX } from "@/domain/payment";

/** "" = method not indicated. */
export type PaymentDraft = { method: string; paidAt: string; note: string };

export const todayKey = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

const NONE = "none";

/** Method, payment date (when paid) and note, shared by «Registra rinnovo» and «Segna pagato». */
export function PaymentFields({
  value,
  onChange,
  withDate,
  disabled,
}: {
  value: PaymentDraft;
  onChange: (v: PaymentDraft) => void;
  withDate: boolean;
  disabled?: boolean;
}) {
  const uid = useId();
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-2">
          <Label htmlFor={`${uid}-method`}>Metodo di pagamento</Label>
          <Select value={value.method || NONE} onValueChange={(m) => onChange({ ...value, method: m === NONE ? "" : m })} disabled={disabled}>
            <SelectTrigger id={`${uid}-method`} className="h-11! w-full md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Non indicato</SelectItem>
              {PAYMENT_METHOD_OPTIONS.map((m) => (
                <SelectItem key={m.value} value={m.value}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {withDate && (
          <div className="grid content-start gap-2">
            <Label htmlFor={`${uid}-paidAt`}>Data del pagamento</Label>
            <Input
              id={`${uid}-paidAt`}
              type="date"
              value={value.paidAt}
              max={todayKey()}
              onChange={(e) => onChange({ ...value, paidAt: e.target.value })}
              className="h-11 md:h-9"
              disabled={disabled}
            />
          </div>
        )}
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${uid}-note`}>Nota (facoltativa)</Label>
        <Input
          id={`${uid}-note`}
          value={value.note}
          onChange={(e) => onChange({ ...value, note: e.target.value })}
          maxLength={PAYMENT_NOTE_MAX}
          placeholder="Numero fattura, riferimento bonifico…"
          className="h-11 md:h-9"
          disabled={disabled}
          autoComplete="off"
        />
      </div>
    </div>
  );
}
