"use client";

import { Mail, MailX, MessageCircle, RotateCcw } from "lucide-react";
import { useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveMessagesAction } from "@/app/(app)/impostazioni/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { Settings } from "@/domain/defaults";
import { MESSAGE_KEYS, MESSAGE_VARS, placeholderError } from "@/domain/settings-validation";
import { STATUSES, type Status } from "@/domain/status";
import { renderTemplate } from "@/domain/templates";
import { cn } from "@/lib/utils";
import { EmailPreviewDialog } from "./email-preview-dialog";
import { OtherEmails, type OtherEmailKind } from "./email-others";
import { insertPlaceholder, PlaceholderChips, PlaceholderHelp, PlaceholderWarning } from "./placeholders";
import { SaveBar } from "./save-bar";

export type MessagesValues = { templates: Settings["templates"]; quoteTemplate: Settings["quoteTemplate"] };
type ItemKey = Status | "quote";
type FieldKey = "subject" | "body" | "whatsapp";

const QUOTE_LABEL = "Email della proposta";
const ITEMS: { key: ItemKey; label: string }[] = [
  ...STATUSES.map((s) => ({ key: s.key as ItemKey, label: s.label as string })),
  { key: "quote", label: QUOTE_LABEL },
];
const FIELD_LABEL: Record<FieldKey, string> = { subject: "Oggetto", body: "Corpo dell'email", whatsapp: "Testo WhatsApp" };
const labelOf = (k: ItemKey) => ITEMS.find((i) => i.key === k)!.label;

/** Fields of an item, as plain strings (the quote template has no WhatsApp text nor switch). */
function fieldsOf(v: MessagesValues, k: ItemKey): Partial<Record<FieldKey, string>> {
  if (k === "quote") return { subject: v.quoteTemplate.subject, body: v.quoteTemplate.body };
  const t = v.templates[k];
  return { subject: t.subject, body: t.body, whatsapp: t.whatsapp };
}

/** First problem of the whole form: [item, Italian message], or null. */
function firstProblem(v: MessagesValues): [ItemKey, string] | null {
  for (const { key, label } of ITEMS) {
    for (const [f, text] of Object.entries(fieldsOf(v, key)) as [FieldKey, string][]) {
      if (placeholderError(text, MESSAGE_KEYS)) return [key, `Ci sono variabili sconosciute in «${label}»: correggile prima di salvare`];
      if (text.trim() === "") return [key, `${FIELD_LABEL[f]} vuoto in «${label}»`];
    }
  }
  return null;
}

