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
import { useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import accounts from "@/i18n/messages/mailset-accounts";
import { NOTIFY_LEVELS, type NotifyLevel } from "@/domain/mail/types";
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
  const t = useT(accounts);
  const { draft, dirty, patch, reset, commit } = useDraft({ identity: initial, access: [...access].sort() });
  const { pending, error, run } = useAction();
  const { identity } = draft;

  return (
    <>
      <SettingsCard id="generale" title={t("general.title")}>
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
            { success: t("general.saved"), then: commit },
          );
        }}
      />
    </>
  );
}

export function ServerForm({ accountId, initial }: { accountId: string; initial: { email: string; server: ServerDraft } }) {
  const t = useT(accounts);
  const { draft, dirty, patch, reset, commit } = useDraft(initial);
  const [password, setPassword] = useState<string | null>(null);
  const { pending, error, run } = useAction();
  const typed = password ?? "";

  return (
    <>
      <SettingsCard id="server" title={t("server.title")} description={t("server.description")}>
        <div className="space-y-5">
          <FormField label={t("server.email")} className="sm:max-w-sm">
            {(id) => <Input id={id} className={CONTROL} type="email" autoComplete="off" autoCapitalize="off" spellCheck={false} value={draft.email} onChange={(e) => patch({ email: e.target.value })} />}
          </FormField>
          <ServerFields value={draft.server} onChange={(p) => patch({ server: { ...draft.server, ...p } })}>
            <FormField label={t("wizard.password")} hint={t("password.hint")}>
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
              success: t("server.saved"),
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
  const t = useT(accounts);
  const tl = useT(labels);
  const { draft, dirty, patch, reset, commit } = useDraft(initial);
  const { pending, error, run } = useAction();

  return (
    <>
      <SettingsCard id="notifiche" title={t("notifications.title")} description={t("notifications.description")}>
        <div className="space-y-5">
          <FormField label={t("notifications.notifyFor")} className="sm:max-w-xs">
            {(id) => (
              <NativeSelect id={id} value={draft.notifyLevel} onChange={(e) => patch({ notifyLevel: e.target.value as NotifyLevel })}>
                {NOTIFY_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {tl(`mail.notifyLevel.${level}`)}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <fieldset>
            <legend className="mb-1 text-sm font-medium">{t("notifications.whoTitle")}</legend>
            <p className="mb-1 text-xs text-muted-foreground">{t("notifications.whoHint")}</p>
            {people.map((p) => (
              <CheckRow
                key={p.id}
                label={p.name}
                hint={p.admin ? t("notifications.adminHint", { email: p.email }) : p.email}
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
        onSave={() => run(() => saveNotificationsAction(accountId, draft.notifyLevel, draft.notify), { success: t("notifications.saved"), then: commit })}
      />
    </>
  );
}
