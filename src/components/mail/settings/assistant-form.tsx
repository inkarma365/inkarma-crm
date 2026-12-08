"use client";

import Link from "next/link";
import { saveAssistantAction } from "@/app/(app)/posta/impostazioni/caselle/actions";
import { SaveBar } from "@/components/settings/save-bar";
import { SettingsCard } from "@/components/settings/section";
import { Textarea } from "@/components/ui/textarea";
import {
  AUTO_DRAFT_LABELS,
  AUTO_DRAFT_MODES,
  SKILL_MODE_LABELS,
  SKILL_MODES,
  SPAM_ACTION_LABELS,
  SPAM_ACTIONS,
  type AutoDraftMode,
  type SkillMode,
  type SpamAction,
} from "@/domain/mail/types";
import { MAIL_LIMITS } from "@/domain/mail/validation";
import type { ModelInfo } from "@/server/ai/models";
import { CheckRow, CONTROL, FormError, FormField, NativeSelect } from "./fields";
import { estimateTokens, formatInt } from "./logic";
import { ModelPicker } from "./model-picker";
import { useAction } from "./use-action";
import { useDraft } from "./use-draft";

export type AssistantDraft = {
  aiEnabled: boolean;
  draftModel: string | null;
  triageModel: string | null;
  autoDraft: AutoDraftMode;
  spamAction: SpamAction;
  tone: string;
  language: string;
  kbDocIds: string[];
  /** Mode by skill id; a skill not in here is not assigned. */
  skills: Record<string, SkillMode>;
};

export type KbChoice = { id: string; title: string; chars: number; global: boolean; enabled: boolean };
export type SkillChoice = { id: string; title: string; description: string; enabled: boolean };

const LANGUAGES: [string, string][] = [
  ["it", "Italiano"],
  ["en", "Inglese"],
  ["fr", "Francese"],
  ["de", "Tedesco"],
  ["es", "Spagnolo"],
];

