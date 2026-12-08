"use client";

import { ArrowDown, ArrowUp, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  addBlockAction,
  deleteCannedAction,
  removeBlockAction,
  reorderCannedAction,
  saveCannedAction,
  saveTicketSettingsAction,
} from "@/app/(app)/impostazioni/assistenza/actions";
import { SaveBar } from "@/components/settings/save-bar";
import { SettingsCard } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ticketSettingsSchema } from "@/domain/settings-validation";
import { CANNED_VARS } from "@/domain/tickets/text";
import {
  TICKET_CATEGORIES,
  TICKET_CATEGORY_LABELS,
  TICKET_LIMITS,
  TICKET_PRIORITY_LABELS,
  type TicketBlockKind,
  type TicketPriority,
  type TicketSettings,
} from "@/domain/tickets/types";

export type MailboxOption = { id: string; label: string; aiEnabled: boolean };
export type CannedData = { id: string; title: string; body: string };
export type BlockData = { id: string; kind: TicketBlockKind; value: string; note: string };

const NONE = "__nessuno";
// 0 = Sunday, shown from Monday
const DAYS: { value: number; label: string }[] = [
  { value: 1, label: "Lunedì" },
  { value: 2, label: "Martedì" },
  { value: 3, label: "Mercoledì" },
  { value: 4, label: "Giovedì" },
  { value: 5, label: "Venerdì" },
  { value: 6, label: "Sabato" },
  { value: 0, label: "Domenica" },
];

type Draft = {
  s: TicketSettings;
  first: string[];
  resolution: string[];
  autoResolveDays: string;
  autoCloseDays: string;
  reopenDays: string;
};

const toDraft = (s: TicketSettings): Draft => ({
  s,
  first: s.sla.firstResponseHours.map(String),
  resolution: s.sla.resolutionHours.map(String),
  autoResolveDays: String(s.autoResolveDays),
  autoCloseDays: String(s.autoCloseDays),
  reopenDays: String(s.reopenDays),
});
const int = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : NaN);

