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
import type { SkillMode } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import labels from "@/i18n/messages/labels";
import { groupedCount } from "./logic";
import messages from "@/i18n/messages/mailset-skill-library";
import type { SkillImportPreview } from "@/server/ai/skill-import";
import { FormError, FormField } from "./fields";
import type { StampInfo } from "./kb-list";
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
  const t = useT(messages);
  const [on, setOn] = useState(skill.enabled);
  const { pending, run } = useAction();
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <Switch
        aria-label={t("list.switchLabel", { name: skill.name })}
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
      <span aria-hidden>{on ? t("list.on") : t("list.off")}</span>
    </label>
  );
}

function Preview({ preview, replaces }: { preview: SkillImportPreview; replaces: number | null }) {
  const t = useT(messages);
  const locale = useLocale();
  return (
    <div className="space-y-3 text-sm">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">{t("upload.name")}</dt>
        <dd className="font-mono break-all">{preview.name}</dd>
        <dt className="text-muted-foreground">{t("upload.title")}</dt>
        <dd className="break-words">{preview.title || "—"}</dd>
        <dt className="text-muted-foreground">{t("upload.when")}</dt>
        <dd className="break-words">{preview.description}</dd>
        <dt className="text-muted-foreground">{t("upload.instructions")}</dt>
        <dd>{groupedCount(t.plural("upload.characters", preview.body.length), preview.body.length, locale)}</dd>
        <dt className="text-muted-foreground">{t("upload.files")}</dt>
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
        <p>{t("upload.replaces", { version: replaces + 1 })}</p>
      )}
    </div>
  );
}

function UploadSkill() {
  const t = useT(messages);
  const tc = useT(common);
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
      const r = await previewSkillAction(form).catch(() => ({ ok: false as const, error: t("upload.readFailed") }));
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
        {t("upload.action")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("upload.action")}</DialogTitle>
            <DialogDescription>{t("upload.description")}</DialogDescription>
          </DialogHeader>
          <FormField label={t("upload.file")}>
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
            {reading && <p className="text-sm text-muted-foreground">{t("upload.reading")}</p>}
            {found && <Preview preview={found.preview} replaces={found.replaces} />}
          </div>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={() => setOpen(false)}>
              {tc("cancel")}
            </Button>
            <Button
              type="button"
              className="h-11 md:h-8"
              disabled={!found || pending}
              onClick={() =>
                found &&
                run(() => saveSkillImportAction(found.preview), {
                  success: t("upload.saved"),
                  then: () => setOpen(false),
                })
              }
            >
              {pending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
              {tc("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function SkillList({ skills }: { skills: SkillListItem[] }) {
  const t = useT(messages);
  const tl = useT(labels);
  return (
    <section aria-labelledby="skill-titolo" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="skill-titolo" className="text-lg font-semibold tracking-tight">
          {t("list.title")}
        </h2>
        <div className="flex flex-wrap gap-2">
          <UploadSkill />
          <Button asChild className="h-11 md:h-8">
            <Link href="/posta/impostazioni/skill/nuova">
              <PenLine aria-hidden />
              {t("list.write")}
            </Link>
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{t("list.description")}</p>
      {skills.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("list.emptyTitle")}</EmptyTitle>
            <EmptyDescription>{t("list.emptyDescription")}</EmptyDescription>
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
                  <span>{t("list.version", { version: s.version })}</span>
                  {s.accounts.length === 0 && <span>{t("list.noMailbox")}</span>}
                  {s.accounts.map((a) => (
                    <span key={a.id} className="flex items-center gap-1">
                      <Stamp color={a.color} monogram={a.monogram} name={a.name} size="xs" />
                      {tl(`mail.skillMode.${a.mode}`)}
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
