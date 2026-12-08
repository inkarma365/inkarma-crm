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
import { useLocale, useT } from "@/i18n/client";
import { localizeZodIssue } from "@/i18n/zod";
import labels from "@/i18n/messages/labels";
import ticketsSettings from "@/i18n/messages/tickets-settings";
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
  TICKET_LIMITS,
  type TicketBlockKind,
  type TicketPriority,
  type TicketSettings,
} from "@/domain/tickets/types";

export type MailboxOption = { id: string; label: string; aiEnabled: boolean };
export type CannedData = { id: string; title: string; body: string };
export type BlockData = { id: string; kind: TicketBlockKind; value: string; note: string };

const NONE = "__nessuno";
// 0 = Sunday, shown from Monday
const DAYS = [
  { value: 1, label: "mon" },
  { value: 2, label: "tue" },
  { value: 3, label: "wed" },
  { value: 4, label: "thu" },
  { value: 5, label: "fri" },
  { value: 6, label: "sat" },
  { value: 0, label: "sun" },
] as const;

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
  const t = useT(ticketsSettings);
  const locale = useLocale();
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
    if (!parsed.success) return void toast.error(parsed.error.issues[0] ? localizeZodIssue(parsed.error.issues[0], locale) : t("toast.invalid"));
    if (parsed.data.enabled && !parsed.data.accountId) return void toast.error(t("toast.needAccount"));
    save(async () => {
      const r = await saveTicketSettingsAction(parsed.data as TicketSettings);
      if (!r.ok) return void toast.error(r.error);
      const next = toDraft(parsed.data as TicketSettings);
      setSaved(next);
      setDraft(next);
      toast.success(t("toast.saved"));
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

      <SettingsCard id="as-generale" title={t("general.title")} description={t("general.description")}>
        <fieldset className="min-w-0 space-y-5" disabled={saving}>
          <FieldLabel htmlFor="as-enabled" className="min-h-11">
            <Switch id="as-enabled" checked={s.enabled} onCheckedChange={(v) => set("enabled", v)} />
            {t("general.enabled")}
          </FieldLabel>
          <Field className="sm:max-w-md">
            <FieldLabel htmlFor="as-account">{t("general.account")}</FieldLabel>
            <Select value={s.accountId ?? NONE} onValueChange={(v) => set("accountId", v === NONE ? null : v)}>
              <SelectTrigger id="as-account" className="h-11 w-full md:h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t("general.accountNone")}</SelectItem>
                {mailboxes.map((m) => (
                  <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>{t("general.accountHint")}</FieldDescription>
            {mailbox && !mailbox.aiEnabled && <FieldDescription>{t("general.aiOff")}</FieldDescription>}
          </Field>
          <FieldLabel htmlFor="as-intake" className="min-h-11">
            <Switch id="as-intake" checked={s.emailIntake} onCheckedChange={(v) => set("emailIntake", v)} />
            {t("general.intake")}
          </FieldLabel>
          <FieldLabel htmlFor="as-ack" className="min-h-11">
            <Switch id="as-ack" checked={s.emailAck} onCheckedChange={(v) => set("emailAck", v)} />
            {t("general.ack")}
          </FieldLabel>
          <FieldLabel htmlFor="as-triage" className="min-h-11">
            <Switch id="as-triage" checked={s.aiTriage} onCheckedChange={(v) => set("aiTriage", v)} />
            {t("general.triage")}
          </FieldLabel>
          <FieldLabel htmlFor="as-draft" className="min-h-11">
            <Switch id="as-draft" checked={s.aiAutoDraft} onCheckedChange={(v) => set("aiAutoDraft", v)} />
            {t("general.autoDraft")}
          </FieldLabel>
          <FieldLabel htmlFor="as-csat" className="min-h-11">
            <Switch id="as-csat" checked={s.csat} onCheckedChange={(v) => set("csat", v)} />
            {t("general.csat")}
          </FieldLabel>
        </fieldset>
      </SettingsCard>

      <SettingsCard id="as-modulo" title={t("form.title")} action={<Button asChild variant="outline" size="sm"><Link href="/tickets" target="_blank">{t("form.open")}</Link></Button>}>
        <fieldset className="min-w-0 space-y-4" disabled={saving}>
          <Field className="sm:max-w-xs">
            <FieldLabel htmlFor="as-antibot">{t("form.antiBot")}</FieldLabel>
            <Select value={s.antiBot} onValueChange={(v) => set("antiBot", v as TicketSettings["antiBot"])}>
              <SelectTrigger id="as-antibot" className="h-11 w-full md:h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="normale">{t("form.antiBotNormal")}</SelectItem>
                <SelectItem value="alta">{t("form.antiBotHigh")}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="as-privacy">{t("form.privacy")}</FieldLabel>
            <Input id="as-privacy" className="h-11 md:h-9" value={s.privacyUrl} placeholder="https://www.example.com/privacy" onChange={(e) => set("privacyUrl", e.target.value)} />
            <FieldDescription>{t("form.privacyHint")}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="as-intro">{t("form.intro")}</FieldLabel>
            <Textarea id="as-intro" value={s.intro} maxLength={TICKET_LIMITS.intro} onChange={(e) => set("intro", e.target.value)} rows={3} />
          </Field>
        </fieldset>
      </SettingsCard>

      <SettingsCard id="as-orari" title={t("hours.title")} description={t("hours.description")}>
        <fieldset className="min-w-0 space-y-5" disabled={saving}>
          <fieldset>
            <legend className="text-sm font-medium">{t("hours.days")}</legend>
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
                      {t(`hours.day.${d.label}`)}
                    </FieldLabel>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2 sm:max-w-md">
            <Field>
              <FieldLabel htmlFor="as-start">{t("hours.from")}</FieldLabel>
              <Input id="as-start" type="time" className="h-11 md:h-9" value={s.businessHours.start} onChange={(e) => set("businessHours", { ...s.businessHours, start: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="as-end">{t("hours.to")}</FieldLabel>
              <Input id="as-end" type="time" className="h-11 md:h-9" value={s.businessHours.end} onChange={(e) => set("businessHours", { ...s.businessHours, end: e.target.value })} />
            </Field>
          </div>
          <FieldLabel htmlFor="as-holidays" className="min-h-11">
            <Switch id="as-holidays" checked={s.businessHours.holidays} onCheckedChange={(v) => set("businessHours", { ...s.businessHours, holidays: v })} />
            {t("hours.holidays")}
          </FieldLabel>

          <div className="overflow-x-auto">
            <table className="w-full min-w-96 text-sm">
              <caption className="mb-1 text-left text-sm font-medium">{t("hours.table")}</caption>
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th scope="col" className="py-1 pr-3 font-normal">{t("hours.priority")}</th>
                  <th scope="col" className="py-1 pr-3 font-normal">{t("hours.firstResponse")}</th>
                  <th scope="col" className="py-1 font-normal">{t("hours.resolution")}</th>
                </tr>
              </thead>
              <tbody>
                {([0, 1, 2, 3] as TicketPriority[]).map((p) => (
                  <tr key={p}>
                    <th scope="row" className="py-1 pr-3 text-left font-normal">{labels[locale].tickets.priority[p]}</th>
                    <td className="py-1 pr-3">
                      <Input aria-label={t("hours.firstAria", { priority: labels[locale].tickets.priority[p] })} inputMode="numeric" className="h-11 w-24 md:h-9" value={draft.first[p]} onChange={(e) => hours(draft.first, "first", p, e.target.value)} />
                    </td>
                    <td className="py-1">
                      <Input aria-label={t("hours.resolutionAria", { priority: labels[locale].tickets.priority[p] })} inputMode="numeric" className="h-11 w-24 md:h-9" value={draft.resolution[p]} onChange={(e) => hours(draft.resolution, "resolution", p, e.target.value)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <FieldLabel htmlFor="as-247" className="min-h-11">
            <Switch id="as-247" checked={s.sla.urgent24x7} onCheckedChange={(v) => set("sla", { ...s.sla, urgent24x7: v })} />
            {t("hours.urgent")}
          </FieldLabel>
        </fieldset>
      </SettingsCard>

      <SettingsCard id="as-chiusure" title={t("closures.title")}>
        <fieldset className="grid min-w-0 gap-4 sm:grid-cols-3" disabled={saving}>
          <Field>
            <FieldLabel htmlFor="as-ar">{t("closures.autoResolve")}</FieldLabel>
            <Input id="as-ar" inputMode="numeric" className="h-11 md:h-9" value={draft.autoResolveDays} onChange={(e) => setDraft((d) => ({ ...d, autoResolveDays: e.target.value }))} />
            <FieldDescription>{t("closures.autoResolveHint")}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="as-ac">{t("closures.autoClose")}</FieldLabel>
            <Input id="as-ac" inputMode="numeric" className="h-11 md:h-9" value={draft.autoCloseDays} onChange={(e) => setDraft((d) => ({ ...d, autoCloseDays: e.target.value }))} />
            <FieldDescription>{t("closures.autoCloseHint")}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="as-ro">{t("closures.reopen")}</FieldLabel>
            <Input id="as-ro" inputMode="numeric" className="h-11 md:h-9" value={draft.reopenDays} onChange={(e) => setDraft((d) => ({ ...d, reopenDays: e.target.value }))} />
            <FieldDescription>{t("closures.reopenHint")}</FieldDescription>
          </Field>
        </fieldset>
      </SettingsCard>

      <SettingsCard id="as-assegnazione" title={t("assignment.title")} description={t("assignment.description")}>
        <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2" disabled={saving}>
          {TICKET_CATEGORIES.map((c) => (
            <Field key={c}>
              <FieldLabel htmlFor={`as-cat-${c}`}>{labels[locale].tickets.category[c]}</FieldLabel>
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
                  <SelectItem value={NONE}>{t("assignment.none")}</SelectItem>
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
  const t = useT(ticketsSettings);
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
      title={t("canned.title")}
      description={t("canned.description")}
      action={<Button variant="outline" size="sm" onClick={() => { setError(null); setEditing({ title: "", body: "" }); }}>{t("canned.new")}</Button>}
    >
      {items.length === 0 && !editing && <p className="text-sm text-muted-foreground">{t("canned.empty")}</p>}
      <ul className="divide-y">
        {items.map((c, i) => (
          <li key={c.id} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{c.title}</p>
              <p className="truncate text-xs text-muted-foreground">{c.body}</p>
            </div>
            <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={t("canned.moveUp", { title: c.title })} disabled={pending || i === 0} onClick={() => move(i, -1)}><ArrowUp aria-hidden /></Button>
            <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={t("canned.moveDown", { title: c.title })} disabled={pending || i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown aria-hidden /></Button>
            <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={t("canned.edit", { title: c.title })} onClick={() => { setError(null); setEditing(c); }}><Pencil aria-hidden /></Button>
            <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={t("canned.delete", { title: c.title })} disabled={pending} onClick={() => run(() => deleteCannedAction(c.id), t("canned.deleted"))}><Trash2 aria-hidden /></Button>
          </li>
        ))}
      </ul>
      {editing && (
        <form
          className="mt-4 space-y-3 rounded-xl border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => saveCannedAction(editing), t("canned.saved"));
          }}
        >
          <Field>
            <FieldLabel htmlFor={titleId}>{t("canned.titleLabel")}</FieldLabel>
            <Input id={titleId} className="h-11 md:h-9" value={editing.title} maxLength={TICKET_LIMITS.cannedTitle} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor={bodyId}>{t("canned.bodyLabel")}</FieldLabel>
            <Textarea id={bodyId} rows={6} value={editing.body} maxLength={TICKET_LIMITS.cannedBody} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
            <FieldDescription>{CANNED_VARS.map((v) => `{{${v.key}}} ${t(`canned.vars.${v.key}`)}`).join(" · ")}</FieldDescription>
          </Field>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>{t("canned.save")}</Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(null)}>{t("canned.cancel")}</Button>
          </div>
        </form>
      )}
    </SettingsCard>
  );
}

// ── Blocked senders ──────────────────────────────────────────────────────────────────────────

function BlockManager({ items }: { items: BlockData[] }) {
  const t = useT(ticketsSettings);
  const router = useRouter();
  const [kind, setKind] = useState<TicketBlockKind>("email");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const valueId = useId();
  const noteId = useId();

  return (
    <SettingsCard id="as-bloccati" title={t("blocks.title")} description={t("blocks.description")}>
      <ul className="divide-y">
        {items.length === 0 && <li className="py-2 text-sm text-muted-foreground">{t("blocks.empty")}</li>}
        {items.map((b) => (
          <li key={b.id} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{b.value}</p>
              <p className="truncate text-xs text-muted-foreground">{b.note ? t("blocks.withNote", { kind: t(b.kind === "dominio" ? "blocks.kind.domain" : "blocks.kind.email"), note: b.note }) : t(b.kind === "dominio" ? "blocks.kind.domain" : "blocks.kind.email")}</p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="size-11 md:size-8"
              aria-label={t("blocks.unblock", { value: b.value })}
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
          <FieldLabel htmlFor="as-block-kind">{t("blocks.type")}</FieldLabel>
          <Select value={kind} onValueChange={(v) => setKind(v as TicketBlockKind)}>
            <SelectTrigger id="as-block-kind" className="h-11 w-full md:h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="email">{t("blocks.kind.email")}</SelectItem>
              <SelectItem value="dominio">{t("blocks.kind.domain")}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor={valueId}>{kind === "email" ? t("blocks.valueEmail") : t("blocks.valueDomain")}</FieldLabel>
          <Input id={valueId} className="h-11 md:h-9" value={value} placeholder={kind === "email" ? "spam@example.com" : "example.com"} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor={noteId}>{t("blocks.note")}</FieldLabel>
          <Input id={noteId} className="h-11 md:h-9" value={note} maxLength={TICKET_LIMITS.blockNote} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Button type="submit" className="h-11 md:h-9" disabled={pending || !value.trim()}>{t("blocks.add")}</Button>
        {error && <p role="alert" className="text-sm text-destructive sm:col-span-4">{error}</p>}
      </form>
    </SettingsCard>
  );
}

