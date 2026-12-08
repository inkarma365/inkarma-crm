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
import type { MonitoringSettings, RenewalSettings, Settings } from "@/domain/defaults";
import { PAYMENT_INSTRUCTIONS_MAX, PAYMENT_METHOD_OPTIONS, PAYMENT_METHODS, type PaymentMethod } from "@/domain/payment";
import {
  BODY_MAX,
  monitoringSettingsSchema,
  paymentSettingsSchema,
  RENEWAL_KEYS,
  RENEWAL_VARS,
  renewalSettingsSchema,
  SUBJECT_MAX,
} from "@/domain/settings-validation";
import { SIGN } from "@/domain/default-templates";
import { renderTemplate } from "@/domain/templates";
import { useLocale, useT } from "@/i18n/client";
import messages from "@/i18n/messages/settings-monitoring";
import shared from "@/i18n/messages/settings-shared";
import { localizeZodIssue } from "@/i18n/zod";
import { EmailPreviewDialog } from "./email-preview-dialog";
import { insertPlaceholder, PlaceholderChips, PlaceholderHelp, PlaceholderWarning } from "./placeholders";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

/** overdueFrom is written by the server only: the form neither shows it as a field nor sends it. */
type Values = { renewals: Omit<RenewalSettings, "overdueFrom">; payments: Settings["payments"]; monitoring: MonitoringSettings };
type UserOption = { id: string; name: string; email: string; active: boolean };

function toDraft({ renewals, payments, monitoring }: Values) {
  return {
    // every method, so that emptying a field clears the saved text
    payments: Object.fromEntries(PAYMENT_METHODS.map((m) => [m, payments.instructions[m] ?? ""])) as Record<PaymentMethod, string>,
    renewals: {
      ...renewals,
      leadDays: renewals.leadDays.join(", "),
      shortPeriodLeadDays: String(renewals.shortPeriodLeadDays),
      sendHour: String(renewals.sendHour),
      overdueDays: renewals.overdueDays.join(", "),
    },
    monitoring: { ...monitoring, downAfterFailures: String(monitoring.downAfterFailures) },
  };
}

const integerInput = (text: string) => /^\d+$/.test(text.trim()) ? Number(text) : NaN;

const HAS_PAYMENT = /\{\{\s*pagamento\s*\}\}/;

/** `body` with {{pagamento}} added at the end, before the default sign-off when it closes the text. */
const withPayment = (body: string) =>
  body.endsWith(SIGN) ? `${body.slice(0, -SIGN.length)}\n\n{{pagamento}}${SIGN}` : `${body.trimEnd()}\n\n{{pagamento}}`;

/** Non-blocking: payment instructions are written but this text never shows them. */
function PaymentWarning({ onInsert }: { onInsert: () => void }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-amber-800 dark:text-amber-400">
      <span>Hai scritto istruzioni di pagamento, ma questo testo non le mostra: manca {"{{pagamento}}"}.</span>
      <Button type="button" variant="outline" size="sm" className="h-11 md:h-8" onClick={onInsert}>
        Inserisci {"{{pagamento}}"}
      </Button>
    </div>
  );
}

