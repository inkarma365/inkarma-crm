"use client";

import { FileText, RotateCcw } from "lucide-react";
import { useMemo, useRef, useState, useTransition } from "react";
import { flushSync } from "react-dom";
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
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import { CONDITION_KEYS, CONDITION_VARS, CONDITIONS_MAX, placeholderError } from "@/domain/settings-validation";
import { cn } from "@/lib/utils";
import { insertPlaceholder, PlaceholderChips, PlaceholderWarning } from "./placeholders";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

export type ConditionsValues = { web: string; mkt: string };
type Form = ConditionsValues;

const PREVIEW_URL = "/impostazioni/condizioni/anteprima";
const WS: Workspace[] = ["web", "mkt"];
// "always": engines disagree on grouping four digits in it-IT, so server and browser would differ
const nf = new Intl.NumberFormat("it-IT", { useGrouping: "always" });

/** Settings → Condizioni: the web / marketing terms printed on the project sheet, PDF preview of the unsaved text. */
export function ConditionsEditor({ initial, defaults }: { initial: ConditionsValues; defaults: ConditionsValues }) {
  const [saved, setSaved] = useState<Form>(initial);
  const [form, setForm] = useState(saved);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [pending, start] = useTransition();
  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);
  const refs = { web: useRef<HTMLTextAreaElement>(null), mkt: useRef<HTMLTextAreaElement>(null) };
  const previewForm = useRef<HTMLFormElement>(null);
  const [previewWs, setPreviewWs] = useState<Workspace>("web");

  const set = (k: keyof Form, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  function validate(): ConditionsValues | null {
    const next: Partial<Record<keyof Form, string>> = {};
    for (const ws of WS) {
      const msg = form[ws].length > CONDITIONS_MAX ? `Testo troppo lungo (massimo ${nf.format(CONDITIONS_MAX)} caratteri)` : placeholderError(form[ws], CONDITION_KEYS);
      if (msg) next[ws] = msg;
    }
    setErrors(next);
    return Object.keys(next).length ? null : { web: form.web, mkt: form.mkt };
  }

  function onSave() {
    const v = validate();
    if (!v) {
      toast.error("Controlla i campi evidenziati");
      return;
    }
    start(async () => {
      const r = await saveConditionsAction({ conditions: { web: v.web, mkt: v.mkt } });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setSaved(v);
      setForm(v);
      toast.success("Condizioni salvate");
    });
  }

  function preview(ws: Workspace) {
    const v = validate();
    if (!v) {
      toast.error("Correggi i campi evidenziati per vedere l'anteprima");
      return;
    }
    // hidden inputs updated synchronously, then submitted inside the click (no popup blocking)
    flushSync(() => setPreviewWs(ws));
    previewForm.current?.requestSubmit();
  }

  return (
    <div className="space-y-6">
      {WS.map((ws) => {
        const label = WORKSPACES[ws].label;
        const len = form[ws].length;
        return (
          <SettingsCard
            key={ws}
            id={`condizioni-${ws}`}
            title={label}
            description="Stampate sulla scheda progetto di questa linea di lavoro."
          >
            <div className="space-y-3">
              <Label htmlFor={`cond-${ws}`} className="sr-only">
                Condizioni {label}
              </Label>
              <Textarea
                id={`cond-${ws}`}
                ref={refs[ws]}
                value={form[ws]}
                aria-invalid={!!errors[ws]}
                onChange={(e) => set(ws, e.target.value)}
                className="max-h-[60svh] min-h-64 overflow-y-auto leading-relaxed"
                spellCheck
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span data-testid="char-count" className={cn("text-muted-foreground tabular-nums", len > CONDITIONS_MAX && "text-destructive")}>
                  {nf.format(len)} / {nf.format(CONDITIONS_MAX)} caratteri
                </span>
                {form[ws] !== saved[ws] && <span className="text-brand">Modificato</span>}
              </div>
              {errors[ws] && !placeholderError(form[ws], CONDITION_KEYS) && <FieldError>{errors[ws]}</FieldError>}
              <PlaceholderWarning text={form[ws]} allowed={CONDITION_KEYS} />
              <PlaceholderChips
                vars={CONDITION_VARS}
                onInsert={(k) => insertPlaceholder(refs[ws].current, form[ws], k, (v) => set(ws, v))}
              />
              <div className="flex flex-wrap gap-2 pt-1">
                <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => preview(ws)}>
                  <FileText aria-hidden />
                  Anteprima PDF
                </Button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button type="button" variant="ghost" className="h-11 md:h-8" disabled={form[ws] === defaults[ws]}>
                      <RotateCcw aria-hidden />
                      Ripristina bozza predefinita
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Ripristinare la bozza predefinita?</AlertDialogTitle>
                      <AlertDialogDescription>
                        Il testo {label} torna alla bozza iniziale (da far verificare a un legale). Diventa definitivo solo quando premi
                        «Salva».
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel className="h-11 md:h-8">Annulla</AlertDialogCancel>
                      <AlertDialogAction className="h-11 md:h-8" onClick={() => set(ws, defaults[ws])}>
                        Ripristina
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </div>
          </SettingsCard>
        );
      })}

      {/* POST (not a URL): the text can be long and must not end up in logs or history */}
      <form
        ref={previewForm}
        method="post"
        encType="multipart/form-data" // no percent-encoding: keeps the body under the route's 64 KB cap
        action={PREVIEW_URL}
        target="_blank"
        hidden
      >
        <input type="hidden" name="workspace" value={previewWs} readOnly />
        <input type="hidden" name="text" value={form[previewWs]} readOnly />
      </form>

      <SaveBar dirty={dirty} pending={pending} onSave={onSave} onReset={() => {
          setForm(saved);
          setErrors({});
        }}
      />
    </div>
  );
}
