"use client";

import { useState } from "react";
import { saveMailSettingsAction } from "@/app/(app)/posta/impostazioni/caselle/actions";
import { SettingsCard } from "@/components/settings/section";
import { UnsavedGuard } from "@/components/shell/unsaved-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import accounts from "@/i18n/messages/mailset-accounts";
import { useT } from "@/i18n/client";
import type { MailSettings } from "@/domain/defaults";
import { CheckRow, CONTROL, FormError, FormField } from "./fields";
import { useAction } from "./use-action";

type Draft = { presetHost: string; undoSeconds: string; followUpDays: string; maxAttachmentsMb: string; showSummaries: boolean };

const toDraft = (s: MailSettings): Draft => ({
  presetHost: s.presetHost,
  undoSeconds: String(s.undoSeconds),
  followUpDays: String(s.followUpDays),
  maxAttachmentsMb: String(s.maxAttachmentsMb),
  showSummaries: s.showSummaries,
});

const num = (v: string) => (v.trim() === "" ? Number.NaN : Number(v));

/** Options of the whole mail client (`settings.mail`). */
export function MailOptionsForm({ initial }: { initial: MailSettings }) {
  const t = useT(accounts);
  const [draft, setDraft] = useState(() => toDraft(initial));
  const [saved, setSaved] = useState(() => toDraft(initial));
  const { pending, error, run } = useAction();
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  return (
    <SettingsCard id="mail-options" title={t("options.title")} description={t("options.description")}>
      <UnsavedGuard dirty={dirty} />
      <form
        className="grid gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () =>
              saveMailSettingsAction({
                presetHost: draft.presetHost.trim(),
                undoSeconds: num(draft.undoSeconds),
                followUpDays: num(draft.followUpDays),
                maxAttachmentsMb: num(draft.maxAttachmentsMb),
                showSummaries: draft.showSummaries,
              }),
            { success: t("options.saved"), then: () => setSaved(draft) },
          );
        }}
      >
        <FormField label={t("options.presetHost")} hint={t("options.presetHostHint")} className="sm:col-span-2">
          {(id, d) => (
            <Input id={id} aria-describedby={d} className={CONTROL} value={draft.presetHost} placeholder="mail.example.com" autoCapitalize="off" spellCheck={false} onChange={(e) => set("presetHost", e.target.value)} />
          )}
        </FormField>
        <FormField label={t("options.undo")} hint={t("options.undoHint")}>
          {(id, d) => (
            <Input id={id} aria-describedby={d} className={CONTROL} type="number" min={0} max={30} value={draft.undoSeconds} onChange={(e) => set("undoSeconds", e.target.value)} />
          )}
        </FormField>
        <FormField label={t("options.followUp")} hint={t("options.followUpHint")}>
          {(id, d) => (
            <Input id={id} aria-describedby={d} className={CONTROL} type="number" min={1} max={60} value={draft.followUpDays} onChange={(e) => set("followUpDays", e.target.value)} />
          )}
        </FormField>
        <FormField label={t("options.attachments")} hint={t("options.attachmentsHint")}>
          {(id, d) => (
            <Input id={id} aria-describedby={d} className={CONTROL} type="number" min={1} max={25} value={draft.maxAttachmentsMb} onChange={(e) => set("maxAttachmentsMb", e.target.value)} />
          )}
        </FormField>
        <div className="self-center">
          <CheckRow label={t("options.showSummaries")} checked={draft.showSummaries} onChange={(v) => set("showSummaries", v)} />
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" className="h-11 md:h-8" disabled={!dirty || pending}>
            {t("options.save")}
          </Button>
          <FormError error={error} />
        </div>
      </form>
    </SettingsCard>
  );
}