export function AssistanceSettings({
  initial,
  mailboxes,
  users,
  warnings,
  canned,
  blocks,
}: {
  initial: TicketSettings;
  mailboxes: MailboxOption[];
  users: { id: string; name: string }[];
  warnings: string[];
  canned: CannedData[];
  blocks: BlockData[];
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(() => toDraft(initial));
  const [draft, setDraft] = useState(saved);
  const [saving, save] = useTransition();
  const { s } = draft;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const set = <K extends keyof TicketSettings>(key: K, value: TicketSettings[K]) => setDraft((d) => ({ ...d, s: { ...d.s, [key]: value } }));

  function onSave() {
    const values = {
      ...s,
      sla: { ...s.sla, firstResponseHours: draft.first.map(int), resolutionHours: draft.resolution.map(int) },
      autoResolveDays: int(draft.autoResolveDays),
      autoCloseDays: int(draft.autoCloseDays),
      reopenDays: int(draft.reopenDays),
    };
    const parsed = ticketSettingsSchema.safeParse(values);
    if (!parsed.success) return void toast.error(parsed.error.issues[0]?.message ?? "Controlla le impostazioni");
    if (parsed.data.enabled && !parsed.data.accountId) return void toast.error("Scegli la casella di supporto prima di attivare l'assistenza");
    save(async () => {
      const r = await saveTicketSettingsAction(parsed.data as TicketSettings);
      if (!r.ok) return void toast.error(r.error);
      const next = toDraft(parsed.data as TicketSettings);
      setSaved(next);
      setDraft(next);
      toast.success("Impostazioni salvate");
      router.refresh();
    });
  }

  const mailbox = mailboxes.find((m) => m.id === s.accountId);
  const hours = (list: string[], key: "first" | "resolution", i: number, v: string) =>
    setDraft((d) => ({ ...d, [key]: d[key].map((x, j) => (j === i ? v : x)) }));

  return (
    <div className="space-y-6">
      {warnings.length > 0 && (
        <ul role="status" className="space-y-1 rounded-xl border border-mail-important/40 bg-mail-important/10 px-4 py-3 text-sm">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}

      <SettingsCard id="as-generale" title="Assistenza" description="Le richieste dei clienti, dal modulo sul sito e per email.">
        <fieldset className="min-w-0 space-y-5" disabled={saving}>
          <FieldLabel htmlFor="as-enabled" className="min-h-11">
            <Switch id="as-enabled" checked={s.enabled} onCheckedChange={(v) => set("enabled", v)} />
            Assistenza attiva
          </FieldLabel>
          <Field className="sm:max-w-md">
            <FieldLabel htmlFor="as-account">Casella di supporto</FieldLabel>
            <Select value={s.accountId ?? NONE} onValueChange={(v) => set("accountId", v === NONE ? null : v)}>
              <SelectTrigger id="as-account" className="h-11 w-full md:h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Nessuna</SelectItem>
                {mailboxes.map((m) => (
                  <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>Da qui partono le risposte. Chi ha accesso alla casella lavora sulle richieste.</FieldDescription>
            {mailbox && !mailbox.aiEnabled && <FieldDescription>L&apos;assistente (AI) è spento su questa casella: lo smistamento e le bozze non partono.</FieldDescription>}
          </Field>
          <FieldLabel htmlFor="as-intake" className="min-h-11">
            <Switch id="as-intake" checked={s.emailIntake} onCheckedChange={(v) => set("emailIntake", v)} />
            Le email nuove della casella diventano richieste
          </FieldLabel>
          <FieldLabel htmlFor="as-ack" className="min-h-11">
            <Switch id="as-ack" checked={s.emailAck} onCheckedChange={(v) => set("emailAck", v)} />
            Ricevuta automatica a chi scrive per email
          </FieldLabel>
          <FieldLabel htmlFor="as-triage" className="min-h-11">
            <Switch id="as-triage" checked={s.aiTriage} onCheckedChange={(v) => set("aiTriage", v)} />
            Smistamento con l&apos;assistente (categoria, priorità, riassunto)
          </FieldLabel>
          <FieldLabel htmlFor="as-draft" className="min-h-11">
            <Switch id="as-draft" checked={s.aiAutoDraft} onCheckedChange={(v) => set("aiAutoDraft", v)} />
            Bozza di risposta pronta (non parte mai da sola)
          </FieldLabel>
          <FieldLabel htmlFor="as-csat" className="min-h-11">
            <Switch id="as-csat" checked={s.csat} onCheckedChange={(v) => set("csat", v)} />
            Chiedi un voto quando la richiesta è risolta
          </FieldLabel>
        </fieldset>
      </SettingsCard>

      <SettingsCard id="as-modulo" title="Modulo pubblico" action={<Button asChild variant="outline" size="sm"><Link href="/tickets" target="_blank">Apri il modulo pubblico</Link></Button>}>
        <fieldset className="min-w-0 space-y-4" disabled={saving}>
          <Field className="sm:max-w-xs">
            <FieldLabel htmlFor="as-antibot">Protezione dallo spam</FieldLabel>
            <Select value={s.antiBot} onValueChange={(v) => set("antiBot", v as TicketSettings["antiBot"])}>
              <SelectTrigger id="as-antibot" className="h-11 w-full md:h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="normale">Normale</SelectItem>
                <SelectItem value="alta">Alta (più lenta per chi scrive)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="as-privacy">Indirizzo dell&apos;informativa privacy</FieldLabel>
            <Input id="as-privacy" className="h-11 md:h-9" value={s.privacyUrl} placeholder="https://www.example.com/privacy" onChange={(e) => set("privacyUrl", e.target.value)} />
            <FieldDescription>Se lo lasci vuoto si usa il sito aziendale, quando c&apos;è.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="as-intro">Testo sopra il modulo</FieldLabel>
            <Textarea id="as-intro" value={s.intro} maxLength={TICKET_LIMITS.intro} onChange={(e) => set("intro", e.target.value)} rows={3} />
          </Field>
        </fieldset>
      </SettingsCard>

      <SettingsCard id="as-orari" title="Orari e scadenze" description="Le ore delle scadenze contano solo l'orario lavorativo (le urgenze possono contare tutte le ore).">
        <fieldset className="min-w-0 space-y-5" disabled={saving}>
          <fieldset>
            <legend className="text-sm font-medium">Giorni lavorativi</legend>
            <ul className="mt-1 flex flex-wrap gap-x-4">
              {DAYS.map((d) => {
                const id = `as-day-${d.value}`;
                return (
                  <li key={d.value}>
                    <FieldLabel htmlFor={id} className="min-h-11 font-normal">
                      <Checkbox
                        id={id}
                        checked={s.businessHours.days.includes(d.value)}
                        onCheckedChange={(c) =>
                          set("businessHours", { ...s.businessHours, days: c === true ? [...s.businessHours.days, d.value].sort() : s.businessHours.days.filter((x) => x !== d.value) })
                        }
                      />
                      {d.label}
                    </FieldLabel>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2 sm:max-w-md">
            <Field>
              <FieldLabel htmlFor="as-start">Dalle</FieldLabel>
              <Input id="as-start" type="time" className="h-11 md:h-9" value={s.businessHours.start} onChange={(e) => set("businessHours", { ...s.businessHours, start: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="as-end">Alle</FieldLabel>
              <Input id="as-end" type="time" className="h-11 md:h-9" value={s.businessHours.end} onChange={(e) => set("businessHours", { ...s.businessHours, end: e.target.value })} />
            </Field>
          </div>
          <FieldLabel htmlFor="as-holidays" className="min-h-11">
            <Switch id="as-holidays" checked={s.businessHours.holidays} onCheckedChange={(v) => set("businessHours", { ...s.businessHours, holidays: v })} />
            Escludi i giorni festivi
          </FieldLabel>

          <div className="overflow-x-auto">
            <table className="w-full min-w-96 text-sm">
              <caption className="mb-1 text-left text-sm font-medium">Ore per rispondere e per risolvere</caption>
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th scope="col" className="py-1 pr-3 font-normal">Priorità</th>
                  <th scope="col" className="py-1 pr-3 font-normal">Prima risposta (ore)</th>
                  <th scope="col" className="py-1 font-normal">Risoluzione (ore)</th>
                </tr>
              </thead>
              <tbody>
                {([0, 1, 2, 3] as TicketPriority[]).map((p) => (
                  <tr key={p}>
                    <th scope="row" className="py-1 pr-3 text-left font-normal">{TICKET_PRIORITY_LABELS[p]}</th>
                    <td className="py-1 pr-3">
                      <Input aria-label={`Prima risposta, priorità ${TICKET_PRIORITY_LABELS[p]}`} inputMode="numeric" className="h-11 w-24 md:h-9" value={draft.first[p]} onChange={(e) => hours(draft.first, "first", p, e.target.value)} />
                    </td>
                    <td className="py-1">
                      <Input aria-label={`Risoluzione, priorità ${TICKET_PRIORITY_LABELS[p]}`} inputMode="numeric" className="h-11 w-24 md:h-9" value={draft.resolution[p]} onChange={(e) => hours(draft.resolution, "resolution", p, e.target.value)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <FieldLabel htmlFor="as-247" className="min-h-11">
            <Switch id="as-247" checked={s.sla.urgent24x7} onCheckedChange={(v) => set("sla", { ...s.sla, urgent24x7: v })} />
            Le urgenze contano tutte le ore, non solo quelle lavorative
          </FieldLabel>
        </fieldset>
      </SettingsCard>

      <SettingsCard id="as-chiusure" title="Chiusure automatiche">
        <fieldset className="grid min-w-0 gap-4 sm:grid-cols-3" disabled={saving}>
          <Field>
            <FieldLabel htmlFor="as-ar">Risolvi se il cliente tace per (giorni)</FieldLabel>
            <Input id="as-ar" inputMode="numeric" className="h-11 md:h-9" value={draft.autoResolveDays} onChange={(e) => setDraft((d) => ({ ...d, autoResolveDays: e.target.value }))} />
            <FieldDescription>0 = mai. Fino a 60.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="as-ac">Chiudi dopo la risoluzione (giorni)</FieldLabel>
            <Input id="as-ac" inputMode="numeric" className="h-11 md:h-9" value={draft.autoCloseDays} onChange={(e) => setDraft((d) => ({ ...d, autoCloseDays: e.target.value }))} />
            <FieldDescription>Da 1 a 60.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="as-ro">Nuova richiesta se risponde dopo (giorni)</FieldLabel>
            <Input id="as-ro" inputMode="numeric" className="h-11 md:h-9" value={draft.reopenDays} onChange={(e) => setDraft((d) => ({ ...d, reopenDays: e.target.value }))} />
            <FieldDescription>Una risposta a una richiesta chiusa da più giorni ne apre una nuova. Da 1 a 365.</FieldDescription>
          </Field>
        </fieldset>
      </SettingsCard>

      <SettingsCard id="as-assegnazione" title="Assegnazione automatica" description="Chi prende in carico le nuove richieste di ogni categoria.">
        <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2" disabled={saving}>
          {TICKET_CATEGORIES.map((c) => (
            <Field key={c}>
              <FieldLabel htmlFor={`as-cat-${c}`}>{TICKET_CATEGORY_LABELS[c]}</FieldLabel>
              <Select
                value={s.assignment[c] ?? NONE}
                onValueChange={(v) => {
                  const next = { ...s.assignment };
                  if (v === NONE) delete next[c];
                  else next[c] = v;
                  set("assignment", next);
                }}
              >
                <SelectTrigger id={`as-cat-${c}`} className="h-11 w-full md:h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Nessuno (da assegnare)</SelectItem>
                  {users.map((u) => (
                    <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ))}
        </fieldset>
      </SettingsCard>

      <SaveBar dirty={dirty} pending={saving} onSave={onSave} onReset={() => setDraft(saved)} />

      <CannedManager items={canned} />
      <BlockManager items={blocks} />
    </div>
  );
}

// ── Canned responses ─────────────────────────────────────────────────────────────────────────

function CannedManager({ items }: { items: CannedData[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<{ id?: string; title: string; body: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const titleId = useId();
  const bodyId = useId();

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, ok?: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void (editing ? setError(r.error ?? null) : toast.error(r.error));
      if (ok) toast.success(ok);
      setEditing(null);
      setError(null);
      router.refresh();
    });
  const move = (i: number, d: -1 | 1) => {
    const ids = items.map((x) => x.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    run(() => reorderCannedAction(ids));
  };

  return (
    <SettingsCard
      id="as-pronte"
      title="Risposte pronte"
      description="Testi da inserire nelle risposte. Variabili: {{nome}}, {{codice}}, {{oggetto}}, {{link}}, {{operatore}}."
      action={<Button variant="outline" size="sm" onClick={() => { setError(null); setEditing({ title: "", body: "" }); }}>Nuova risposta</Button>}
    >
      {items.length === 0 && !editing && <p className="text-sm text-muted-foreground">Nessuna risposta pronta.</p>}
      <ul className="divide-y">
        {items.map((c, i) => (
          <li key={c.id} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{c.title}</p>
              <p className="truncate text-xs text-muted-foreground">{c.body}</p>
            </div>
            <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={`Sposta su: ${c.title}`} disabled={pending || i === 0} onClick={() => move(i, -1)}><ArrowUp aria-hidden /></Button>
            <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={`Sposta giù: ${c.title}`} disabled={pending || i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown aria-hidden /></Button>
            <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={`Modifica: ${c.title}`} onClick={() => { setError(null); setEditing(c); }}><Pencil aria-hidden /></Button>
            <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={`Elimina: ${c.title}`} disabled={pending} onClick={() => run(() => deleteCannedAction(c.id), "Risposta eliminata")}><Trash2 aria-hidden /></Button>
          </li>
        ))}
      </ul>
      {editing && (
        <form
          className="mt-4 space-y-3 rounded-xl border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => saveCannedAction(editing), "Risposta salvata");
          }}
        >
          <Field>
            <FieldLabel htmlFor={titleId}>Titolo</FieldLabel>
            <Input id={titleId} className="h-11 md:h-9" value={editing.title} maxLength={TICKET_LIMITS.cannedTitle} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor={bodyId}>Testo</FieldLabel>
            <Textarea id={bodyId} rows={6} value={editing.body} maxLength={TICKET_LIMITS.cannedBody} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
            <FieldDescription>{CANNED_VARS.map((v) => `{{${v.key}}} ${v.label.toLowerCase()}`).join(" · ")}</FieldDescription>
          </Field>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>Salva</Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Annulla</Button>
          </div>
        </form>
      )}
    </SettingsCard>
  );
}

// ── Blocked senders ──────────────────────────────────────────────────────────────────────────

function BlockManager({ items }: { items: BlockData[] }) {
  const router = useRouter();
  const [kind, setKind] = useState<TicketBlockKind>("email");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const valueId = useId();
  const noteId = useId();

  return (
    <SettingsCard id="as-bloccati" title="Mittenti bloccati" description="Le loro email non diventano richieste e il modulo le rifiuta.">
      <ul className="divide-y">
        {items.length === 0 && <li className="py-2 text-sm text-muted-foreground">Nessun mittente bloccato.</li>}
        {items.map((b) => (
          <li key={b.id} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{b.value}</p>
              <p className="truncate text-xs text-muted-foreground">{b.kind === "dominio" ? "Dominio" : "Indirizzo"}{b.note ? ` · ${b.note}` : ""}</p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="size-11 md:size-8"
              aria-label={`Sblocca ${b.value}`}
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await removeBlockAction(b.id);
                  if (!r.ok) return void toast.error(r.error);
                  router.refresh();
                })
              }
            >
              <Trash2 aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-[9rem_1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await addBlockAction({ kind, value, note });
            if (!r.ok) return void setError(r.error);
            setError(null);
            setValue("");
            setNote("");
            router.refresh();
          });
        }}
      >
        <Field>
          <FieldLabel htmlFor="as-block-kind">Tipo</FieldLabel>
          <Select value={kind} onValueChange={(v) => setKind(v as TicketBlockKind)}>
            <SelectTrigger id="as-block-kind" className="h-11 w-full md:h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="email">Indirizzo</SelectItem>
              <SelectItem value="dominio">Dominio</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor={valueId}>{kind === "email" ? "Indirizzo email" : "Dominio"}</FieldLabel>
          <Input id={valueId} className="h-11 md:h-9" value={value} placeholder={kind === "email" ? "spam@example.com" : "example.com"} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor={noteId}>Nota (facoltativa)</FieldLabel>
          <Input id={noteId} className="h-11 md:h-9" value={note} maxLength={TICKET_LIMITS.blockNote} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Button type="submit" className="h-11 md:h-9" disabled={pending || !value.trim()}>Blocca</Button>
        {error && <p role="alert" className="text-sm text-destructive sm:col-span-4">{error}</p>}
      </form>
    </SettingsCard>
  );
}

