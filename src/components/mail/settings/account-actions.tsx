"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { deleteAccountAction, syncNowAction, updateAccountAction } from "@/app/(app)/posta/impostazioni/caselle/actions";
import { SettingsCard } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { ConfirmDelete } from "./confirm-delete";
import { FormError } from "./fields";
import { useAction } from "./use-action";

export function SyncNowButton({ accountId }: { accountId: string }) {
  const { pending, run } = useAction();
  return (
    <Button
      type="button"
      variant="outline"
      className="h-11 md:h-8"
      disabled={pending}
      onClick={() => run(() => syncNowAction(accountId), { success: (r) => r.message })}
    >
      {pending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw aria-hidden />}
      {pending ? "Sincronizzo…" : "Sincronizza ora"}
    </Button>
  );
}

export function DangerZone({ accountId, name, enabled }: { accountId: string; name: string; enabled: boolean }) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  return (
    <SettingsCard id="pericolo" title="Zona pericolosa">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-64 text-sm">
            {enabled
              ? "Disattivando la casella il CRM smette di sincronizzarla. Le email già scaricate restano."
              : "La casella è disattivata: il CRM non la sincronizza."}
          </p>
          <Button
            type="button"
            variant="outline"
            className="h-11 md:h-8"
            disabled={pending}
            onClick={() =>
              run(() => updateAccountAction(accountId, { enabled: !enabled }), {
                success: enabled ? "Casella disattivata" : "Casella riattivata",
              })
            }
          >
            {enabled ? "Disattiva casella" : "Riattiva casella"}
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5">
          <p className="min-w-0 flex-1 basis-64 text-sm">
            Eliminando la casella dal CRM spariscono le email scaricate, le bozze e le sue regole. Sul server di posta non cambia nulla.
          </p>
          <ConfirmDelete
            trigger="Elimina dal CRM"
            title={`Eliminare «${name}» dal CRM?`}
            description="Email scaricate, bozze e regole della casella vengono cancellate dal CRM. Il server di posta non viene toccato."
            confirm="Elimina casella"
            pending={pending}
            onConfirm={() =>
              run(() => deleteAccountAction(accountId), {
                success: "Casella eliminata",
                refresh: false,
                then: () => router.replace("/posta/impostazioni/caselle"),
              })
            }
          />
        </div>
        <FormError error={error} />
      </div>
    </SettingsCard>
  );
}
