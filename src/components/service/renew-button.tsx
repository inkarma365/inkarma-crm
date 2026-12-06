"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { markServiceRenewedAction } from "@/components/service/actions";
import { formatKey } from "@/components/service/types";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

/** "Rinnovato" with a confirmation that shows the date it will move to (computed by the server). */
export function RenewDialog({
  open,
  onOpenChange,
  serviceId,
  customerId,
  from,
  to,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  serviceId: string;
  customerId?: string;
  from: string;
  to: string;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function confirm() {
    setError(null);
    start(async () => {
      const r = await markServiceRenewedAction(serviceId, customerId);
      if (!r.ok) return setError(r.error);
      toast.success("Rinnovo registrato");
      onOpenChange(false);
    });
  }
  return (
    <AlertDialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Segnare come rinnovato?</AlertDialogTitle>
          <AlertDialogDescription>
            Il prossimo rinnovo passa dal {formatKey(from)} al {formatKey(to)}.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-9" disabled={pending}>
            Annulla
          </AlertDialogCancel>
          {/* plain Button: AlertDialogAction would close the dialog before the action resolves */}
          <Button type="button" className="h-11 md:h-9" onClick={confirm} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Rinnovato
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The "Rinnovato" button of the /rinnovi rows. */
export function RenewButton(props: { serviceId: string; customerId?: string; from: string; to: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="h-11 md:h-8" onClick={() => setOpen(true)}>
        <RefreshCw aria-hidden />
        Rinnovato
      </Button>
      <RenewDialog open={open} onOpenChange={setOpen} {...props} />
    </>
  );
}
