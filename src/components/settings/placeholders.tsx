"use client";

import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { placeholderError } from "@/domain/settings-validation";

type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * Inserts `{{key}}` at the caret of `el` (or at the end) through `set`, then puts the caret
 * after the token once React has re-rendered.
 */
export function insertPlaceholder(el: Field | null, value: string, key: string, set: (v: string) => void) {
  const token = `{{${key}}}`;
  const start = el?.selectionStart ?? value.length;
  const end = el?.selectionEnd ?? value.length;
  set(value.slice(0, start) + token + value.slice(end));
  requestAnimationFrame(() => {
    if (!el) return;
    el.focus();
    el.setSelectionRange(start + token.length, start + token.length);
  });
}

/** Click-to-insert chips for the available `{{variables}}`. */
export function PlaceholderChips({
  vars,
  onInsert,
  target,
}: {
  vars: readonly { key: string; label: string }[];
  onInsert: (key: string) => void;
  /** Where the click inserts (shown to the user). */
  target?: string;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        Variabili disponibili{target ? ` · clic per inserire in «${target}»` : " · clic per inserire"}
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {vars.map((v) => (
          <li key={v.key}>
            <Button
              type="button"
              variant="outline"
              title={v.label}
              aria-label={`Inserisci {{${v.key}}}: ${v.label}`}
              // keep the caret in the field being edited
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onInsert(v.key)}
              className="h-11 rounded-full px-3 font-mono text-xs md:h-7"
            >
              {`{{${v.key}}}`}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Italian warning for unknown `{{placeholders}}` in `text` (nothing when all are known). */
export function PlaceholderWarning({ text, allowed }: { text: string; allowed: readonly string[] }) {
  const msg = placeholderError(text, allowed);
  if (!msg) return null;
  return (
    <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400" role="alert">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        {msg}. Nel messaggio verrebbe lasciata vuota: correggi o usa una delle variabili disponibili.
      </span>
    </p>
  );
}

/** Collapsible reference of the available `{{variables}}` with an Italian description each. */
export function PlaceholderHelp({ vars }: { vars: readonly { key: string; label: string }[] }) {
  return (
    <details className="group rounded-lg border bg-muted/30 px-3 py-2 text-sm">
      <summary className="min-h-11 cursor-pointer list-none py-2.5 font-medium select-none md:min-h-8 md:py-1">
        Cosa significano le variabili
        <span className="ml-2 font-normal text-muted-foreground group-open:hidden">mostra l&apos;elenco</span>
      </summary>
      <dl className="grid gap-x-4 gap-y-1.5 pt-1 pb-2 sm:grid-cols-[max-content_minmax(0,1fr)]">
        {vars.map((v) => (
          <div key={v.key} className="contents">
            <dt className="font-mono text-xs leading-5">{`{{${v.key}}}`}</dt>
            <dd className="text-muted-foreground">{v.label}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
