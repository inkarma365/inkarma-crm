"use client";

import { FileText, RotateCcw } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveConditionsAction } from "@/app/(app)/impostazioni/actions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CONDITION_KEYS, CONDITION_VARS, CONDITIONS_MAX, placeholderError } from "@/domain/settings-validation";
import { cn } from "@/lib/utils";
import { insertPlaceholder, PlaceholderChips, PlaceholderWarning } from "./placeholders";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

export type ConditionsValues = { text: string };
type Form = ConditionsValues;

const PREVIEW_URL = "/impostazioni/condizioni/anteprima";
// "always": engines disagree on grouping four digits in it-IT, so server and browser would differ
const nf = new Intl.NumberFormat("it-IT", { useGrouping: "always" });

/** Settings → Condizioni: the single contract text printed on every project sheet, PDF preview of the unsaved text. */
export function ConditionsEditor({ initial, defaults }: { initial: ConditionsValues; defaults: ConditionsValues }) {
  const [saved, setSaved] = useState<Form>(initial);
  const [form, setForm] = useState(saved);
  const [error, setError] = useState<string | undefined>();
  const [pending, start] = useTransition();
  const dirty = form.text !== saved.text;
  const ref = useRef<HTMLTextAreaElement>(null);
  const previewForm = useRef<HTMLFormElement>(null);

  const set = (v: string) => {
    setForm({ text: v });
    setError(undefined);
  };

  function validate(): ConditionsValues | null {
    const msg = form.text.length > CONDITIONS_MAX ? `Testo troppo lungo (massimo ${nf.format(CONDITIONS_MAX)} caratteri)` : placeholderError(form.text, CONDITION_KEYS);
    setError(msg ?? undefined);
    return msg ? null : { text: form.text };
  }

  function onSave() {
    const v = validate();
    if (!v) {
      toast.error("Controlla i campi evidenziati");
      return;
    }
    start(async () => {
      const r = await saveConditionsAction({ conditions: { text: v.text } });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setSaved(v);
      setForm(v);
      toast.success("Condizioni salvate");
    });
  }

  function preview() {
    if (!validate()) {
      toast.error("Correggi i campi evidenziati per vedere l'anteprima");
      return;
    }
    // the hidden input is always in sync with the text; submitted inside the click (no popup blocking)
    previewForm.current?.requestSubmit();
  }

  const len = form.text.length;
  return (
    <div className="space-y-6">
      <SettingsCard id="condizioni" title="Condizioni di servizio" description="Un unico testo, valido per tutti i progetti, qualunque categoria abbiano: è stampato sulla scheda e mostrato alla firma. Le firme già raccolte restano invariate.">
        <div className="space-y-3">
          <Label htmlFor="cond-text" className="sr-only">
            Condizioni di servizio
          </Label>
          <Textarea
            id="cond-text"
            ref={ref}
            value={form.text}
            aria-invalid={!!error}
            onChange={(e) => set(e.target.value)}
            className="max-h-[60svh] min-h-64 overflow-y-auto leading-relaxed"
            spellCheck
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span data-testid="char-count" className={cn("text-muted-foreground tabular-nums", len > CONDITIONS_MAX && "text-destructive")}>
              {nf.format(len)} / {nf.format(CONDITIONS_MAX)} caratteri
            </span>
            {dirty && <span className="text-brand">Modificato</span>}
          </div>
          {error && !placeholderError(form.text, CONDITION_KEYS) && <FieldError>{error}</FieldError>}
          <PlaceholderWarning text={form.text} allowed={CONDITION_KEYS} />
          <PlaceholderChips vars={CONDITION_VARS} onInsert={(k) => insertPlaceholder(ref.current, form.text, k, set)} />
          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="button" variant="outline" className="h-11 md:h-8" onClick={preview}>
              <FileText aria-hidden />
              Anteprima PDF
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button type="button" variant="ghost" className="h-11 md:h-8" disabled={form.text === defaults.text}>
                  <RotateCcw aria-hidden />
                  Ripristina bozza predefinita
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Ripristinare la bozza predefinita?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Il testo torna alla bozza iniziale (da far verificare a un legale). Diventa definitivo solo quando premi «Salva».
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel className="h-11 md:h-8">Annulla</AlertDialogCancel>
                  <AlertDialogAction className="h-11 md:h-8" onClick={() => set(defaults.text)}>
                    Ripristina
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      </SettingsCard>

      {/* POST (not a URL): the text can be long and must not end up in logs or history */}
      <form
        ref={previewForm}
        method="post"
        encType="multipart/form-data" // no percent-encoding: keeps the body under the route's 64 KB cap
        action={PREVIEW_URL}
        target="_blank"
        hidden
      >
        <input type="hidden" name="text" value={form.text} readOnly />
      </form>

      <SaveBar
        dirty={dirty}
        pending={pending}
        onSave={onSave}
        onReset={() => {
          setForm(saved);
          setError(undefined);
        }}
      />
    </div>
  );
}
