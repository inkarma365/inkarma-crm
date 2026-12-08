"use client";

import { saveAiSettingsAction } from "@/app/(app)/posta/impostazioni/assistente/actions";
import { SaveBar } from "@/components/settings/save-bar";
import { SettingsCard } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_BASE_INSTRUCTIONS, type AiSettings } from "@/domain/defaults";
import { BASE_INSTRUCTIONS_MAX } from "@/domain/settings-validation";
import type { ModelInfo } from "@/server/ai/models";
import { CONTROL, FormError, FormField } from "./fields";
import { formatInt } from "./logic";
import { ModelPicker } from "./model-picker";
import { useAction } from "./use-action";
import { useDraft } from "./use-draft";

const num = (v: string) => (v.trim() === "" ? Number.NaN : Number(v.replace(",", ".")));

export function AiSettingsForm({ initial, models }: { initial: AiSettings; models: ModelInfo[] }) {
  const { draft, dirty, patch, reset, commit } = useDraft({
    ...initial,
    monthlyBudgetUsd: String(initial.monthlyBudgetUsd),
    triageBackfillDays: String(initial.triageBackfillDays),
  });
  const { pending, error, run } = useAction();

  return (
    <div>
      <SettingsCard id="modelli" title="Modelli, budget e istruzioni" description="Valgono per tutte le caselle; ogni casella può scegliere i suoi modelli.">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <ModelPicker label="Modello predefinito per le bozze" purpose="bozze" models={models} value={draft.defaultDraftModel} onChange={(v) => patch({ defaultDraftModel: v ?? "" })} />
            <ModelPicker label="Modello predefinito per lo smistamento" purpose="smistamento" models={models} value={draft.defaultTriageModel} onChange={(v) => patch({ defaultTriageModel: v ?? "" })} />
            <FormField label="Budget mensile in dollari" hint="Raggiunto il budget si fermano smistamento e bozze automatiche; a mano puoi continuare.">
              {(id, d) => (
                <Input id={id} aria-describedby={d} className={CONTROL} inputMode="decimal" value={draft.monthlyBudgetUsd} onChange={(e) => patch({ monthlyBudgetUsd: e.target.value })} />
              )}
            </FormField>
            <FormField label="Giorni da smistare alla prima sincronizzazione" hint="Da 0 a 30.">
              {(id, d) => (
                <Input id={id} aria-describedby={d} className={CONTROL} type="number" min={0} max={30} value={draft.triageBackfillDays} onChange={(e) => patch({ triageBackfillDays: e.target.value })} />
              )}
            </FormField>
          </div>
          <FormField label="Istruzioni di base" hint={`Le regole di scrittura messe all'inizio di ogni bozza. ${formatInt(draft.baseInstructions.length)} di ${formatInt(BASE_INSTRUCTIONS_MAX)} caratteri.`}>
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
            Ripristina testo predefinito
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
            { success: "Assistente salvato", then: commit },
          )
        }
      />
    </div>
  );
}
