"use client";

import { useState } from "react";
import {
  saveGeneralAction,
  saveNotificationsAction,
  updateAccountAction,
} from "@/app/(app)/posta/impostazioni/caselle/actions";
import { SaveBar } from "@/components/settings/save-bar";
import { SettingsCard } from "@/components/settings/section";
import { Input } from "@/components/ui/input";
import { NOTIFY_LEVEL_LABELS, NOTIFY_LEVELS, type NotifyLevel } from "@/domain/mail/types";
import { CheckRow, CONTROL, FormError, FormField, NativeSelect } from "./fields";
import { AccessFields, IdentityFields, type IdentityDraft, type Person } from "./identity-fields";
import { PasswordField } from "./password-field";
import { ConnectionTester, serverValues, ServerFields, type ServerDraft } from "./server-fields";
import { useAction } from "./use-action";
import { useDraft } from "./use-draft";

export function GeneralForm({
  accountId,
  initial,
  operators,
  access,
}: {
  accountId: string;
  initial: IdentityDraft;
  operators: Person[];
  access: string[];
}) {
  const { draft, dirty, patch, reset, commit } = useDraft({ identity: initial, access: [...access].sort() });
  const { pending, error, run } = useAction();
  const { identity } = draft;

  return (
    <>
      <SettingsCard id="generale" title="Generale">
        <div className="space-y-5">
          <IdentityFields value={identity} onChange={(p) => patch({ identity: { ...identity, ...p } })} />
          <AccessFields operators={operators} selected={draft.access} onChange={(ids) => patch({ access: [...ids].sort() })} />
          <FormError error={error} />
        </div>
      </SettingsCard>
      <SaveBar
        dirty={dirty}
        pending={pending}
        onReset={reset}
        onSave={() => {
          const { monogram, ...rest } = identity;
          run(
            () => saveGeneralAction(accountId, { ...rest, ...(monogram.trim() ? { monogram: monogram.trim() } : {}) }, draft.access),
            { success: "Casella salvata", then: commit },
          );
        }}
      />
    </>
  );
}

export function ServerForm({ accountId, initial }: { accountId: string; initial: { email: string; server: ServerDraft } }) {
  const { draft, dirty, patch, reset, commit } = useDraft(initial);
  const [password, setPassword] = useState<string | null>(null);
  const { pending, error, run } = useAction();
  const typed = password ?? "";

  return (
    <>
      <SettingsCard id="server" title="Server" description="Come il CRM legge e invia la posta di questa casella.">
        <div className="space-y-5">
          <FormField label="Indirizzo email" className="sm:max-w-sm">
            {(id) => <Input id={id} className={CONTROL} type="email" autoComplete="off" autoCapitalize="off" spellCheck={false} value={draft.email} onChange={(e) => patch({ email: e.target.value })} />}
          </FormField>
          <ServerFields value={draft.server} onChange={(p) => patch({ server: { ...draft.server, ...p } })}>
            <FormField label="Password" hint="Salvata cifrata: non torna mai nel browser.">
              {(id, d) => <PasswordField id={id} describedBy={d} value={password} onChange={setPassword} />}
            </FormField>
          </ServerFields>
          <ConnectionTester input={() => ({ ...serverValues(draft.server), accountId, email: draft.email.trim(), password: typed })} />
          <FormError error={error} />
        </div>
      </SettingsCard>
      <SaveBar
        dirty={dirty || typed !== ""}
        pending={pending}
        onReset={() => {
          reset();
          setPassword(null);
        }}
        onSave={() =>
          run(
            () => updateAccountAction(accountId, { ...serverValues(draft.server), email: draft.email.trim(), ...(typed ? { password: typed } : {}) }),
            {
              success: "Server salvato",
              then: () => {
                commit();
                setPassword(null);
              },
            },
          )
        }
      />
    </>
  );
}

export function NotificationsForm({
  accountId,
  initial,
  people,
}: {
  accountId: string;
  initial: { notifyLevel: NotifyLevel; notify: Record<string, boolean> };
  people: (Person & { admin: boolean })[];
}) {
  const { draft, dirty, patch, reset, commit } = useDraft(initial);
  const { pending, error, run } = useAction();

  return (
    <>
      <SettingsCard id="notifiche" title="Notifiche" description="Le notifiche arrivano sui dispositivi che le hanno attivate dal profilo.">
        <div className="space-y-5">
          <FormField label="Notifica per" className="sm:max-w-xs">
            {(id) => (
              <NativeSelect id={id} value={draft.notifyLevel} onChange={(e) => patch({ notifyLevel: e.target.value as NotifyLevel })}>
                {NOTIFY_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {NOTIFY_LEVEL_LABELS[level]}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <fieldset>
            <legend className="mb-1 text-sm font-medium">Chi riceve le notifiche</legend>
            <p className="mb-1 text-xs text-muted-foreground">Compaiono gli amministratori e gli operatori con accesso alla casella.</p>
            {people.map((p) => (
              <CheckRow
                key={p.id}
                label={p.name}
                hint={p.admin ? `${p.email} · amministratore` : p.email}
                checked={draft.notify[p.id] ?? false}
                onChange={(on) => patch({ notify: { ...draft.notify, [p.id]: on } })}
              />
            ))}
          </fieldset>
          <FormError error={error} />
        </div>
      </SettingsCard>
      <SaveBar
        dirty={dirty}
        pending={pending}
        onReset={reset}
        onSave={() => run(() => saveNotificationsAction(accountId, draft.notifyLevel, draft.notify), { success: "Notifiche salvate", then: commit })}
      />
    </>
  );
}
