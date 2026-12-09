"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import {
  recentMessagesAction,
  testModelAction,
  type MessageChoice,
} from "@/app/(app)/posta/impostazioni/assistente/actions";
import { priorityLabel } from "@/components/mail/client/priority-label";
import { AssistantNote } from "@/components/mail/primitives";
import { SettingsCard } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CATEGORY_LABELS, PRIORITY_LABELS, type Category, type Priority, type Triage } from "@/domain/mail/types";
import { MAIL_LIMITS } from "@/domain/mail/validation";
import { useLocale, useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import messagesNs from "@/i18n/messages/mailset-ai-assistant";
import { formatDate } from "@/lib/format";
import type { ModelInfo } from "@/server/ai/models";
import type { TestModelResult } from "@/server/ai/test-run";
import { FormError, FormField, NativeSelect } from "./fields";
import { formatUsd } from "./logic";
import { ModelPicker, modelName } from "./model-picker";
import { triageRows } from "./triage-rows";

function Meta({ models, run }: { models: ModelInfo[]; run: { model: string; costUsd?: number; durationMs?: number } }) {
  const locale = useLocale();
  return (
    <p className="text-xs text-muted-foreground">
      {modelName(models, run.model)}
      {run.costUsd !== undefined && ` · ${formatUsd(run.costUsd, locale)}`}
      {run.durationMs !== undefined && ` · ${(run.durationMs / 1000).toFixed(1).replace(".", ",")} s`}
    </p>
  );
}

function TriageFields({ triage }: { triage: Triage }) {
  const tl = useT(labels);
  const locale = useLocale();
  const category = Object.fromEntries(
    (Object.keys(CATEGORY_LABELS) as Category[]).map((c) => [c, tl(`mail.category.${c}`)]),
  ) as Record<Category, string>;
  const priority = Object.fromEntries(
    Object.keys(PRIORITY_LABELS).map((p) => [p, priorityLabel(tl, Number(p) as Priority)]),
  ) as unknown as Record<Priority, string>;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      {triageRows(triage, { category, priority }, locale).map(([term, value]) => (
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
  const t = useT(messagesNs);
  const locale = useLocale();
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
      const r = await recentMessagesAction(id).catch(() => ({ ok: false as const, error: t("test.readFailed") }));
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
      }).catch(() => ({ ok: false as const, error: t("test.failed") }));
      if (r.ok) setResult(r.result);
      else setError(r.error);
    });
  }

  return (
    <SettingsCard id="prova" title={t("test.title")} description={t("test.description")}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t("test.mailbox")}>
            {(id) => (
              <NativeSelect id={id} value={accountId} onChange={(e) => chooseAccount(e.target.value)}>
                <option value="">{t("test.chooseMailbox")}</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField label={t("test.email")} hint={messages?.length === 0 ? t("test.noEmail") : t("test.latest")}>
            {(id, d) => (
              <NativeSelect id={id} aria-describedby={d} value={messageId} disabled={!messages?.length} onChange={(e) => setMessageId(e.target.value)}>
                <option value="">{loading ? t("test.loading") : t("test.chooseEmail")}</option>
                {messages?.map((m) => (
                  <option key={m.id} value={m.id}>
                    {formatDate(new Date(m.receivedAt), locale)} · {m.from} · {m.subject}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <ModelPicker label={t("test.triageModel")} purpose="smistamento" models={models} defaultModel={defaults.triageModel} value={triageModel} onChange={setTriageModel} />
          <ModelPicker label={t("test.draftModel")} purpose="bozze" models={models} defaultModel={defaults.draftModel} value={draftModel} onChange={setDraftModel} />
        </div>
        <FormField label={t("test.instructions")}>
          {(id) => <Textarea id={id} rows={2} maxLength={MAIL_LIMITS.instructions} value={instructions} onChange={(e) => setInstructions(e.target.value)} />}
        </FormField>
        <Button type="button" className="h-11 md:h-8" disabled={!messageId || running} onClick={test}>
          {running && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
          {t("test.run")}
        </Button>
        <FormError error={error} />
        <div aria-live="polite">
          {running && <p className="text-sm text-muted-foreground">{t("test.running")}</p>}
          {result && (
            <div className="grid gap-4 lg:grid-cols-2">
              <section aria-label={t("test.triageResult")} className="min-w-0 space-y-2">
                <h3 className="text-sm font-semibold">{t("test.triage")}</h3>
                <Meta models={models} run={result.triage} />
                {result.triage.ok ? <TriageFields triage={result.triage.result} /> : <p className="text-sm text-destructive">{result.triage.error}</p>}
              </section>
              <section aria-label={t("test.draftResult")} className="min-w-0 space-y-2">
                <h3 className="text-sm font-semibold">{t("test.draft")}</h3>
                <Meta models={models} run={result.draft} />
                {result.draft.ok ? (
                  <AssistantNote title={t("test.noteTitle")} label={t("test.noteLabel")}>
                    {result.draft.result.subject && <p className="font-medium">{result.draft.result.subject}</p>}
                    <p className="break-words whitespace-pre-wrap">{result.draft.result.body}</p>
                    {result.draft.result.notes.length > 0 && (
                      <ul className="mt-3 list-disc pl-5 text-xs text-muted-foreground">
                        {result.draft.result.notes.map((n, i) => (
                          <li key={i}>{n}</li>
                        ))}
                      </ul>
                    )}
                    {result.draft.skillsUsed.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{t("test.skillsUsed", { skills: result.draft.skillsUsed.join(", ") })}</p>}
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
