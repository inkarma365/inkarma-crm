"use client";

import { Ban, Loader2, MoreVertical, Pencil, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { deleteServiceAction, setServiceCancelledAction } from "@/components/service/actions";
import { RenewDialog } from "@/components/service/renew-button";
import { EditServiceDialog } from "@/components/service/service-form-dialog";
import type { ServiceFormData, ServiceFormOptions } from "@/components/service/types";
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useT } from "@/i18n/client";
import calendarService from "@/i18n/messages/calendar-service";
import common from "@/i18n/messages/common";

type Confirm = "edit" | "renew" | "cancel" | "delete" | null;

/** The "⋮" menu of a service row: edit, renewed, end / reactivate, delete (the last two ask first). */
export function ServiceRowActions({
  customerId,
  service,
  options,
  cancelled,
  renewTo,
}: {
  customerId: string;
  service: ServiceFormData;
  options: ServiceFormOptions;
  cancelled: boolean;
  /** Next renewal after "Rinnovato", computed by the server. */
  renewTo: string;
}) {
  const [dialog, setDialog] = useState<Confirm>(null);
  const t = useT(calendarService);
  const tc = useT(common);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(fn: () => ReturnType<typeof deleteServiceAction>, ok: string) {
    setError(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) return setError(r.error);
      toast.success(ok);
      setDialog(null);
    });
  }
  const close = (o: boolean) => {
    if (!pending && !o) {
      setDialog(null);
      setError(null);
    }
  };
  const isDelete = dialog === "delete";

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={t("row.actionsFor", { description: service.description })}>
            <MoreVertical aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="min-h-11 md:min-h-0" onSelect={() => setDialog("edit")}>
            <Pencil aria-hidden /> {tc("edit")}
          </DropdownMenuItem>
          {!cancelled && (
            <DropdownMenuItem className="min-h-11 md:min-h-0" onSelect={() => setDialog("renew")}>
              <RefreshCw aria-hidden /> {t("row.renewed")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className="min-h-11 md:min-h-0" onSelect={() => (cancelled ? run(() => setServiceCancelledAction(service.id, customerId, false), t("row.resumed")) : setDialog("cancel"))}>
            {cancelled ? <RotateCcw aria-hidden /> : <Ban aria-hidden />}
            {cancelled ? t("row.resume") : t("row.end")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" className="min-h-11 md:min-h-0" onSelect={() => setDialog("delete")}>
            <Trash2 aria-hidden /> {tc("delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <EditServiceDialog open={dialog === "edit"} onOpenChange={(o) => !o && setDialog(null)} customerId={customerId} options={options} service={service} />
      <RenewDialog
        open={dialog === "renew"}
        onOpenChange={(o) => !o && setDialog(null)}
        serviceId={service.id}
        customerId={customerId}
        from={service.nextRenewalAt}
        to={renewTo}
      />
      <AlertDialog open={dialog === "cancel" || isDelete} onOpenChange={close}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{isDelete ? t("row.deleteTitle") : t("row.endTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {isDelete ? t("row.deleteText", { description: service.description }) : t("row.endText", { description: service.description })}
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
            <Button
              type="button"
              variant={isDelete ? "destructive" : "default"}
              className="h-11 md:h-9"
              disabled={pending}
              onClick={() =>
                isDelete
                  ? run(() => deleteServiceAction(service.id, customerId), t("row.deleted"))
                  : run(() => setServiceCancelledAction(service.id, customerId, true), t("row.ended"))
              }
            >
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              {isDelete ? tc("delete") : t("row.end")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
