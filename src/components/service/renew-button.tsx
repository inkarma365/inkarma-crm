"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { registerRenewalAction } from "@/components/service/actions";
import { PaymentFields, todayKey, type PaymentDraft } from "@/components/service/payment-fields";
import { formatKey } from "@/components/service/types";
import { useLocale, useT } from "@/i18n/client";
import calendarService from "@/i18n/messages/calendar-service";
import servicesExtra from "@/i18n/messages/services-extra";
import common from "@/i18n/messages/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { centsToInput, parseEuro } from "@/domain/money";
import type { PaymentMethod } from "@/domain/payment";

/** What is being renewed; `to` is computed by the server. */
export type RenewalTarget = {
  kind: "servizio" | "dominio";
  id: string;
  customerId: string;
  label: string;
  from: string;
  to: string;
  amountCents: number | null;
  paymentMethod: PaymentMethod | null;
};

type Paid = "si" | "no" | "nd";

/** «Registra rinnovo»: moves the due date ahead and records amount and payment. */
export function RenewDialog({ open, onOpenChange, item }: { open: boolean; onOpenChange: (o: boolean) => void; item: RenewalTarget }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        {open && <RenewForm item={item} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RenewForm({ item, onDone }: { item: RenewalTarget; onDone: () => void }) {
  const uid = useId();
  const domain = item.kind === "dominio";
  const [amount, setAmount] = useState(item.amountCents != null ? centsToInput(item.amountCents) : "");
  // for a domain the payment is optional: nothing is assumed
  const [paid, setPaid] = useState<Paid>(domain ? "nd" : "si");
  const [draft, setDraft] = useState<PaymentDraft>({ method: item.paymentMethod ?? "", paidAt: todayKey(), note: "" });
  const [error, setError] = useState<string | null>(null);
  const t = useT(calendarService);
  const tc = useT(common);
  const locale = useLocale();
  const tx = useT(servicesExtra);
  const [pending, start] = useTransition();
  const choices: [Paid, string][] = [
    ["si", tx("renew.paidYes")],
    ["no", tx("renew.paidNo")],
    ...(domain ? ([["nd", tx("renew.paidUnknown")]] as [Paid, string][]) : []),
  ];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const amountCents = amount.trim() ? parseEuro(amount.trim()) : null;
    if (amount.trim() && amountCents === null) return setError(tx("renew.amountInvalid"));
    start(async () => {
      const r = await registerRenewalAction(item.kind, item.id, item.customerId, {
        amountCents,
        paid: paid === "nd" ? null : paid === "si",
        method: draft.method,
        paidAt: paid === "si" ? draft.paidAt : null,
        note: draft.note,
        expectedFrom: item.from,
      });
      if (!r.ok) return setError(r.error);
      toast.success(t("renew.done"));
      onDone();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{tx("renew.title")}</DialogTitle>
        <DialogDescription>
          {tx("renew.description", { label: item.label, from: formatKey(item.from, locale), to: formatKey(item.to, locale) })}
          {domain && tx("renew.domainHint")}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <Label htmlFor={`${uid}-amount`}>{tx("renew.amount")}</Label>
        <Input
          id={`${uid}-amount`}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="decimal"
          className="h-11 md:h-9"
          disabled={pending}
          autoComplete="off"
        />
      </div>

      <fieldset className="grid gap-1" disabled={pending}>
        <legend className="mb-1 text-sm font-medium">{tx("renew.paid")}</legend>
        <RadioGroup value={paid} onValueChange={(v) => setPaid(v as Paid)} className="gap-1">
          {choices.map(([value, label]) => (
            <div key={value} className="flex min-h-11 items-center gap-3 md:min-h-6">
              <RadioGroupItem value={value} id={`${uid}-${value}`} />
              <Label htmlFor={`${uid}-${value}`} className="flex-1 cursor-pointer font-normal">
                {label}
              </Label>
            </div>
          ))}
        </RadioGroup>
      </fieldset>

      <PaymentFields value={draft} onChange={setDraft} withDate={paid === "si"} disabled={pending} />

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
            {tc("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {tx("renew.title")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The «Registra rinnovo» button of the renewal lists; `compact` shows only the icon. */
export function RenewButton({ item, compact }: { item: RenewalTarget; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const tx = useT(servicesExtra);
  return (
    <>
      <Button
        type="button"
        variant={compact ? "ghost" : "outline"}
        size={compact ? "icon" : "sm"}
        className={compact ? "size-11 md:size-8" : "h-11 md:h-8"}
        aria-label={compact ? tx("renew.buttonFor", { label: item.label }) : undefined}
        title={compact ? tx("renew.title") : undefined}
        onClick={() => setOpen(true)}
      >
        <RefreshCw aria-hidden />
        {!compact && tx("renew.title")}
      </Button>
      <RenewDialog open={open} onOpenChange={setOpen} item={item} />
    </>
  );
}
