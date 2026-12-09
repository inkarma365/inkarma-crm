"use client";

import { Paperclip, X } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useLocale, useT } from "@/i18n/client";
import mailCompose from "@/i18n/messages/mail-compose";
import { sizeLabel } from "./format";
import type { DraftView } from "./types";

/** «Da verificare prima di inviare»: what the assistant was not sure about. */
export function VerifyList({
  notes,
  labels,
  checked,
  onToggle,
}: {
  /** The notes as the server wrote them (Italian): they identify the checked ones. */
  notes: string[];
  /** The same notes in the language of the viewer, one per note; the notes themselves when absent. */
  labels?: string[];
  checked: ReadonlySet<string>;
  onToggle: (note: string) => void;
}) {
  const t = useT(mailCompose);
  if (!notes.length) return null;
  return (
    <fieldset className="rounded-[9px] bg-amber-500/12 px-3 py-2 text-[13px]">
      <legend className="float-left mb-1 w-full font-semibold text-amber-900 dark:text-amber-200">{t("extras.verify")}</legend>
      <ul className="clear-both grid">
        {notes.map((note, i) => (
          <li key={note}>
            <label className="flex min-h-8 cursor-pointer items-start gap-2 py-1.5">
              <Checkbox checked={checked.has(note)} onCheckedChange={() => onToggle(note)} className="mt-0.5 bg-background" />
              <span className={checked.has(note) ? "text-muted-foreground line-through" : undefined}>{labels?.[i] || note}</span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

export function Attachments({
  attachments,
  uploading,
  disabled,
  onAdd,
  onRemove,
}: {
  attachments: DraftView["attachments"];
  uploading: number;
  disabled: boolean;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
}) {
  const t = useT(mailCompose);
  const locale = useLocale();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {attachments.length > 0 && (
        <ul aria-label={t("extras.attachments")} className="contents">
          {attachments.map((a) => (
            <li key={a.id} className="flex max-w-full items-center gap-1.5 rounded-lg border py-1 pr-1 pl-2.5 text-xs">
              <Paperclip aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{a.filename}</span>
              <span className="shrink-0 text-muted-foreground">{sizeLabel(a.size, locale)}</span>
              {!disabled && (
                <button
                  type="button"
                  aria-label={t("extras.remove", { name: a.filename })}
                  onClick={() => onRemove(a.id)}
                  className="grid size-7 shrink-0 place-items-center rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            data-testid="draft-file-input"
            onChange={(e) => {
              onAdd(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <Button type="button" variant="ghost" size="sm" className="h-11 text-muted-foreground md:h-8" onClick={() => input.current?.click()}>
            <Paperclip aria-hidden />
            {t("extras.attach")}
          </Button>
        </>
      )}
      <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
        {uploading > 0 ? t.plural("extras.uploading", uploading) : ""}
      </span>
    </div>
  );
}
