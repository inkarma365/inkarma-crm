"use client";

import { Loader2, PenLine, Upload } from "lucide-react";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import {
  previewSkillAction,
  saveSkillImportAction,
  setSkillEnabledAction,
} from "@/app/(app)/posta/impostazioni/skill/actions";
import { Stamp } from "@/components/mail/primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Switch } from "@/components/ui/switch";
import { SKILL_MODE_LABELS, type SkillMode } from "@/domain/mail/types";
import type { SkillImportPreview } from "@/server/ai/skill-import";
import { FormError, FormField } from "./fields";
import type { StampInfo } from "./kb-list";
import { formatInt } from "./logic";
import { useAction } from "./use-action";

export type SkillListItem = {
  id: string;
  name: string;
  title: string;
  description: string;
  version: number;
  enabled: boolean;
  accounts: (StampInfo & { mode: SkillMode })[];
};

function EnabledSwitch({ skill }: { skill: SkillListItem }) {
  const [on, setOn] = useState(skill.enabled);
  const { pending, run } = useAction();
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <Switch
        aria-label={`Skill ${skill.name} attiva`}
        checked={on}
        disabled={pending}
        onCheckedChange={(next) => {
          setOn(next);
          run(async () => {
            const result = await setSkillEnabledAction(skill.id, next);
            if (!result.ok) setOn(!next);
            return result;
          });
        }}
      />
      <span aria-hidden>{on ? "Attiva" : "Spenta"}</span>
    </label>
  );
}

function Preview({ preview, replaces }: { preview: SkillImportPreview; replaces: number | null }) {
  return (
    <div className="space-y-3 text-sm">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">Nome</dt>
        <dd className="font-mono break-all">{preview.name}</dd>
        <dt className="text-muted-foreground">Titolo</dt>
        <dd className="break-words">{preview.title || "—"}</dd>
        <dt className="text-muted-foreground">Quando usarla</dt>
        <dd className="break-words">{preview.description}</dd>
        <dt className="text-muted-foreground">Istruzioni</dt>
        <dd>{formatInt(preview.body.length)} caratteri</dd>
        <dt className="text-muted-foreground">File</dt>
        <dd>
          <ul className="font-mono text-xs break-all">
            <li>SKILL.md</li>
            {preview.files.map((f) => (
              <li key={f.path}>{f.path}</li>
            ))}
          </ul>
        </dd>
      </dl>
      {preview.warnings.map((w) => (
        <p key={w} className="rounded-lg border border-amber-600/30 bg-amber-500/8 p-2 break-words">
          {w}
        </p>
      ))}
      {replaces !== null && (
        <p>
          Esiste già una skill con questo nome: salvando diventa la versione {replaces + 1}. Le caselle assegnate restano.
        </p>
      )}
    </div>
  );
}

function UploadSkill() {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<{ preview: SkillImportPreview; replaces: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, startReading] = useTransition();
  const { pending, run } = useAction();
  const input = useRef<HTMLInputElement>(null);

  function read(file: File | undefined) {
    if (!file) return;
    setFound(null);
    setError(null);
    startReading(async () => {
      const form = new FormData();
      form.set("file", file);
      const r = await previewSkillAction(form).catch(() => ({ ok: false as const, error: "Non riesco a leggere il file. Riprova." }));
      if (r.ok) setFound(r);
      else setError(r.error);
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="h-11 md:h-8"
        onClick={() => {
          setFound(null);
          setError(null);
          setOpen(true);
        }}
      >
        <Upload aria-hidden />
        Carica skill
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Carica skill</DialogTitle>
            <DialogDescription>Un file SKILL.md, o un .zip che lo contiene (massimo 2 MB). Controlla cosa c&apos;è dentro prima di salvare.</DialogDescription>
          </DialogHeader>
          <FormField label="File della skill">
            {(id) => (
              <input
                ref={input}
                id={id}
                type="file"
                accept=".md,.zip"
                className="w-full text-sm file:mr-3 file:h-11 file:cursor-pointer file:rounded-lg file:border file:border-input file:bg-background file:px-3 file:text-foreground md:file:h-8"
                onChange={(e) => read(e.target.files?.[0])}
              />
            )}
          </FormField>
          <div aria-live="polite">
            {reading && <p className="text-sm text-muted-foreground">Leggo il file…</p>}
            {found && <Preview preview={found.preview} replaces={found.replaces} />}
          </div>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={() => setOpen(false)}>
              Annulla
            </Button>
            <Button
              type="button"
              className="h-11 md:h-8"
              disabled={!found || pending}
              onClick={() =>
                found &&
                run(() => saveSkillImportAction(found.preview), {
                  success: "Skill salvata",
                  then: () => setOpen(false),
                })
              }
            >
              {pending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
              Salva
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function SkillList({ skills }: { skills: SkillListItem[] }) {
  return (
    <section aria-labelledby="skill-titolo" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="skill-titolo" className="text-lg font-semibold tracking-tight">
          Skill
        </h2>
        <div className="flex flex-wrap gap-2">
          <UploadSkill />
          <Button asChild className="h-11 md:h-8">
            <Link href="/posta/impostazioni/skill/nuova">
              <PenLine aria-hidden />
              Scrivi skill
            </Link>
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">Una skill è un&apos;istruzione riutilizzabile: come fare un preventivo, come rispondere a un sollecito.</p>
      {skills.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Nessuna skill</EmptyTitle>
            <EmptyDescription>Caricane una o scrivila qui.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {skills.map((s) => (
            <li key={s.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 p-4">
              <div className="min-w-0 flex-1 basis-64">
                <p className="font-medium break-words">
                  <Link href={`/posta/impostazioni/skill/${s.id}`} className="underline-offset-4 hover:underline">
                    {s.title || s.name}
                  </Link>
                </p>
                <p className="line-clamp-2 text-sm text-muted-foreground">{s.description}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="font-mono">{s.name}</span>
                  <span>versione {s.version}</span>
                  {s.accounts.length === 0 && <span>Nessuna casella</span>}
                  {s.accounts.map((a) => (
                    <span key={a.id} className="flex items-center gap-1">
                      <Stamp color={a.color} monogram={a.monogram} name={a.name} size="xs" />
                      {SKILL_MODE_LABELS[a.mode]}
                    </span>
                  ))}
                </div>
              </div>
              <EnabledSwitch skill={s} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
