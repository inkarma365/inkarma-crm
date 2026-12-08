"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { deleteAccountAction, syncNowAction, updateAccountAction } from "@/app/(app)/posta/impostazioni/caselle/actions";
import { SettingsCard } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import accounts from "@/i18n/messages/mailset-accounts";
import { useT } from "@/i18n/client";
import { ConfirmDelete } from "./confirm-delete";
import { FormError } from "./fields";
import { useAction } from "./use-action";

export function SyncNowButton({ accountId }: { accountId: string }) {
  const t = useT(accounts);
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
      {pending ? t("sync.now") : t("sync.syncNow")}
    </Button>
  );
}

export function DangerZone({ accountId, name, enabled }: { accountId: string; name: string; enabled: boolean }) {
  const t = useT(accounts);
  const router = useRouter();
  const { pending, error, run } = useAction();
  return (
    <SettingsCard id="pericolo" title={t("danger.title")}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-64 text-sm">
            {enabled
              ? t("danger.disableText")
              : t("danger.disabledText")}
          </p>
          <Button
            type="button"
            variant="outline"
            className="h-11 md:h-8"
            disabled={pending}
            onClick={() =>
              run(() => updateAccountAction(accountId, { enabled: !enabled }), {
                success: enabled ? t("danger.disabled") : t("danger.enabled"),
              })
            }
          >
            {enabled ? t("danger.disable") : t("danger.enable")}
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5">
          <p className="min-w-0 flex-1 basis-64 text-sm">
            {t("danger.deleteText")}
          </p>
          <ConfirmDelete
            trigger={t("danger.deleteTrigger")}
            title={t("danger.deleteTitle", { name })}
            description={t("danger.deleteDescription")}
            confirm={t("danger.deleteConfirm")}
            pending={pending}
            onConfirm={() =>
              run(() => deleteAccountAction(accountId), {
                success: t("danger.deleted"),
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
