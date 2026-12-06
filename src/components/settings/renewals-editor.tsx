"use client";

import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveRenewalsAction, sendRenewalsExampleAction } from "@/app/(app)/impostazioni/rinnovi/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { MonitoringSettings, RenewalSettings } from "@/domain/defaults";
import {
  BODY_MAX,
  monitoringSettingsSchema,
  RENEWAL_KEYS,
  RENEWAL_VARS,
  renewalSettingsSchema,
  SUBJECT_MAX,
} from "@/domain/settings-validation";
import { renderTemplate } from "@/domain/templates";
import { EmailPreviewDialog } from "./email-preview-dialog";
import { insertPlaceholder, PlaceholderChips, PlaceholderHelp, PlaceholderWarning } from "./placeholders";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

type Values = { renewals: RenewalSettings; monitoring: MonitoringSettings };
type UserOption = { id: string; name: string; email: string; active: boolean };

function toDraft({ renewals, monitoring }: Values) {
  return {
    renewals: {
      ...renewals,
      leadDays: renewals.leadDays.join(", "),
      shortPeriodLeadDays: String(renewals.shortPeriodLeadDays),
      sendHour: String(renewals.sendHour),
    },
    monitoring: { ...monitoring, downAfterFailures: String(monitoring.downAfterFailures) },
  };
}

const integerInput = (text: string) => /^\d+$/.test(text.trim()) ? Number(text) : NaN;

