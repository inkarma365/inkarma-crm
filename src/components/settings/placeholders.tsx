"use client";

import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { unknownPlaceholders } from "@/domain/settings-validation";
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/settings-messages";
import shared from "@/i18n/messages/settings-shared";

type Field = HTMLInputElement | HTMLTextAreaElement;
type Var = { key: string; label: string };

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

/** Description of a `{{variable}}` in the viewer's language (unknown keys keep the domain's Italian label). */
export function useVarLabel() {
  const t = useT(messages);
  return (v: Var) => (v.key in messages.it.vars ? t(`vars.${v.key as keyof typeof messages.it.vars}`) : v.label);
}

/** Message for unknown `{{placeholders}}` in `text` in the viewer's language, or null when all are known. */
export function usePlaceholderProblem() {
  const t = useT(shared);
  return (text: string, allowed: readonly string[]): string | null => {
    const bad = unknownPlaceholders(text, allowed);
    if (bad.length === 0) return null;
    if (bad.includes("dispositivo")) return t("placeholders.removed", { old: "{{dispositivo}}", replacement: "{{progetto}}" });
    const list = bad.map((b) => `{{${b}}}`).join(", ");
    return t(bad.length === 1 ? "placeholders.unknownOne" : "placeholders.unknownMany", { list });
  };
}

/** Click-to-insert chips for the available `{{variables}}`. */
export function PlaceholderChips({
  vars,
  onInsert,
  target,
}: {
  vars: readonly Var[];
  onInsert: (key: string) => void;
  /** Where the click inserts (shown to the user). */
  target?: string;
}) {
  const t = useT(shared);
  const varLabel = useVarLabel();
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{target ? t("placeholders.hintTarget", { target }) : t("placeholders.hint")}</p>
      <ul className="flex flex-wrap gap-1.5">
        {vars.map((v) => (
          <li key={v.key}>
            <Button
              type="button"
              variant="outline"
              title={varLabel(v)}
              aria-label={t("placeholders.insertAria", { token: `{{${v.key}}}`, label: varLabel(v) })}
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

/** Warning for unknown `{{placeholders}}` in `text` (nothing when all are known). */
export function PlaceholderWarning({ text, allowed }: { text: string; allowed: readonly string[] }) {
  const t = useT(shared);
  const problem = usePlaceholderProblem();
  const msg = problem(text, allowed);
  if (!msg) return null;
  return (
    <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400" role="alert">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{t("placeholders.warning", { message: msg })}</span>
    </p>
  );
}

/** Collapsible reference of the available `{{variables}}` with a description each. */
export function PlaceholderHelp({ vars }: { vars: readonly Var[] }) {
  const t = useT(shared);
  const varLabel = useVarLabel();
  return (
    <details className="group rounded-lg border bg-muted/30 px-3 py-2 text-sm">
      <summary className="min-h-11 cursor-pointer list-none py-2.5 font-medium select-none md:min-h-8 md:py-1">
        {t("placeholders.helpTitle")}
        <span className="ml-2 font-normal text-muted-foreground group-open:hidden">{t("placeholders.helpShow")}</span>
      </summary>
      <dl className="grid gap-x-4 gap-y-1.5 pt-1 pb-2 sm:grid-cols-[max-content_minmax(0,1fr)]">
        {vars.map((v) => (
          <div key={v.key} className="contents">
            <dt className="font-mono text-xs leading-5">{`{{${v.key}}}`}</dt>
            <dd className="text-muted-foreground">{varLabel(v)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
