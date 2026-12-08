"use client";

import { Ban, Loader2, MoreVertical, Pencil, Plus, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { deleteServiceAction, setServiceCancelledAction } from "@/components/service/actions";
import { RenewDialog } from "@/components/service/renew-button";
import { AddonServiceDialog, EditServiceDialog } from "@/components/service/service-form-dialog";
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
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";

type Confirm = "edit" | "addon" | "renew" | "cancel" | "delete" | null;

/** The "⋮" menu of a service row: edit, add-on, renewal, end / reactivate, delete (the last two ask first). */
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
  /** Next renewal after «Registra rinnovo», computed by the server. */
  renewTo: string;
}) {
  const [withChildren, setWithChildren] = useState(false);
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
      setWithChildren(false);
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
              <RefreshCw aria-hidden /> Registra rinnovo
            </DropdownMenuItem>
          )}
          {!cancelled && !service.parentServiceId && (
            <DropdownMenuItem className="min-h-11 md:min-h-0" onSelect={() => setDialog("addon")}>
              <Plus aria-hidden /> Aggiungi servizio aggiuntivo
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
      <AddonServiceDialog open={dialog === "addon"} onOpenChange={(o) => !o && setDialog(null)} customerId={customerId} options={options} parent={service} />
      <RenewDialog
        open={dialog === "renew"}
        onOpenChange={(o) => !o && setDialog(null)}
        item={{
          kind: "servizio",
          id: service.id,
          customerId,
          label: service.description,
          from: service.nextRenewalAt,
          to: renewTo,
          amountCents: service.priceCents,
          paymentMethod: service.paymentMethod,
        }}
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
          {!isDelete && service.activeChildCount > 0 && (
            <div className="flex min-h-11 items-center gap-3 md:min-h-0">
              <Checkbox id={`children-${service.id}`} checked={withChildren} onCheckedChange={(v) => setWithChildren(v === true)} disabled={pending} className="size-5" />
              <Label htmlFor={`children-${service.id}`} className="flex-1 cursor-pointer font-normal">
                {service.activeChildCount === 1
                  ? "Cessare anche il servizio aggiuntivo?"
                  : `Cessare anche i ${service.activeChildCount} servizi aggiuntivi?`}
              </Label>
            </div>
          )}
          {isDelete && service.childCount > 0 && (
            <p className="text-sm font-medium text-amber-800 dark:text-amber-400">
              {service.childCount === 1
                ? "Il suo servizio aggiuntivo resta, come servizio a sé."
                : `I suoi ${service.childCount} servizi aggiuntivi restano, come servizi a sé.`}
            </p>
          )}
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
                  : run(() => setServiceCancelledAction(service.id, customerId, true, withChildren), "Servizio cessato")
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
