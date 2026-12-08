"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import {
  recentMessagesAction,
  testModelAction,
  type MessageChoice,
} from "@/app/(app)/posta/impostazioni/assistente/actions";
import { AssistantNote } from "@/components/mail/primitives";
import { SettingsCard } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CATEGORY_LABELS, PRIORITY_LABELS, type Triage } from "@/domain/mail/types";
import { MAIL_LIMITS } from "@/domain/mail/validation";
import { formatDate } from "@/lib/format";
import type { ModelInfo } from "@/server/ai/models";
import type { TestModelResult } from "@/server/ai/test-run";
import { FormError, FormField, NativeSelect } from "./fields";
import { formatUsd } from "./logic";
import { ModelPicker, modelName } from "./model-picker";
import { triageRows } from "./triage-rows";

function Meta({ models, run }: { models: ModelInfo[]; run: { model: string; costUsd?: number; durationMs?: number } }) {
  return (
    <p className="text-xs text-muted-foreground">
      {modelName(models, run.model)}
      {run.costUsd !== undefined && ` · ${formatUsd(run.costUsd)}`}
      {run.durationMs !== undefined && ` · ${(run.durationMs / 1000).toFixed(1).replace(".", ",")} s`}
    </p>
  );
}

function TriageFields({ triage }: { triage: Triage }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      {triageRows(triage, { category: CATEGORY_LABELS, priority: PRIORITY_LABELS }).map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-muted-foreground">{term}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** «Prova un modello su un'email»: runs the triage and a draft without saving anything. */
export function ModelTest({
  accounts,
  models,
  defaults,
}: {
  accounts: { id: string; name: string }[];
  models: ModelInfo[];
  defaults: { draftModel: string; triageModel: string };
}) {
  const [accountId, setAccountId] = useState("");
  const [messages, setMessages] = useState<MessageChoice[] | null>(null);
  const [messageId, setMessageId] = useState("");
  const [triageModel, setTriageModel] = useState<string | null>(null);
  const [draftModel, setDraftModel] = useState<string | null>(null);
  const [instructions, setInstructions] = useState("");
  const [result, setResult] = useState<TestModelResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const [running, startRunning] = useTransition();

  function chooseAccount(id: string) {
    setAccountId(id);
    setMessages(null);
    setMessageId("");
    setResult(null);
    setError(null);
    if (!id) return;
    startLoading(async () => {
      const r = await recentMessagesAction(id).catch(() => ({ ok: false as const, error: "Non riesco a leggere le email." }));
      if (r.ok) setMessages(r.messages);
      else setError(r.error);
    });
  }

  function test() {
    setError(null);
    setResult(null);
    startRunning(async () => {
      const r = await testModelAction({
        messageId,
        triageModel: triageModel ?? undefined,
        draftModel: draftModel ?? undefined,
        instructions,
      }).catch(() => ({ ok: false as const, error: "Prova non riuscita. Riprova." }));
      if (r.ok) setResult(r.result);
      else setError(r.error);
    });
  }

  return (
    <SettingsCard id="prova" title="Prova un modello su un'email" description="Non salva bozze e non invia nulla; il costo entra nel conto del mese.">
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Casella">
            {(id) => (
              <NativeSelect id={id} value={accountId} onChange={(e) => chooseAccount(e.target.value)}>
                <option value="">Scegli una casella</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField label="Email" hint={messages?.length === 0 ? "Nessuna email in arrivo in questa casella." : "Le ultime 30 in arrivo."}>
            {(id, d) => (
              <NativeSelect id={id} aria-describedby={d} value={messageId} disabled={!messages?.length} onChange={(e) => setMessageId(e.target.value)}>
                <option value="">{loading ? "Carico…" : "Scegli un'email"}</option>
                {messages?.map((m) => (
                  <option key={m.id} value={m.id}>
                    {formatDate(new Date(m.receivedAt))} · {m.from} · {m.subject}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <ModelPicker label="Modello di smistamento da provare" purpose="smistamento" models={models} defaultModel={defaults.triageModel} value={triageModel} onChange={setTriageModel} />
          <ModelPicker label="Modello di bozza da provare" purpose="bozze" models={models} defaultModel={defaults.draftModel} value={draftModel} onChange={setDraftModel} />
        </div>
        <FormField label="Istruzioni per la bozza (facoltative)">
          {(id) => <Textarea id={id} rows={2} maxLength={MAIL_LIMITS.instructions} value={instructions} onChange={(e) => setInstructions(e.target.value)} />}
        </FormField>
        <Button type="button" className="h-11 md:h-8" disabled={!messageId || running} onClick={test}>
          {running && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
          Esegui prova
        </Button>
        <FormError error={error} />
        <div aria-live="polite">
          {running && <p className="text-sm text-muted-foreground">I modelli stanno lavorando…</p>}
          {result && (
            <div className="grid gap-4 lg:grid-cols-2">
              <section aria-label="Risultato dello smistamento" className="min-w-0 space-y-2">
                <h3 className="text-sm font-semibold">Smistamento</h3>
                <Meta models={models} run={result.triage} />
                {result.triage.ok ? <TriageFields triage={result.triage.result} /> : <p className="text-sm text-destructive">{result.triage.error}</p>}
              </section>
              <section aria-label="Risultato della bozza" className="min-w-0 space-y-2">
                <h3 className="text-sm font-semibold">Bozza</h3>
                <Meta models={models} run={result.draft} />
                {result.draft.ok ? (
                  <AssistantNote title="Bozza dell'assistente" label="Bozza di prova">
                    {result.draft.result.subject && <p className="font-medium">{result.draft.result.subject}</p>}
                    <p className="break-words whitespace-pre-wrap">{result.draft.result.body}</p>
                    {result.draft.result.notes.length > 0 && (
                      <ul className="mt-3 list-disc pl-5 text-xs text-muted-foreground">
                        {result.draft.result.notes.map((n, i) => (
                          <li key={i}>{n}</li>
                        ))}
                      </ul>
                    )}
                    {result.draft.skillsUsed.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Skill usate: {result.draft.skillsUsed.join(", ")}</p>}
                  </AssistantNote>
                ) : (
                  <p className="text-sm text-destructive">{result.draft.error}</p>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </SettingsCard>
  );
}
