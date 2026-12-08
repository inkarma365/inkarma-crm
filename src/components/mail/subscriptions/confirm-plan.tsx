"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { planned, rowId, type Cleanup, type Plan } from "./logic";

export type Pending = { plan: Plan; cleanup?: Cleanup };

const senders = (n: number) => (n === 1 ? "1 mittente" : `${n} mittenti`);

/** Before anything leaves: which emails are sent, what is finished on a site, what is skipped. */
export function ConfirmPlan({ pending, onCancel, onConfirm }: { pending: Pending | null; onCancel: () => void; onConfirm: (p: Pending) => void }) {
  const plan = pending?.plan;
  const total = plan ? planned(plan).length : 0;
  const cleanup = pending?.cleanup;
  const confirm =
    cleanup === "trash" ? "Disiscrivi ed elimina" : cleanup === "archive" ? "Disiscrivi e archivia" : "Disiscrivi";
  return (
    <AlertDialog open={!!pending} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent className="max-h-[85dvh] overflow-y-auto">
        {pending && plan && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {total === 0 ? "Niente da disiscrivere" : `Disiscriverti da ${total === 1 ? planned(plan)[0].name : senders(total)}?`}
              </AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-3 text-left break-words">
                  {plan.oneClick.length > 0 && <p>Con un clic: {senders(plan.oneClick.length)}.</p>}
                  {plan.mailto.length > 0 && (
                    <div>
                      <p>{plan.mailto.length === 1 ? "Il CRM invia questa email:" : "Il CRM invia queste email:"}</p>
                      <ul className="mt-1 space-y-1">
                        {plan.mailto.map((r) => (
                          <li key={rowId(r)} className="rounded-md bg-muted px-2 py-1 text-foreground">
                            A: {r.mailto?.to}
                            <br />
                            Oggetto: {r.mailto?.subject}
                            <br />
                            Testo: unsubscribe
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {plan.link.length > 0 && (
                    <p>
                      {plan.link.length === 1 ? "1 si completa" : `${plan.link.length} si completano`} sul sito del mittente: apri il sito dalla riga.
                    </p>
                  )}
                  {cleanup && total > 0 && (
                    <p>
                      {cleanup === "trash"
                        ? "Poi tutte le loro email finiscono nel cestino, anche sul server."
                        : "Poi tutte le loro email vengono archiviate, anche sul server."}
                    </p>
                  )}
                  {plan.skipped.length > 0 && (
                    <div>
                      <p>Restano fuori:</p>
                      <ul className="mt-1 list-disc pl-5">
                        {plan.skipped.map(({ row, reason }) => (
                          <li key={rowId(row)}>
                            {row.name}: {reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Annulla</AlertDialogCancel>
              {total > 0 && (
                <AlertDialogAction variant={cleanup === "trash" ? "destructive" : "default"} onClick={() => onConfirm(pending)}>
                  {confirm}
                </AlertDialogAction>
              )}
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
