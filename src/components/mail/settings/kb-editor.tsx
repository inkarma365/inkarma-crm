"use client";

import { Loader2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { deleteKbDocAction, saveKbDocAction } from "@/app/(app)/posta/impostazioni/conoscenza/actions";
import { Stamp } from "@/components/mail/primitives";
import { SettingsCard } from "@/components/settings/section";
import { UnsavedGuard } from "@/components/shell/unsaved-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { KbScope } from "@/domain/mail/types";
import { MAIL_LIMITS } from "@/domain/mail/validation";
import { cn } from "@/lib/utils";
import { ConfirmDelete } from "./confirm-delete";
import { CheckRow, CONTROL, FormError, FormField } from "./fields";
import type { StampInfo } from "./kb-list";
import { KB_WARNING } from "./kb-warning";
import { estimateTokens, formatInt } from "./logic";
import { MarkdownPreview } from "./markdown-preview";
import { readTextUpload } from "./text-upload";
import { useAction } from "./use-action";
import { useDraft } from "./use-draft";

export type KbDraft = { title: string; content: string; scope: KbScope; accountIds: string[]; enabled: boolean };

export function KbEditor({ docId, initial, accounts }: { docId: string | null; initial: KbDraft; accounts: StampInfo[] }) {
  const router = useRouter();
  const { draft, dirty, patch, commit } = useDraft(initial);
  const [preview, setPreview] = useState(false);
  const [left, setLeft] = useState(false);
  const { pending, error, setError, run } = useAction();
  const file = useRef<HTMLInputElement>(null);
  const contentId = useId();

  async function upload(f: File | undefined) {
    if (!f) return;
    const read = await readTextUpload(f);
    if (!read.ok) return setError(read.error);
    setError(null);
    patch({ content: read.text, ...(draft.title.trim() ? {} : { title: read.title }) });
  }

  function leave() {
    setLeft(true);
    // after the guard has seen that nothing is left to lose
    setTimeout(() => router.push("/posta/impostazioni/conoscenza"), 0);
  }

  return (
    <SettingsCard id="documento" title={docId ? "Modifica documento" : "Nuovo documento"} description={KB_WARNING}>
      <UnsavedGuard dirty={dirty && !left} />
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => saveKbDocAction(docId, draft), {
            success: "Documento salvato",
            refresh: false,
            then: () => {
              commit();
              leave();
            },
          });
        }}
      >
        <FormField label="Titolo">
          {(id) => <Input id={id} className={CONTROL} maxLength={MAIL_LIMITS.kbTitle} value={draft.title} onChange={(e) => patch({ title: e.target.value })} />}
        </FormField>

        <fieldset>
          <legend className="mb-1 text-sm font-medium">Vale per</legend>
          <div className="flex flex-wrap gap-x-5">
            {(
              [
                ["globale", "Tutte le caselle"],
                ["caselle", "Solo alcune caselle"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm md:min-h-9">
                <input type="radio" name="scope" checked={draft.scope === value} onChange={() => patch({ scope: value })} />
                {label}
              </label>
            ))}
          </div>
          {draft.scope === "caselle" && (
            <div className="border-l pl-3">
              {accounts.length === 0 && <p className="text-sm text-muted-foreground">Non ci sono ancora caselle.</p>}
              {accounts.map((a) => (
                <CheckRow
                  key={a.id}
                  label={a.name}
                  checked={draft.accountIds.includes(a.id)}
                  onChange={(on) => patch({ accountIds: on ? [...draft.accountIds, a.id] : draft.accountIds.filter((x) => x !== a.id) })}
                >
                  <Stamp color={a.color} monogram={a.monogram} name={a.name} size="xs" decorative />
                </CheckRow>
              ))}
            </div>
          )}
        </fieldset>

        <CheckRow label="Attivo" hint="Un documento disattivato resta qui ma l'assistente non lo legge." checked={draft.enabled} onChange={(enabled) => patch({ enabled })} />

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={contentId} className="text-sm font-medium">
              Contenuto (Markdown)
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                ref={file}
                type="file"
                accept=".md,.txt,text/markdown,text/plain"
                className="sr-only"
                tabIndex={-1}
                aria-label="Carica un file .md o .txt"
                onChange={(e) => {
                  void upload(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => file.current?.click()}>
                <Upload aria-hidden />
                Carica .md o .txt
              </Button>
              <Button type="button" variant="outline" className="h-11 md:h-8" aria-pressed={preview} onClick={() => setPreview((p) => !p)}>
                Anteprima
              </Button>
            </div>
          </div>
          <div className={cn("grid gap-3", preview && "xl:grid-cols-2")}>
            <Textarea
              id={contentId}
              className="min-h-80 font-mono text-sm"
              maxLength={MAIL_LIMITS.kbContent}
              value={draft.content}
              onChange={(e) => patch({ content: e.target.value })}
            />
            {preview && (
              <div role="region" aria-label="Anteprima del documento" tabIndex={0} className="max-h-[32rem] min-w-0 overflow-y-auto rounded-lg border p-4">
                {draft.content.trim() ? <MarkdownPreview source={draft.content} /> : <p className="text-sm text-muted-foreground">Niente da mostrare.</p>}
              </div>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {formatInt(draft.content.length)} caratteri, circa {formatInt(estimateTokens(draft.content.length))} token
          </p>
        </div>

        <FormError error={error} />
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="submit" className="h-11 md:h-8" disabled={pending || (!dirty && docId !== null)}>
            {pending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
            Salva documento
          </Button>
          {docId && (
            <ConfirmDelete
              trigger="Elimina documento"
              title={`Eliminare «${initial.title}»?`}
              description="L'assistente non lo leggerà più. Non si può annullare."
              confirm="Elimina documento"
              pending={pending}
              onConfirm={() => run(() => deleteKbDocAction(docId), { success: "Documento eliminato", refresh: false, then: leave })}
            />
          )}
        </div>
      </form>
    </SettingsCard>
  );
}
