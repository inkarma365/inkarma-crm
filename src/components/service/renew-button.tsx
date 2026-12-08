"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { markServiceRenewedAction } from "@/components/service/actions";
import { formatKey } from "@/components/service/types";
import { useLocale, useT } from "@/i18n/client";
import calendarService from "@/i18n/messages/calendar-service";
import common from "@/i18n/messages/common";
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
  const t = useT(calendarService);
  const tc = useT(common);
  const locale = useLocale();
  function confirm() {
    setError(null);
    start(async () => {
      const r = await markServiceRenewedAction(serviceId, customerId);
      if (!r.ok) return setError(r.error);
      toast.success(t("renew.done"));
      onOpenChange(false);
    });
  }
  return (
    <AlertDialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("renew.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("renew.text", { from: formatKey(from, locale), to: formatKey(to, locale) })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-9" disabled={pending}>
            {tc("cancel")}
          </AlertDialogCancel>
          {/* plain Button: AlertDialogAction would close the dialog before the action resolves */}
          <Button type="button" className="h-11 md:h-9" onClick={confirm} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {t("renew.button")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The "Rinnovato" button of the /rinnovi rows. */
export function RenewButton(props: { serviceId: string; customerId?: string; from: string; to: string }) {
  const [open, setOpen] = useState(false);
  const t = useT(calendarService);
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="h-11 md:h-8" onClick={() => setOpen(true)}>
        <RefreshCw aria-hidden />
        {t("renew.button")}
      </Button>
      <RenewDialog open={open} onOpenChange={setOpen} {...props} />
    </>
  );
}