export function AssistantForm({
  accountId,
  initial,
  models,
  toolModelIds,
  defaults,
  kbDocs,
  skills,
}: {
  accountId: string;
  initial: AssistantDraft;
  models: ModelInfo[];
  /** Models able to call tools: needed to draft with a «Quando serve» skill. */
  toolModelIds: string[];
  defaults: { draftModel: string; triageModel: string };
  kbDocs: KbChoice[];
  skills: SkillChoice[];
}) {
  const { draft, dirty, patch, reset, commit } = useDraft(initial);
  const { pending, error, run } = useAction();
  const needTools = Object.values(draft.skills).includes("su_richiesta");
  const draftModels = needTools && toolModelIds.length ? models.filter((m) => toolModelIds.includes(m.id)) : models;
  const own = kbDocs.filter((d) => !d.global);
  const shared = kbDocs.filter((d) => d.global && d.enabled);
  const languages = LANGUAGES.some(([code]) => code === draft.language) ? LANGUAGES : [...LANGUAGES, [draft.language, draft.language] as [string, string]];

  const setSkill = (id: string, mode: SkillMode | null) => {
    const next = { ...draft.skills };
    if (mode) next[id] = mode;
    else delete next[id];
    patch({ skills: next });
  };

  return (
    <>
      <div className="space-y-6">
        <SettingsCard id="assistente" title="Assistente" description="Come l'assistente legge e prepara le risposte per questa casella.">
          <div className="space-y-4">
            <CheckRow
              label="Usa l'assistente in questa casella"
              hint="Se spento, le email non vengono lette dall'assistente e non nascono bozze automatiche."
              checked={draft.aiEnabled}
              onChange={(aiEnabled) => patch({ aiEnabled })}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <ModelPicker
                label="Modello per le bozze"
                purpose="bozze"
                models={draftModels}
                defaultModel={defaults.draftModel}
                value={draft.draftModel}
                onChange={(draftModel) => patch({ draftModel })}
                hint={needTools ? "Solo modelli adatti alle skill «Quando serve»." : undefined}
              />
              <ModelPicker
                label="Modello per lo smistamento"
                purpose="smistamento"
                models={models}
                defaultModel={defaults.triageModel}
                value={draft.triageModel}
                onChange={(triageModel) => patch({ triageModel })}
              />
              <FormField label="Bozze automatiche">
                {(id) => (
                  <NativeSelect id={id} value={draft.autoDraft} onChange={(e) => patch({ autoDraft: e.target.value as AutoDraftMode })}>
                    {AUTO_DRAFT_MODES.map((v) => (
                      <option key={v} value={v}>
                        {AUTO_DRAFT_LABELS[v]}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              <FormField label="Quando riconosce spam">
                {(id) => (
                  <NativeSelect id={id} value={draft.spamAction} onChange={(e) => patch({ spamAction: e.target.value as SpamAction })}>
                    {SPAM_ACTIONS.map((v) => (
                      <option key={v} value={v}>
                        {SPAM_ACTION_LABELS[v]}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              <FormField label="Lingua delle risposte" hint="Se il cliente scrive in un'altra lingua, l'assistente risponde in quella.">
                {(id, d) => (
                  <NativeSelect id={id} aria-describedby={d} value={draft.language} onChange={(e) => patch({ language: e.target.value })}>
                    {languages.map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
            </div>
            <FormField label="Tono" hint="Esempio: «Cordiale e breve, dare del Lei, chiudere con un saluto semplice.»">
              {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} maxLength={MAIL_LIMITS.tone} value={draft.tone} onChange={(e) => patch({ tone: e.target.value })} />}
            </FormField>
          </div>
        </SettingsCard>

        <SettingsCard
          id="conoscenza-casella"
          title="Knowledge base"
          description={
            <>
              I documenti che l&apos;assistente legge prima di ogni bozza. Si scrivono in{" "}
              <Link href="/posta/impostazioni/conoscenza" className="underline underline-offset-2">
                Knowledge base
              </Link>
              .
            </>
          }
        >
          {kbDocs.length === 0 && <p className="text-sm text-muted-foreground">Non ci sono ancora documenti.</p>}
          {shared.length > 0 && (
            <p className="mb-2 text-sm text-muted-foreground">Valgono per tutte le caselle: {shared.map((d) => `«${d.title}»`).join(", ")}.</p>
          )}
          {own.map((d) => (
            <CheckRow
              key={d.id}
              label={d.title}
              hint={`circa ${formatInt(estimateTokens(d.chars))} token${d.enabled ? "" : " · disattivato"}`}
              checked={draft.kbDocIds.includes(d.id)}
              onChange={(on) => patch({ kbDocIds: (on ? [...draft.kbDocIds, d.id] : draft.kbDocIds.filter((x) => x !== d.id)).sort() })}
            />
          ))}
        </SettingsCard>

        <SettingsCard
          id="skill-casella"
          title="Skill"
          description={
            <>
              «Sempre»: letta a ogni bozza. «Quando serve»: la sceglie l&apos;assistente. Le skill si caricano in{" "}
              <Link href="/posta/impostazioni/skill" className="underline underline-offset-2">
                Skill
              </Link>
              .
            </>
          }
        >
          {skills.length === 0 && <p className="text-sm text-muted-foreground">Non ci sono ancora skill.</p>}
          <ul className="divide-y">
            {skills.map((s) => {
              const mode = draft.skills[s.id];
              return (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                  <div className="min-w-0 flex-1 basis-56">
                    <CheckRow
                      label={s.title}
                      hint={s.enabled ? s.description : `Disattivata · ${s.description}`}
                      checked={!!mode}
                      onChange={(on) => setSkill(s.id, on ? "sempre" : null)}
                    />
                  </div>
                  {mode && (
                    <NativeSelect aria-label={`Quando usare ${s.title}`} className={`${CONTROL} w-40`} value={mode} onChange={(e) => setSkill(s.id, e.target.value as SkillMode)}>
                      {SKILL_MODES.map((m) => (
                        <option key={m} value={m}>
                          {SKILL_MODE_LABELS[m]}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </li>
              );
            })}
          </ul>
        </SettingsCard>
        <FormError error={error} />
      </div>
      <SaveBar
        dirty={dirty}
        pending={pending}
        onReset={reset}
        onSave={() => {
          const { kbDocIds, skills: chosen, ...fields } = draft;
          run(
            () =>
              saveAssistantAction(accountId, fields, {
                kbDocIds,
                skills: Object.entries(chosen).map(([skillId, mode]) => ({ skillId, mode })),
              }),
            { success: "Assistente salvato", then: commit },
          );
        }}
      />
    </>
  );
}
