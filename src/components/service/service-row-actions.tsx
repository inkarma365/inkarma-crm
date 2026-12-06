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
          <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={`Azioni per ${service.description}`}>
            <MoreVertical aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="min-h-11 md:min-h-0" onSelect={() => setDialog("edit")}>
            <Pencil aria-hidden /> Modifica
          </DropdownMenuItem>
          {!cancelled && (
            <DropdownMenuItem className="min-h-11 md:min-h-0" onSelect={() => setDialog("renew")}>
              <RefreshCw aria-hidden /> Rinnovato
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className="min-h-11 md:min-h-0" onSelect={() => (cancelled ? run(() => setServiceCancelledAction(service.id, customerId, false), "Servizio riattivato") : setDialog("cancel"))}>
            {cancelled ? <RotateCcw aria-hidden /> : <Ban aria-hidden />}
            {cancelled ? "Riattiva" : "Cessa"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" className="min-h-11 md:min-h-0" onSelect={() => setDialog("delete")}>
            <Trash2 aria-hidden /> Elimina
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
            <AlertDialogTitle>{isDelete ? "Eliminare il servizio?" : "Cessare il servizio?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {isDelete
                ? `«${service.description}» verrà eliminato per sempre. Se il cliente non lo paga più, di solito conviene cessarlo.`
                : `«${service.description}» esce dal totale annuo e dai promemoria. Potrai riattivarlo quando vuoi.`}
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
            <Button
              type="button"
              variant={isDelete ? "destructive" : "default"}
              className="h-11 md:h-9"
              disabled={pending}
              onClick={() =>
                isDelete
                  ? run(() => deleteServiceAction(service.id, customerId), "Servizio eliminato")
                  : run(() => setServiceCancelledAction(service.id, customerId, true), "Servizio cessato")
              }
            >
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              {isDelete ? "Elimina" : "Cessa"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
