"use client";

import { Check, Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { markRenewalPaidAction } from "@/components/service/actions";
import { PaymentFields, todayKey, type PaymentDraft } from "@/components/service/payment-fields";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import servicesExtra from "@/i18n/messages/services-extra";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PaymentMethod } from "@/domain/payment";

type Props = { logId: string; customerId: string; label: string; paymentMethod: PaymentMethod | null; paymentNote: string | null };

/** «Segna pagato» of a renewal still to collect. */
export function MarkPaidButton(props: Props) {
  const [open, setOpen] = useState(false);
  const tx = useT(servicesExtra);
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="h-11 md:h-8" onClick={() => setOpen(true)}>
        <Check aria-hidden />
        {tx("payment.markPaid")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
          {open && <MarkPaidForm {...props} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function MarkPaidForm({ logId, customerId, label, paymentMethod, paymentNote, onDone }: Props & { onDone: () => void }) {
  const [draft, setDraft] = useState<PaymentDraft>({ method: paymentMethod ?? "", paidAt: todayKey(), note: paymentNote ?? "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const tx = useT(servicesExtra);
  const tc = useT(common);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await markRenewalPaidAction(logId, customerId, draft);
      if (!r.ok) return setError(r.error);
      toast.success(tx("payment.recorded"));
      onDone();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{tx("payment.markPaid")}</DialogTitle>
        <DialogDescription>{tx("payment.description", { label })}</DialogDescription>
      </DialogHeader>
      <PaymentFields value={draft} onChange={setDraft} withDate disabled={pending} />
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
          {tx("payment.markPaid")}
        </Button>
      </DialogFooter>
    </form>
  );
}