/** Settings → Messaggi: per status email switch, subject, body, WhatsApp; the quote email; live preview. */
export function MessagesEditor({
  initial,
  defaults,
  example,
  otherKinds,
}: {
  initial: MessagesValues;
  defaults: MessagesValues;
  /** Emails with a fixed text (sheet, sign link, shared files, team notice): preview and test only. */
  otherKinds: OtherEmailKind[];
  /** Example values for the preview (company name and link base come from the server). */
  example: { azienda: string; baseUrl: string };
}) {
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState(initial);
  const [item, setItem] = useState<ItemKey>("brief");
  const [focused, setFocused] = useState<FieldKey>("body");
  const [pending, start] = useTransition();
  const refs = {
    subject: useRef<HTMLInputElement>(null),
    body: useRef<HTMLTextAreaElement>(null),
    whatsapp: useRef<HTMLTextAreaElement>(null),
  };
  const dirty = useMemo(() => JSON.stringify(values) !== JSON.stringify(saved), [values, saved]);
  const changed = (k: ItemKey) => JSON.stringify(fieldsOf(values, k)) !== JSON.stringify(fieldsOf(saved, k)) ||
    (k !== "quote" && values.templates[k].emailEnabled !== saved.templates[k].emailEnabled);

  const isQuote = item === "quote";
  const fields = fieldsOf(values, item);
  const tpl = isQuote ? null : values.templates[item];

  function setField(f: FieldKey, text: string) {
    setValues((v) =>
      item === "quote"
        ? { ...v, quoteTemplate: { ...v.quoteTemplate, [f]: text } }
        : { ...v, templates: { ...v.templates, [item]: { ...v.templates[item], [f]: text } } },
    );
  }
  function setEmail(on: boolean) {
    if (item === "quote") return;
    setValues((v) => ({ ...v, templates: { ...v.templates, [item]: { ...v.templates[item], emailEnabled: on } } }));
  }
  function restoreDefault() {
    setValues((v) =>
      item === "quote"
        ? { ...v, quoteTemplate: defaults.quoteTemplate }
        : { ...v, templates: { ...v.templates, [item]: defaults.templates[item] } },
    );
  }

  function onSave() {
    const problem = firstProblem(values);
    if (problem) {
      setItem(problem[0]);
      toast.error(problem[1]);
      return;
    }
    const v = values;
    start(async () => {
      const r = await saveMessagesAction(v);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setSaved(v);
      toast.success("Messaggi salvati");
    });
  }

  const vars: Record<string, string> = {
    cliente: "Mario Rossi",
    codice: "WEB-2026-0001",
    progetto: "Nuovo sito Rossi Arredamenti",
    tipo: "Sito vetrina",
    linea: "Siti ed e-commerce",
    link: `${example.baseUrl}/s/esempio`,
    azienda: example.azienda,
    importo: "2.400,00 € + IVA",
    stato: isQuote ? labelOf("proposta_inviata") : labelOf(item),
    preventivo: "Sito vetrina di 5 pagine con modulo contatti, SEO di base e formazione all'uso.",
    consegna: "24 gennaio 2027",
  };
  const isDefault = JSON.stringify(fields) === JSON.stringify(fieldsOf(defaults, item)) &&
    (isQuote || values.templates[item as Status].emailEnabled === defaults.templates[item as Status].emailEnabled);

  return (
    <div className="space-y-6">
      <div className="grid gap-5 lg:grid-cols-[12rem_minmax(0,1fr)]">
        {/* item picker: select on phones/tablets, list on large screens */}
        <div className="lg:hidden">
          <Label htmlFor="message-pick" className="mb-1.5 block">
            Messaggio
          </Label>
          <Select value={item} onValueChange={(v) => setItem(v as ItemKey)}>
            <SelectTrigger id="message-pick" className="h-11! w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ITEMS.map((i) => (
                <SelectItem key={i.key} value={i.key}>
                  {i.label}
                  {changed(i.key) ? " •" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <nav aria-label="Messaggi" className="hidden lg:block">
          <ul className="space-y-0.5">
            {ITEMS.map((i) => {
              const off = i.key !== "quote" && !values.templates[i.key].emailEnabled;
              return (
                <li key={i.key}>
                  {i.key === "quote" && <div className="my-2 border-t" aria-hidden />}
                  <Button
                    type="button"
                    variant="ghost"
                    aria-current={item === i.key ? "true" : undefined}
                    onClick={() => setItem(i.key)}
                    className={cn(
                      "h-9 w-full justify-start gap-2 font-normal text-muted-foreground",
                      item === i.key && "bg-muted font-medium text-foreground",
                    )}
                  >
                    {i.label}
                    <span className="ml-auto flex items-center gap-1.5" aria-hidden>
                      {off && <MailX className="size-3.5 opacity-60" />}
                      {changed(i.key) && <span className="size-1.5 rounded-full bg-brand" />}
                    </span>
                  </Button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="min-w-0 space-y-6">
          <section aria-label="Modifica messaggio">
            <Card>
              <CardContent className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold">{labelOf(item)}</h2>
                    <p className="text-sm text-muted-foreground">
                      {isQuote
                        ? "Inviata con «Invia preventivo»: contiene importo, dettaglio e il pulsante per approvare."
                        : "Inviato al cliente quando il progetto passa a questo stato."}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <EmailPreviewDialog kind={isQuote ? "quote" : item} label={labelOf(item)} draft={{ subject: fields.subject, body: fields.body }} />
                    <Button type="button" variant="ghost" className="h-11 md:h-8" disabled={isDefault} onClick={restoreDefault}>
                      <RotateCcw aria-hidden />
                      Ripristina testo predefinito
                    </Button>
                  </div>
                </div>

                {tpl && (
                  <Label htmlFor="message-email-on" className="flex min-h-11 items-center gap-3 font-normal md:min-h-8">
                    <Switch id="message-email-on" checked={tpl.emailEnabled} onCheckedChange={setEmail} />
                    <span>
                      Invia email al cliente
                      <span className="block text-sm text-muted-foreground">
                        {tpl.emailEnabled
                          ? "L'email parte a ogni cambio di stato; l'operatore può scegliere di non inviarla."
                          : "Spenta: per questo stato non parte nessuna email."}
                      </span>
                    </span>
                  </Label>
                )}

                {(["subject", "body", "whatsapp"] as const).map((f) =>
                  fields[f] === undefined ? null : (
                    <Field key={f}>
                      <FieldLabel htmlFor={`message-${f}`}>
                        {f === "whatsapp" ? <MessageCircle className="size-4" aria-hidden /> : f === "subject" ? <Mail className="size-4" aria-hidden /> : null}
                        {FIELD_LABEL[f]}
                      </FieldLabel>
                      {f === "subject" ? (
                        <Input
                          id="message-subject"
                          ref={refs.subject}
                          className="h-11 md:h-9"
                          value={fields.subject}
                          onFocus={() => setFocused("subject")}
                          onChange={(e) => setField("subject", e.target.value)}
                        />
                      ) : (
                        <Textarea
                          id={`message-${f}`}
                          ref={refs[f]}
                          value={fields[f]}
                          onFocus={() => setFocused(f)}
                          onChange={(e) => setField(f, e.target.value)}
                          className={cn("max-h-[50svh] overflow-y-auto leading-relaxed", f === "body" ? "min-h-48" : "min-h-24")}
                        />
                      )}
                      {f === "whatsapp" && <FieldDescription>Precompilato in «Avvisa su WhatsApp»; l&apos;operatore lo invia dal suo telefono.</FieldDescription>}
                      <PlaceholderWarning text={fields[f] ?? ""} allowed={MESSAGE_KEYS} />
                    </Field>
                  ),
                )}

                <p className="text-sm text-muted-foreground">
                  Scrivi solo il testo: il pulsante con il link (per esempio «Segui il progetto») lo aggiunge l&apos;email da sé, con i colori e i dati dell&apos;azienda.
                </p>
                <PlaceholderChips
                  vars={MESSAGE_VARS}
                  target={FIELD_LABEL[fields[focused] === undefined ? "body" : focused]}
                  onInsert={(k) => {
                    const f = fields[focused] === undefined ? "body" : focused;
                    insertPlaceholder(refs[f].current, fields[f] ?? "", k, (v) => setField(f, v));
                  }}
                />
                <PlaceholderHelp vars={MESSAGE_VARS} />
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="message-preview-title" className="space-y-3">
            <h2 id="message-preview-title" className="text-sm font-semibold">
              Anteprima
              <span className="ml-2 font-normal text-muted-foreground">con valori di esempio</span>
            </h2>
            <div className="overflow-hidden rounded-xl border bg-card">
              <div className="border-b bg-muted/40 px-4 py-2.5 text-sm">
                <span className="text-muted-foreground">Oggetto: </span>
                <span className="font-medium break-words">{renderTemplate(fields.subject ?? "", vars)}</span>
              </div>
              <p className="px-4 py-3 text-sm leading-relaxed break-words whitespace-pre-wrap">{renderTemplate(fields.body ?? "", vars)}</p>
            </div>
            {fields.whatsapp !== undefined && (
              <div className="rounded-xl bg-emerald-50 p-3 dark:bg-emerald-950/40">
                <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                  <MessageCircle className="size-3.5" aria-hidden />
                  WhatsApp
                </p>
                <p className="max-w-[34rem] rounded-lg rounded-tl-none bg-background px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap shadow-xs">
                  {renderTemplate(fields.whatsapp, vars)}
                </p>
              </div>
            )}
          </section>
        </div>
      </div>

      <OtherEmails kinds={otherKinds} />

      <SaveBar dirty={dirty} pending={pending} onSave={onSave} onReset={() => setValues(saved)} />
    </div>
  );
}