export function RenewalsEditor({
  initial, users, example, adminEmail,
}: {
  initial: Values;
  users: UserOption[];
  example: Record<string, string>;
  adminEmail: string;
}) {
  const [saved, setSaved] = useState(() => toDraft(initial));
  const [draft, setDraft] = useState(saved);
  const [saving, save] = useTransition();
  const [testing, test] = useTransition();
  const [focused, setFocused] = useState<"subject" | "body">("body");
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const { renewals, monitoring } = draft;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  function setRenewal<K extends keyof typeof renewals>(key: K, value: (typeof renewals)[K]) {
    setDraft((current) => ({ ...current, renewals: { ...current.renewals, [key]: value } }));
  }

  function setMonitoring<K extends keyof typeof monitoring>(key: K, value: (typeof monitoring)[K]) {
    setDraft((current) => ({ ...current, monitoring: { ...current.monitoring, [key]: value } }));
  }

  function onSave() {
    const email = renewalSettingsSchema.safeParse({
      ...renewals,
      leadDays: renewals.leadDays.split(",").map(integerInput),
      shortPeriodLeadDays: integerInput(renewals.shortPeriodLeadDays),
      sendHour: integerInput(renewals.sendHour),
    });
    if (!email.success) {
      toast.error(email.error.issues[0]?.message ?? "Controlla le impostazioni delle email");
      return;
    }
    const alerts = monitoringSettingsSchema.safeParse({
      ...monitoring, downAfterFailures: integerInput(monitoring.downAfterFailures),
    });
    if (!alerts.success) {
      toast.error(alerts.error.issues[0]?.message ?? "Controlla le impostazioni degli avvisi");
      return;
    }
    const values = { renewals: email.data, monitoring: alerts.data };
    save(async () => {
      const result = await saveRenewalsAction(values);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      const next = toDraft(values);
      setSaved(next);
      setDraft(next);
      toast.success("Impostazioni salvate");
    });
  }

  function onTest() {
    test(async () => {
      const result = await sendRenewalsExampleAction({ subject: renewals.subject, body: renewals.body });
      if (result.ok) toast.success(`Email di prova inviata a ${adminEmail}`);
      else toast.error(result.error);
    });
  }

  return (
    <div className="space-y-6">
      <SettingsCard id="renewals-email" title="Email di rinnovo ai clienti">
        <fieldset className="min-w-0 space-y-5" disabled={saving}>
          <FieldLabel htmlFor="renewals-enabled" className="min-h-11">
            <Switch id="renewals-enabled" checked={renewals.enabled} onCheckedChange={(v) => setRenewal("enabled", v)} />
            Invia promemoria automatici
          </FieldLabel>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="renewals-days">Giorni di preavviso</FieldLabel>
              <Input id="renewals-days" className="h-11 md:h-9" value={renewals.leadDays}
                onChange={(e) => setRenewal("leadDays", e.target.value)} />
              <FieldDescription>Da uno a tre valori separati da virgola, es. 30, 7.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="renewals-short-days">Servizi mensili e bimestrali</FieldLabel>
              <Input id="renewals-short-days" inputMode="numeric" className="h-11 md:h-9" value={renewals.shortPeriodLeadDays}
                onChange={(e) => setRenewal("shortPeriodLeadDays", e.target.value)} />
              <FieldDescription>Giorni di preavviso, da 1 a 30.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="renewals-hour">Ora di invio</FieldLabel>
              <Input id="renewals-hour" inputMode="numeric" className="h-11 md:h-9" value={renewals.sendHour}
                onChange={(e) => setRenewal("sendHour", e.target.value)} />
              <FieldDescription>Da 0 a 23, ora italiana.</FieldDescription>
            </Field>
          </div>
          <FieldLabel htmlFor="renewals-copy" className="min-h-11">
            <Switch id="renewals-copy" checked={renewals.bccCompany} onCheckedChange={(v) => setRenewal("bccCompany", v)} />
            Invia una copia nascosta all&apos;email aziendale
          </FieldLabel>
          <Field>
            <FieldLabel htmlFor="renewals-subject">Oggetto</FieldLabel>
            <Input id="renewals-subject" ref={subjectRef} className="h-11 md:h-9" maxLength={SUBJECT_MAX}
              value={renewals.subject} onFocus={() => setFocused("subject")}
              onChange={(e) => setRenewal("subject", e.target.value)} />
            <PlaceholderWarning text={renewals.subject} allowed={RENEWAL_KEYS} />
          </Field>
          <Field>
            <FieldLabel htmlFor="renewals-body">Testo dell&apos;email</FieldLabel>
            <Textarea id="renewals-body" ref={bodyRef} className="min-h-48 leading-relaxed" maxLength={BODY_MAX}
              value={renewals.body} onFocus={() => setFocused("body")}
              onChange={(e) => setRenewal("body", e.target.value)} />
            <PlaceholderWarning text={renewals.body} allowed={RENEWAL_KEYS} />
          </Field>
          <PlaceholderChips vars={RENEWAL_VARS} target={focused === "subject" ? "Oggetto" : "Testo dell'email"}
            onInsert={(key) => {
              const ref = focused === "subject" ? subjectRef : bodyRef;
              insertPlaceholder(ref.current, renewals[focused], key, (text) => setRenewal(focused, text));
            }} />
          <PlaceholderHelp vars={RENEWAL_VARS} />
        </fieldset>

        <section aria-labelledby="renewals-preview" className="mt-6 space-y-3">
          <h3 id="renewals-preview" className="text-sm font-semibold">Anteprima con dati di esempio</h3>
          <div className="overflow-hidden rounded-xl border bg-card text-sm">
            <p className="border-b bg-muted/40 px-4 py-2.5 font-medium break-words">
              {renderTemplate(renewals.subject, example)}
            </p>
            <p className="px-4 py-3 leading-relaxed break-words whitespace-pre-wrap">{renderTemplate(renewals.body, example)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <EmailPreviewDialog kind="renewal" label="Promemoria di rinnovo" draft={{ subject: renewals.subject, body: renewals.body }} />
            <Button type="button" variant="outline" className="min-h-11 md:min-h-8" disabled={saving || testing} onClick={onTest}>
              {testing ? "Invio della prova…" : "Invia una prova a me"}
            </Button>
          </div>
        </section>
      </SettingsCard>

      <SettingsCard id="renewals-monitoring" title="Avvisi sui siti">
        <fieldset className="min-w-0 space-y-4" disabled={saving}>
          <fieldset>
            <legend className="text-sm font-medium">Chi riceve gli avvisi</legend>
            <FieldDescription>Se non selezioni nessuno, gli avvisi arrivano a tutti gli amministratori.</FieldDescription>
            <ul className="mt-2 grid gap-x-4 sm:grid-cols-2">
              {users.map((user) => {
                const id = `renewals-alert-${user.id}`;
                const selected = monitoring.alertUserIds.includes(user.id);
                return (
                  <li key={user.id}>
                    <FieldLabel htmlFor={id} className="min-h-11 font-normal">
                      <Checkbox id={id} checked={selected} onCheckedChange={(checked) => setMonitoring(
                        "alertUserIds",
                        checked === true
                          ? [...monitoring.alertUserIds, user.id]
                          : monitoring.alertUserIds.filter((value) => value !== user.id),
                      )} />
                      <span className="min-w-0 wrap-break-word">
                        {user.name}{user.active ? "" : " (disattivato)"}
                        <span className="block text-xs text-muted-foreground">{user.email}</span>
                      </span>
                    </FieldLabel>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          <Field className="sm:max-w-56">
            <FieldLabel htmlFor="renewals-failures">Controlli falliti di seguito</FieldLabel>
            <Input id="renewals-failures" inputMode="numeric" className="h-11 md:h-9" value={monitoring.downAfterFailures}
              onChange={(e) => setMonitoring("downAfterFailures", e.target.value)} />
            <FieldDescription>Da 1 a 12 prima dell&apos;avviso.</FieldDescription>
          </Field>
          <FieldLabel htmlFor="renewals-recovery" className="min-h-11">
            <Switch id="renewals-recovery" checked={monitoring.alertOnRecovery}
              onCheckedChange={(v) => setMonitoring("alertOnRecovery", v)} />
            Avvisa quando il sito torna online
          </FieldLabel>
        </fieldset>
      </SettingsCard>

      <SaveBar dirty={dirty} pending={saving} onSave={onSave} onReset={() => setDraft(saved)} />
    </div>
  );
}
