"use client";

import { saveAiSettingsAction } from "@/app/(app)/posta/impostazioni/assistente/actions";
import { SaveBar } from "@/components/settings/save-bar";
import { SettingsCard } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_BASE_INSTRUCTIONS, type AiSettings } from "@/domain/defaults";
import { BASE_INSTRUCTIONS_MAX } from "@/domain/settings-validation";
import { useFormat, useT } from "@/i18n/client";
import messages from "@/i18n/messages/mailset-ai-settings";
import type { ModelInfo } from "@/server/ai/models";
import { CONTROL, FormError, FormField } from "./fields";
import { ModelPicker } from "./model-picker";
import { useAction } from "./use-action";
import { useDraft } from "./use-draft";

const num = (v: string) => (v.trim() === "" ? Number.NaN : Number(v.replace(",", ".")));

export function AiSettingsForm({ initial, models }: { initial: AiSettings; models: ModelInfo[] }) {
  const t = useT(messages);
  const format = useFormat();
  const { draft, dirty, patch, reset, commit } = useDraft({
    ...initial,
    monthlyBudgetUsd: String(initial.monthlyBudgetUsd),
    triageBackfillDays: String(initial.triageBackfillDays),
  });
  const { pending, error, run } = useAction();

  return (
    <div>
      <SettingsCard id="modelli" title={t("title")} description={t("description")}>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <ModelPicker label={t("draftModel")} purpose="bozze" models={models} value={draft.defaultDraftModel} onChange={(v) => patch({ defaultDraftModel: v ?? "" })} />
            <ModelPicker label={t("triageModel")} purpose="smistamento" models={models} value={draft.defaultTriageModel} onChange={(v) => patch({ defaultTriageModel: v ?? "" })} />
            <FormField label={t("budget")} hint={t("budgetHint")}>
              {(id, d) => (
                <Input id={id} aria-describedby={d} className={CONTROL} inputMode="decimal" value={draft.monthlyBudgetUsd} onChange={(e) => patch({ monthlyBudgetUsd: e.target.value })} />
              )}
            </FormField>
            <FormField label={t("backfill")} hint={t("backfillHint")}>
              {(id, d) => (
                <Input id={id} aria-describedby={d} className={CONTROL} type="number" min={0} max={30} value={draft.triageBackfillDays} onChange={(e) => patch({ triageBackfillDays: e.target.value })} />
              )}
            </FormField>
          </div>
          <FormField label={t("instructions")} hint={t("instructionsHint", { current: format.number(draft.baseInstructions.length), max: format.number(BASE_INSTRUCTIONS_MAX) })}>
            {(id, d) => (
              <Textarea id={id} aria-describedby={d} rows={12} maxLength={BASE_INSTRUCTIONS_MAX} value={draft.baseInstructions} onChange={(e) => patch({ baseInstructions: e.target.value })} />
            )}
          </FormField>
          <Button
            type="button"
            variant="outline"
            className="h-11 md:h-8"
            disabled={draft.baseInstructions === DEFAULT_BASE_INSTRUCTIONS}
            onClick={() => patch({ baseInstructions: DEFAULT_BASE_INSTRUCTIONS })}
          >
            {t("reset")}
          </Button>
          <FormError error={error} />
        </div>
      </SettingsCard>
      <SaveBar
        dirty={dirty}
        pending={pending}
        onReset={reset}
        onSave={() =>
          run(
            () =>
              saveAiSettingsAction({
                ...draft,
                monthlyBudgetUsd: num(draft.monthlyBudgetUsd),
                triageBackfillDays: num(draft.triageBackfillDays),
              }),
            { success: t("saved"), then: commit },
          )
        }
      />
    </div>
  );
}
