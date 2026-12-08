"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { setApiEnabledAction } from "@/app/(app)/impostazioni/api/actions";
import { Badge } from "@/components/ui/badge";
import { FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { useHydrated } from "@/hooks/use-hydrated";
import { SettingsCard } from "../section";

/** Kill switch: setting "API esterna attiva" and the state of the `API_DISABLED` env (which always wins). */
export function ApiSwitchCard({ enabled, envDisabled }: { enabled: boolean; envDisabled: boolean }) {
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
      toast.success(next ? "API esterna attiva" : "API esterna spenta");
    });
  }

  return (
    <SettingsCard
      id="api-interruttore"
      title="Interruttore"
      description="Spenta, ogni richiesta a /api/v1 e /api/mcp riceve 503: nessuna chiave funziona, anche se valida."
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
          API esterna attiva
        </FieldLabel>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          Variabile <code className="font-mono text-xs">API_DISABLED</code>:
          {envDisabled ? (
            <Badge variant="secondary">impostata a 1, le API restano spente qualunque sia l&apos;interruttore</Badge>
          ) : (
            <Badge variant="outline">non impostata</Badge>
          )}
        </p>
      </div>
    </SettingsCard>
  );
}
