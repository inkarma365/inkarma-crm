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
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/mailset-subs";
import { planned, rowId, type Cleanup, type Plan } from "./logic";

export type Pending = { plan: Plan; cleanup?: Cleanup };

/** Before anything leaves: which emails are sent, what is finished on a site, what is skipped. */
export function ConfirmPlan({ pending, onCancel, onConfirm }: { pending: Pending | null; onCancel: () => void; onConfirm: (p: Pending) => void }) {
  const t = useT(messages);
  const plan = pending?.plan;
  const total = plan ? planned(plan).length : 0;
  const cleanup = pending?.cleanup;
  const confirm =
    t(cleanup === "trash" ? "confirm.trash" : cleanup === "archive" ? "confirm.archive" : "confirm.unsubscribe");
  return (
    <AlertDialog open={!!pending} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent className="max-h-[85dvh] overflow-y-auto">
        {pending && plan && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {total === 0
                  ? t("confirm.nothing")
                  : total === 1
                    ? t("confirm.titleOne", { name: planned(plan)[0].name })
                    : t.plural("confirm.titleMany", total)}
              </AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-3 text-left break-words">
                  {plan.oneClick.length > 0 && <p>{t.plural("confirm.oneClick", plan.oneClick.length)}</p>}
                  {plan.mailto.length > 0 && (
                    <div>
                      <p>{plan.mailto.length === 1 ? t("confirm.sendsOne") : t("confirm.sendsMany")}</p>
                      <ul className="mt-1 space-y-1">
                        {plan.mailto.map((r) => (
                          <li key={rowId(r)} className="rounded-md bg-muted px-2 py-1 text-foreground">
                            {t("confirm.to", { address: r.mailto?.to ?? "" })}
                            <br />
                            {t("confirm.subject", { subject: r.mailto?.subject ?? "" })}
                            <br />
                            {t("confirm.body")}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {plan.link.length > 0 && (
                    <p>
                      {t.plural("confirm.onSite", plan.link.length)}
                    </p>
                  )}
                  {cleanup && total > 0 && (
                    <p>
                      {cleanup === "trash" ? t("confirm.thenTrash") : t("confirm.thenArchive")}
                    </p>
                  )}
                  {plan.skipped.length > 0 && (
                    <div>
                      <p>{t("confirm.skipped")}</p>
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
              <AlertDialogCancel>{t("confirm.cancel")}</AlertDialogCancel>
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
