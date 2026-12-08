"use client";

import { useState } from "react";
import { setFolderSyncAction, updateAccountAction } from "@/app/(app)/posta/impostazioni/caselle/actions";
import { SettingsCard } from "@/components/settings/section";
import { UnsavedGuard } from "@/components/shell/unsaved-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { SPECIAL_USE_LABELS, type SpecialUse } from "@/domain/mail/types";
import { CONTROL, FormError, FormField } from "./fields";
import { formatInt } from "./logic";
import { useAction } from "./use-action";

export type FolderRow = { id: string; path: string; name: string; specialUse: SpecialUse; total: number; syncEnabled: boolean };

function FolderSwitch({ accountId, folder }: { accountId: string; folder: FolderRow }) {
  const [on, setOn] = useState(folder.syncEnabled);
  const { pending, run } = useAction();
  const inbox = folder.specialUse === "inbox";
  const label = folder.specialUse === "altro" ? folder.name : SPECIAL_USE_LABELS[folder.specialUse];
  return (
    <li className="flex min-h-11 items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{label}</p>
        <p className="truncate text-xs text-muted-foreground">
          {folder.path} · {formatInt(folder.total)} email{inbox && " · si sincronizza sempre"}
        </p>
      </div>
      <Switch
        aria-label={`Sincronizza la cartella ${folder.path}`}
        checked={inbox || on}
        disabled={inbox || pending}
        onCheckedChange={(next) => {
          setOn(next);
          run(
            async () => {
              const result = await setFolderSyncAction(accountId, folder.id, next);
              if (!result.ok) setOn(!next);
              return result;
            },
            { success: next ? `${label}: si sincronizza` : `${label}: non si sincronizza più` },
          );
        }}
      />
    </li>
  );
}

export function FoldersForm({ accountId, syncDays, folders }: { accountId: string; syncDays: number; folders: FolderRow[] }) {
  const [days, setDays] = useState(String(syncDays));
  const [saved, setSaved] = useState(String(syncDays));
  const { pending, error, run } = useAction();

  return (
    <div className="space-y-6">
      <SettingsCard id="periodo" title="Periodo sincronizzato">
        <UnsavedGuard dirty={days !== saved} />
        <form
          noValidate
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => updateAccountAction(accountId, { syncDays: days.trim() === "" ? Number.NaN : Number(days) }), {
              success: "Periodo salvato",
              then: () => setSaved(days),
            });
          }}
        >
          <FormField label="Giorni di email da scaricare" hint="Da 7 a 365." className="w-56">
            {(id, d) => <Input id={id} aria-describedby={d} className={CONTROL} type="number" min={7} max={365} value={days} onChange={(e) => setDays(e.target.value)} />}
          </FormField>
          <Button type="submit" className="mb-5.5 h-11 md:h-9" disabled={days === saved || pending}>
            Salva periodo
          </Button>
          <div className="basis-full">
            <FormError error={error} />
          </div>
        </form>
      </SettingsCard>
      <SettingsCard id="cartelle" title="Cartelle" description="Spegnendo una cartella il CRM smette di aggiornarla; sul server non cambia nulla.">
        {folders.length === 0 ? (
          <p className="text-sm text-muted-foreground">Le cartelle compaiono dopo la prima sincronizzazione.</p>
        ) : (
          <ul className="divide-y">
            {folders.map((f) => (
              <FolderSwitch key={f.id} accountId={accountId} folder={f} />
            ))}
          </ul>
        )}
      </SettingsCard>
    </div>
  );
}
