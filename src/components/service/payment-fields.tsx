"use client";

import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PAYMENT_METHODS, PAYMENT_NOTE_MAX } from "@/domain/payment";
import { useT } from "@/i18n/client";
import servicesExtra from "@/i18n/messages/services-extra";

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
  const tx = useT(servicesExtra);
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-2">
          <Label htmlFor={`${uid}-method`}>{tx("form.paymentMethod")}</Label>
          <Select value={value.method || NONE} onValueChange={(m) => onChange({ ...value, method: m === NONE ? "" : m })} disabled={disabled}>
            <SelectTrigger id={`${uid}-method`} className="h-11! w-full md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{tx("form.notIndicated")}</SelectItem>
              {PAYMENT_METHODS.map((m) => (
                <SelectItem key={m} value={m}>
                  {tx(`method.${m}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {withDate && (
          <div className="grid content-start gap-2">
            <Label htmlFor={`${uid}-paidAt`}>{tx("payment.date")}</Label>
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
        <Label htmlFor={`${uid}-note`}>{tx("payment.note")}</Label>
        <Input
          id={`${uid}-note`}
          value={value.note}
          onChange={(e) => onChange({ ...value, note: e.target.value })}
          maxLength={PAYMENT_NOTE_MAX}
          placeholder={tx("payment.notePlaceholder")}
          className="h-11 md:h-9"
          disabled={disabled}
          autoComplete="off"
        />
      </div>
    </div>
  );
}
