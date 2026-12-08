"use client";

import Link from "next/link";
import { saveAssistantAction } from "@/app/(app)/posta/impostazioni/caselle/actions";
import { SaveBar } from "@/components/settings/save-bar";
import { SettingsCard } from "@/components/settings/section";
import { Textarea } from "@/components/ui/textarea";
import { useLocale, useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import messages from "@/i18n/messages/mailset-ai-assistant";
import {
  AUTO_DRAFT_MODES,
  SKILL_MODES,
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

const LANGUAGES = ["it", "en", "fr", "de", "es"] as const;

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
  const t = useT(messages);
  const tl = useT(labels);
  const locale = useLocale();
  const { draft, dirty, patch, reset, commit } = useDraft(initial);
  const { pending, error, run } = useAction();
  const needTools = Object.values(draft.skills).includes("su_richiesta");
  const draftModels = needTools && toolModelIds.length ? models.filter((m) => toolModelIds.includes(m.id)) : models;
  const own = kbDocs.filter((d) => !d.global);
  const shared = kbDocs.filter((d) => d.global && d.enabled);
  const known: [string, string][] = LANGUAGES.map((code) => [code, t(`language.${code}`)]);
  const languages: [string, string][] = known.some(([code]) => code === draft.language) ? known : [...known, [draft.language, draft.language]];
  /** A sentence with its link where the catalog puts {link}. */
  const linked = (key: "form.kbDescription" | "form.skillDescription", href: string, text: string) => {
    const [before, after] = t(key, { link: "\u0000" }).split("\u0000");
    return (
      <>
        {before}
        <Link href={href} className="underline underline-offset-2">
          {text}
        </Link>
        {after}
      </>
    );
  };

  const setSkill = (id: string, mode: SkillMode | null) => {
    const next = { ...draft.skills };
    if (mode) next[id] = mode;
    else delete next[id];
    patch({ skills: next });
  };

  return (
    <>
      <div className="space-y-6">
        <SettingsCard id="assistente" title={t("form.title")} description={t("form.description")}>
          <div className="space-y-4">
            <CheckRow
              label={t("form.enabled")}
              hint={t("form.enabledHint")}
              checked={draft.aiEnabled}
              onChange={(aiEnabled) => patch({ aiEnabled })}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <ModelPicker
                label={t("form.draftModel")}
                purpose="bozze"
                models={draftModels}
                defaultModel={defaults.draftModel}
                value={draft.draftModel}
                onChange={(draftModel) => patch({ draftModel })}
                hint={needTools ? t("form.toolsHint") : undefined}
              />
              <ModelPicker
                label={t("form.triageModel")}
                purpose="smistamento"
                models={models}
                defaultModel={defaults.triageModel}
                value={draft.triageModel}
                onChange={(triageModel) => patch({ triageModel })}
              />
              <FormField label={t("form.autoDraft")}>
                {(id) => (
                  <NativeSelect id={id} value={draft.autoDraft} onChange={(e) => patch({ autoDraft: e.target.value as AutoDraftMode })}>
                    {AUTO_DRAFT_MODES.map((v) => (
                      <option key={v} value={v}>
                        {tl(`mail.autoDraft.${v}`)}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              <FormField label={t("form.spamAction")}>
                {(id) => (
                  <NativeSelect id={id} value={draft.spamAction} onChange={(e) => patch({ spamAction: e.target.value as SpamAction })}>
                    {SPAM_ACTIONS.map((v) => (
                      <option key={v} value={v}>
                        {tl(`mail.spamAction.${v}`)}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              <FormField label={t("form.language")} hint={t("form.languageHint")}>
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
            <FormField label={t("form.tone")} hint={t("form.toneHint")}>
              {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} maxLength={MAIL_LIMITS.tone} value={draft.tone} onChange={(e) => patch({ tone: e.target.value })} />}
            </FormField>
          </div>
        </SettingsCard>

        <SettingsCard
          id="conoscenza-casella"
          title={t("form.kbTitle")}
          description={linked("form.kbDescription", "/posta/impostazioni/conoscenza", t("form.kbLink"))}
        >
          {kbDocs.length === 0 && <p className="text-sm text-muted-foreground">{t("form.kbEmpty")}</p>}
          {shared.length > 0 && (
            <p className="mb-2 text-sm text-muted-foreground">{t("form.kbShared", { titles: shared.map((d) => t("form.quoted", { title: d.title })).join(", ") })}</p>
          )}
          {own.map((d) => (
            <CheckRow
              key={d.id}
              label={d.title}
              hint={t(d.enabled ? "form.tokens" : "form.tokensDisabled", { tokens: formatInt(estimateTokens(d.chars), locale) })}
              checked={draft.kbDocIds.includes(d.id)}
              onChange={(on) => patch({ kbDocIds: (on ? [...draft.kbDocIds, d.id] : draft.kbDocIds.filter((x) => x !== d.id)).sort() })}
            />
          ))}
        </SettingsCard>

        <SettingsCard
          id="skill-casella"
          title={t("form.skillTitle")}
          description={linked("form.skillDescription", "/posta/impostazioni/skill", t("form.skillLink"))}
        >
          {skills.length === 0 && <p className="text-sm text-muted-foreground">{t("form.skillEmpty")}</p>}
          <ul className="divide-y">
            {skills.map((s) => {
              const mode = draft.skills[s.id];
              return (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                  <div className="min-w-0 flex-1 basis-56">
                    <CheckRow
                      label={s.title}
                      hint={s.enabled ? s.description : t("form.skillDisabled", { description: s.description })}
                      checked={!!mode}
                      onChange={(on) => setSkill(s.id, on ? "sempre" : null)}
                    />
                  </div>
                  {mode && (
                    <NativeSelect aria-label={t("form.skillWhen", { title: s.title })} className={`${CONTROL} w-40`} value={mode} onChange={(e) => setSkill(s.id, e.target.value as SkillMode)}>
                      {SKILL_MODES.map((m) => (
                        <option key={m} value={m}>
                          {tl(`mail.skillMode.${m}`)}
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
            { success: t("form.saved"), then: commit },
          );
        }}
      />
    </>
  );
}
