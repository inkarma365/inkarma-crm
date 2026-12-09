"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { setApiEnabledAction } from "@/app/(app)/impostazioni/api/actions";
import { Badge } from "@/components/ui/badge";
import { FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/api-settings";
import { useHydrated } from "@/hooks/use-hydrated";
import { SettingsCard } from "../section";

/** Kill switch: setting "API esterna attiva" and the state of the `API_DISABLED` env (which always wins). */
export function ApiSwitchCard({ enabled, envDisabled }: { enabled: boolean; envDisabled: boolean }) {
  const t = useT(messages);
  const hydrated = useHydrated();
  const [value, setValue] = useState(enabled);
  const [busy, start] = useTransition();

  function change(next: boolean) {
    start(async () => {
      const r = await setApiEnabledAction(next);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setValue(next);
      toast.success(next ? t("switch.on") : t("switch.off"));
    });
  }

  return (
    <SettingsCard
      id="api-interruttore"
      title={t("switch.title")}
      description={t("switch.description")}
    >
      <div className="grid gap-3">
        <FieldLabel htmlFor="api-enabled" className="min-h-11">
          <Switch
            id="api-enabled"
            checked={value}
            disabled={!hydrated || busy}
            data-hydrated={hydrated}
            onCheckedChange={change}
          />
          {t("switch.label")}
        </FieldLabel>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {t("switch.variable")} <code className="font-mono text-xs">API_DISABLED</code>:
          {envDisabled ? (
            <Badge variant="secondary">{t("switch.envSet")}</Badge>
          ) : (
            <Badge variant="outline">{t("switch.envUnset")}</Badge>
          )}
        </p>
      </div>
    </SettingsCard>
  );
}