export function RenewalsEditor({
  initial, users, example, overdueExample, adminEmail, overdueSince,
}: {
  initial: Values;
  /** Day the solleciti were switched on, when they are on. */
  overdueSince: string | null;
  users: UserOption[];
  example: Record<string, string>;
  overdueExample: Record<string, string>;
  adminEmail: string;
}) {
  const t = useT(messages);
  const ts = useT(shared);
  const locale = useLocale();
  const [saved, setSaved] = useState(() => toDraft(initial));
  const [draft, setDraft] = useState(saved);
  const [saving, save] = useTransition();
  const [testing, test] = useTransition();
  const [focused, setFocused] = useState<"subject" | "body">("body");
  const [overdueFocused, setOverdueFocused] = useState<"overdueSubject" | "overdueBody">("overdueBody");
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const overdueSubjectRef = useRef<HTMLInputElement>(null);
  const overdueBodyRef = useRef<HTMLTextAreaElement>(null);
  const { renewals, payments, monitoring } = draft;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const hasInstructions = Object.values(payments).some((text) => text.trim());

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
      overdueDays: renewals.overdueDays.split(",").map(integerInput),
    });
    if (!email.success) {
      toast.error(email.error.issues[0] ? localizeZodIssue(email.error.issues[0], locale) : t("renewals.checkEmail"));
      return;
    }
    const alerts = monitoringSettingsSchema.safeParse({
      ...monitoring, downAfterFailures: integerInput(monitoring.downAfterFailures),
    });
    if (!alerts.success) {
      toast.error(alerts.error.issues[0] ? localizeZodIssue(alerts.error.issues[0], locale) : t("renewals.checkAlerts"));
      return;
    }
    const instructions = paymentSettingsSchema.safeParse({ instructions: payments });
    if (!instructions.success) {
      toast.error(instructions.error.issues[0]?.message ?? "Controlla le istruzioni di pagamento");
      return;
    }
    const values = { renewals: email.data, payments: instructions.data, monitoring: alerts.data };
    save(async () => {
      const result = await saveRenewalsAction(values);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      const next = toDraft(values);
      setSaved(next);
      setDraft(next);
      toast.success(t("common.saved"));
    });
  }

  function onTest(kind: "renewal" | "overdue" = "renewal") {
    test(async () => {
      const tpl = kind === "overdue"
        ? { subject: renewals.overdueSubject, body: renewals.overdueBody }
        : { subject: renewals.subject, body: renewals.body };
      const result = await sendRenewalsExampleAction(tpl, kind);
      if (result.ok) toast.success(t("renewals.testSent", { email: adminEmail }));
      else toast.error(result.error);
    });
  }

  return (
    <div className="space-y-6">
      <SettingsCard id="renewals-email" title={t("renewals.emailTitle")}>
        <fieldset className="min-w-0 space-y-5" disabled={saving}>
          <FieldLabel htmlFor="renewals-enabled" className="min-h-11">
            <Switch id="renewals-enabled" checked={renewals.enabled} onCheckedChange={(v) => setRenewal("enabled", v)} />
            {t("renewals.enabled")}
          </FieldLabel>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="renewals-days">{t("renewals.leadDays")}</FieldLabel>
              <Input id="renewals-days" className="h-11 md:h-9" value={renewals.leadDays}
                onChange={(e) => setRenewal("leadDays", e.target.value)} />
              <FieldDescription>{t("renewals.leadDaysHint")}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="renewals-short-days">{t("renewals.shortDays")}</FieldLabel>
              <Input id="renewals-short-days" inputMode="numeric" className="h-11 md:h-9" value={renewals.shortPeriodLeadDays}
                onChange={(e) => setRenewal("shortPeriodLeadDays", e.target.value)} />
              <FieldDescription>{t("renewals.shortDaysHint")}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="renewals-hour">{t("renewals.hour")}</FieldLabel>
              <Input id="renewals-hour" inputMode="numeric" className="h-11 md:h-9" value={renewals.sendHour}
                onChange={(e) => setRenewal("sendHour", e.target.value)} />
              <FieldDescription>{t("renewals.hourHint")}</FieldDescription>
            </Field>
          </div>
          <FieldLabel htmlFor="renewals-copy" className="min-h-11">
            <Switch id="renewals-copy" checked={renewals.bccCompany} onCheckedChange={(v) => setRenewal("bccCompany", v)} />
            {t("renewals.bcc")}
          </FieldLabel>
          <Field>
            <FieldLabel htmlFor="renewals-subject">{t("renewals.subject")}</FieldLabel>
            <Input id="renewals-subject" ref={subjectRef} className="h-11 md:h-9" maxLength={SUBJECT_MAX}
              value={renewals.subject} onFocus={() => setFocused("subject")}
              onChange={(e) => setRenewal("subject", e.target.value)} />
            <PlaceholderWarning text={renewals.subject} allowed={RENEWAL_KEYS} />
          </Field>
          <Field>
            <FieldLabel htmlFor="renewals-body">{t("renewals.body")}</FieldLabel>
            <Textarea id="renewals-body" ref={bodyRef} className="min-h-48 leading-relaxed" maxLength={BODY_MAX}
              value={renewals.body} onFocus={() => setFocused("body")}
              onChange={(e) => setRenewal("body", e.target.value)} />
            <PlaceholderWarning text={renewals.body} allowed={RENEWAL_KEYS} />
            {hasInstructions && !HAS_PAYMENT.test(renewals.body) && (
              <PaymentWarning onInsert={() => setRenewal("body", withPayment(renewals.body))} />
            )}
          </Field>
          <PlaceholderChips vars={RENEWAL_VARS} target={focused === "subject" ? t("renewals.subject") : t("renewals.body")}
            onInsert={(key) => {
              const ref = focused === "subject" ? subjectRef : bodyRef;
              insertPlaceholder(ref.current, renewals[focused], key, (text) => setRenewal(focused, text));
            }} />
          <PlaceholderHelp vars={RENEWAL_VARS} />
          {locale === "hr" && <p className="text-sm text-muted-foreground">{t("renewals.customerLanguage")}</p>}
        </fieldset>

        <section aria-labelledby="renewals-preview" className="mt-6 space-y-3">
          <h3 id="renewals-preview" className="text-sm font-semibold">{t("renewals.previewTitle")}</h3>
          <div className="overflow-hidden rounded-xl border bg-card text-sm">
            <p className="border-b bg-muted/40 px-4 py-2.5 font-medium break-words">
              {renderTemplate(renewals.subject, example)}
            </p>
            <p className="px-4 py-3 leading-relaxed break-words whitespace-pre-wrap">{renderTemplate(renewals.body, example).replace(/\n{3,}/g, "\n\n")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <EmailPreviewDialog kind="renewal" label={t("renewals.previewLabel")} draft={{ subject: renewals.subject, body: renewals.body }} />
            <Button type="button" variant="outline" className="min-h-11 md:min-h-8" disabled={saving || testing} onClick={() => onTest()}>
              {testing ? ts("preview.sending") : ts("preview.send")}
            </Button>
          </div>
        </section>
      </SettingsCard>

      <SettingsCard id="renewals-overdue" title="Sollecito dopo la scadenza">
        <fieldset className="min-w-0 space-y-5" disabled={saving}>
          <FieldLabel htmlFor="overdue-enabled" className="min-h-11">
            <Switch id="overdue-enabled" checked={renewals.overdueEnabled} onCheckedChange={(v) => setRenewal("overdueEnabled", v)} />
            Invia un sollecito per i servizi scaduti e non rinnovati
          </FieldLabel>
          <p className="text-sm text-muted-foreground">
            I solleciti riguardano i servizi che scadono da oggi in poi: quelli già scaduti restano nell&apos;elenco «scaduto · da
            pagare» in Rinnovi.
            {overdueSince && ` Accesi per le scadenze dal ${overdueSince.split("-").reverse().join("/")}.`}
          </p>
          <Field className="sm:max-w-72">
            <FieldLabel htmlFor="overdue-days">Giorni dopo la scadenza</FieldLabel>
            <Input id="overdue-days" className="h-11 md:h-9" value={renewals.overdueDays}
              onChange={(e) => setRenewal("overdueDays", e.target.value)} />
            <FieldDescription>Da uno a tre valori da 1 a 90, es. 3, 15. Vale per i servizi, non per i domini.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="overdue-subject">Oggetto del sollecito</FieldLabel>
            <Input id="overdue-subject" ref={overdueSubjectRef} className="h-11 md:h-9" maxLength={SUBJECT_MAX}
              value={renewals.overdueSubject} onFocus={() => setOverdueFocused("overdueSubject")}
              onChange={(e) => setRenewal("overdueSubject", e.target.value)} />
            <PlaceholderWarning text={renewals.overdueSubject} allowed={RENEWAL_KEYS} />
          </Field>
          <Field>
            <FieldLabel htmlFor="overdue-body">Testo del sollecito</FieldLabel>
            <Textarea id="overdue-body" ref={overdueBodyRef} className="min-h-48 leading-relaxed" maxLength={BODY_MAX}
              value={renewals.overdueBody} onFocus={() => setOverdueFocused("overdueBody")}
              onChange={(e) => setRenewal("overdueBody", e.target.value)} />
            <PlaceholderWarning text={renewals.overdueBody} allowed={RENEWAL_KEYS} />
            {hasInstructions && !HAS_PAYMENT.test(renewals.overdueBody) && (
              <PaymentWarning onInsert={() => setRenewal("overdueBody", withPayment(renewals.overdueBody))} />
            )}
          </Field>
          <PlaceholderChips vars={RENEWAL_VARS} target={overdueFocused === "overdueSubject" ? "Oggetto del sollecito" : "Testo del sollecito"}
            onInsert={(key) => {
              const ref = overdueFocused === "overdueSubject" ? overdueSubjectRef : overdueBodyRef;
              insertPlaceholder(ref.current, renewals[overdueFocused], key, (text) => setRenewal(overdueFocused, text));
            }} />
        </fieldset>

        <section aria-labelledby="overdue-preview" className="mt-6 space-y-3">
          <h3 id="overdue-preview" className="text-sm font-semibold">Anteprima del sollecito con dati di esempio</h3>
          <div className="overflow-hidden rounded-xl border bg-card text-sm">
            <p className="border-b bg-muted/40 px-4 py-2.5 font-medium break-words">
              {renderTemplate(renewals.overdueSubject, overdueExample)}
            </p>
            <p className="px-4 py-3 leading-relaxed break-words whitespace-pre-wrap">
              {renderTemplate(renewals.overdueBody, overdueExample).replace(/\n{3,}/g, "\n\n")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <EmailPreviewDialog kind="overdue" label="Sollecito di pagamento" draft={{ subject: renewals.overdueSubject, body: renewals.overdueBody }} />
            <Button type="button" variant="outline" className="min-h-11 md:min-h-8" disabled={saving || testing} onClick={() => onTest("overdue")}>
              {testing ? "Invio della prova…" : "Invia una prova del sollecito"}
            </Button>
          </div>
        </section>
      </SettingsCard>

      <SettingsCard id="payments" title="Pagamenti">
        <fieldset className="min-w-0 space-y-4" disabled={saving}>
          <p className="text-sm text-muted-foreground">
            Istruzioni per pagare, per esempio IBAN e intestatario. Entrano nelle email al posto di {"{{pagamento}}"}, solo per i
            metodi usati dalle voci elencate.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {PAYMENT_METHOD_OPTIONS.map((m) => (
              <Field key={m.value}>
                <FieldLabel htmlFor={`payments-${m.value}`}>{m.label}</FieldLabel>
                <Textarea id={`payments-${m.value}`} rows={2} maxLength={PAYMENT_INSTRUCTIONS_MAX} value={payments[m.value]}
                  onChange={(e) => setDraft((current) => ({ ...current, payments: { ...current.payments, [m.value]: e.target.value } }))} />
              </Field>
            ))}
          </div>
        </fieldset>
      </SettingsCard>

      <SettingsCard id="renewals-monitoring" title={t("renewals.monitoringTitle")}>
        <fieldset className="min-w-0 space-y-4" disabled={saving}>
          <fieldset>
            <legend className="text-sm font-medium">{t("common.whoGetsAlerts")}</legend>
            <FieldDescription>{t("common.whoGetsAlertsHint")}</FieldDescription>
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
                        {user.name}{user.active ? "" : t("common.deactivated")}
                        <span className="block text-xs text-muted-foreground">{user.email}</span>
                      </span>
                    </FieldLabel>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          <Field className="sm:max-w-56">
            <FieldLabel htmlFor="renewals-failures">{t("common.failuresInARow")}</FieldLabel>
            <Input id="renewals-failures" inputMode="numeric" className="h-11 md:h-9" value={monitoring.downAfterFailures}
              onChange={(e) => setMonitoring("downAfterFailures", e.target.value)} />
            <FieldDescription>{t("renewals.failuresHint")}</FieldDescription>
          </Field>
          <FieldLabel htmlFor="renewals-recovery" className="min-h-11">
            <Switch id="renewals-recovery" checked={monitoring.alertOnRecovery}
              onCheckedChange={(v) => setMonitoring("alertOnRecovery", v)} />
            {t("renewals.recovery")}
          </FieldLabel>
        </fieldset>
      </SettingsCard>

      <SaveBar dirty={dirty} pending={saving} onSave={onSave} onReset={() => setDraft(saved)} />
    </div>
  );
}
