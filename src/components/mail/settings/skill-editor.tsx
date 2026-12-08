"use client";

import { Loader2, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { deleteSkillAction, saveSkillAction } from "@/app/(app)/posta/impostazioni/skill/actions";
import { Stamp } from "@/components/mail/primitives";
import { SettingsCard } from "@/components/settings/section";
import { UnsavedGuard } from "@/components/shell/unsaved-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SKILL_MODE_LABELS, SKILL_MODES, type SkillFile, type SkillMode } from "@/domain/mail/types";
import { MAIL_LIMITS } from "@/domain/mail/validation";
import { ConfirmDelete } from "./confirm-delete";
import { CheckRow, CONTROL, FormError, FormField, NativeSelect } from "./fields";
import type { StampInfo } from "./kb-list";
import { MarkdownPreview } from "./markdown-preview";
import { useAction } from "./use-action";
import { useDraft } from "./use-draft";

export type SkillDraft = {
  name: string;
  title: string;
  description: string;
  body: string;
  files: SkillFile[];
  enabled: boolean;
  /** Mode by mailbox id; a mailbox not in here does not use the skill. */
  accounts: Record<string, SkillMode>;
};

export function SkillEditor({ skillId, initial, accounts }: { skillId: string | null; initial: SkillDraft; accounts: StampInfo[] }) {
  const router = useRouter();
  const { draft, dirty, patch, commit } = useDraft(initial);
  const [preview, setPreview] = useState(false);
  const [left, setLeft] = useState(false);
  const { pending, error, run } = useAction();
  // stable keys for the extra files while their names are being typed
  const nextKey = useRef(initial.files.length);
  const [keys, setKeys] = useState(() => initial.files.map((_, i) => i));

  const setFile = (index: number, p: Partial<SkillFile>) => patch({ files: draft.files.map((f, i) => (i === index ? { ...f, ...p } : f)) });
  const setAccount = (id: string, mode: SkillMode | null) => {
    const next = { ...draft.accounts };
    if (mode) next[id] = mode;
    else delete next[id];
    patch({ accounts: next });
  };
  const used = accounts.filter((a) => initial.accounts[a.id]);

  function leave() {
    setLeft(true);
    // after the guard has seen that nothing is left to lose
    setTimeout(() => router.push("/posta/impostazioni/skill"), 0);
  }

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        const { accounts: chosen, ...skill } = draft;
        run(
          () =>
            saveSkillAction(
              skillId,
              skill,
              Object.entries(chosen).map(([accountId, mode]) => ({ accountId, mode })),
            ),
          {
            success: "Skill salvata",
            refresh: false,
            then: () => {
              commit();
              leave();
            },
          },
        );
      }}
    >
      <UnsavedGuard dirty={dirty && !left} />
      <SettingsCard id="skill" title={skillId ? "Modifica skill" : "Scrivi skill"}>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Nome" hint="Minuscole, numeri e trattini: «preventivi-siti».">
              {(id, d) => (
                <Input id={id} aria-describedby={d} className={`${CONTROL} font-mono`} maxLength={MAIL_LIMITS.skillName} autoCapitalize="off" spellCheck={false} value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
              )}
            </FormField>
            <FormField label="Titolo">
              {(id) => <Input id={id} className={CONTROL} maxLength={120} value={draft.title} onChange={(e) => patch({ title: e.target.value })} />}
            </FormField>
          </div>
          <FormField label="Quando usarla" hint="L'assistente sceglie le skill «Quando serve» leggendo questa frase.">
            {(id, d) => (
              <Textarea id={id} aria-describedby={d} rows={2} maxLength={MAIL_LIMITS.skillDescription} value={draft.description} onChange={(e) => patch({ description: e.target.value })} />
            )}
          </FormField>
          <FormField label="Istruzioni (Markdown)">
            {(id) => <Textarea id={id} className="min-h-72 font-mono text-sm" maxLength={MAIL_LIMITS.skillBody} value={draft.body} onChange={(e) => patch({ body: e.target.value })} />}
          </FormField>
          <Button type="button" variant="outline" className="h-11 md:h-8" aria-pressed={preview} onClick={() => setPreview((p) => !p)}>
            Anteprima
          </Button>
          {preview && (
            <div role="region" aria-label="Anteprima delle istruzioni" tabIndex={0} className="max-h-96 overflow-y-auto rounded-lg border p-4">
              {draft.body.trim() ? <MarkdownPreview source={draft.body} /> : <p className="text-sm text-muted-foreground">Niente da mostrare.</p>}
            </div>
          )}
          <CheckRow label="Attiva" checked={draft.enabled} onChange={(enabled) => patch({ enabled })} />
        </div>
      </SettingsCard>

      <SettingsCard id="skill-file" title="File aggiuntivi" description="Testi che l'assistente può leggere insieme alle istruzioni (.md, .txt, .json, .csv, .yaml).">
        <div className="space-y-4">
          {draft.files.map((f, i) => (
            <fieldset key={keys[i]} className="space-y-2 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">File {i + 1}</legend>
              <div className="flex gap-2">
                <Input aria-label={`Nome del file ${i + 1}`} className={`${CONTROL} min-w-0 flex-1 font-mono`} placeholder="listino.md" autoCapitalize="off" spellCheck={false} value={f.path} onChange={(e) => setFile(i, { path: e.target.value })} />
                <Button
                  type="button"
                  variant="ghost"
                  className="size-11 shrink-0 md:size-9"
                  aria-label={`Rimuovi il file ${f.path || i + 1}`}
                  onClick={() => {
                    setKeys((k) => k.filter((_, j) => j !== i));
                    patch({ files: draft.files.filter((_, j) => j !== i) });
                  }}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
              <Textarea aria-label={`Contenuto del file ${f.path || i + 1}`} className="min-h-28 font-mono text-sm" value={f.content} onChange={(e) => setFile(i, { content: e.target.value })} />
            </fieldset>
          ))}
          <Button
            type="button"
            variant="outline"
            className="h-11 md:h-8"
            disabled={draft.files.length >= MAIL_LIMITS.skillFiles}
            onClick={() => {
              setKeys((k) => [...k, nextKey.current++]);
              patch({ files: [...draft.files, { path: "", content: "" }] });
            }}
          >
            <Plus aria-hidden />
            Aggiungi file
          </Button>
        </div>
      </SettingsCard>

      <SettingsCard id="skill-caselle" title="Caselle" description="«Sempre»: letta a ogni bozza. «Quando serve»: la sceglie l'assistente.">
        {accounts.length === 0 && <p className="text-sm text-muted-foreground">Non ci sono ancora caselle.</p>}
        <ul className="divide-y">
          {accounts.map((a) => {
            const mode = draft.accounts[a.id];
            return (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-1">
                <CheckRow label={a.name} checked={!!mode} onChange={(on) => setAccount(a.id, on ? "sempre" : null)}>
                  <Stamp color={a.color} monogram={a.monogram} name={a.name} size="xs" decorative />
                </CheckRow>
                {mode && (
                  <NativeSelect aria-label={`Quando usarla in ${a.name}`} className="w-40" value={mode} onChange={(e) => setAccount(a.id, e.target.value as SkillMode)}>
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
      <div className="flex flex-wrap justify-between gap-2">
        <Button type="submit" className="h-11 md:h-8" disabled={pending || (!dirty && skillId !== null)}>
          {pending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
          Salva skill
        </Button>
        {skillId && (
          <ConfirmDelete
            trigger="Elimina skill"
            title={`Eliminare la skill «${initial.name}»?`}
            description={
              used.length ? (
                <p>La usano queste caselle, che non la leggeranno più: {used.map((a) => a.name).join(", ")}.</p>
              ) : (
                <p>Nessuna casella la usa. Non si può annullare.</p>
              )
            }
            confirm="Elimina skill"
            pending={pending}
            onConfirm={() => run(() => deleteSkillAction(skillId), { success: "Skill eliminata", refresh: false, then: leave })}
          />
        )}
      </div>
    </form>
  );
}
