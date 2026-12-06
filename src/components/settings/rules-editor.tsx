"use client";

import { ArrowDown, ArrowUp, Plus, Trash2, Users } from "lucide-react";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveRulesAction } from "@/app/(app)/impostazioni/actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Toggle } from "@/components/ui/toggle";
import { PROJECT_TYPES, WORKSPACES, type Workspace } from "@/domain/catalog";
import { URGENCY_OPTIONS, type Urgency } from "@/domain/intake";
import { matchAssignees, ruleMatches, type Rule } from "@/domain/rules";
import { cn } from "@/lib/utils";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

export type RuleUser = { id: string; name: string; active: boolean };
export type RuleRow = {
  workspace: Workspace;
  projectType: string | null;
  urgency: Urgency | null;
  userIds: string[];
  enabled: boolean;
};
type Draft = RuleRow & { key: string };

const ANY = "__any";
const WS: Workspace[] = ["web", "mkt"];
const URGENCY_PHRASE: Record<Urgency, string> = {
  standard: "con urgenza normale",
  priorita: "con urgenza alta",
  emergenza: "urgente",
};

const strip = (rs: Draft[]): RuleRow[] =>
  rs.map(({ workspace, projectType, urgency, userIds, enabled }) => ({ workspace, projectType, urgency, userIds, enabled }));
const withKeys = (rs: RuleRow[]): Draft[] => rs.map((r) => ({ ...r, key: crypto.randomUUID() }));
const typeLabel = (ws: Workspace, t: string | null) => (t ? (PROJECT_TYPES[ws].find((d) => d.key === t)?.label ?? t) : null);
const urgencyLabel = (u: Urgency | null) => (u ? URGENCY_OPTIONS.find((o) => o.key === u)!.label : null);

function toRule(d: RuleRow, i: number): Rule {
  return { id: String(i), position: i, ...d };
}

/** Settings → Regole: ordered rules per workspace, multi-user targets and a live routing preview. */
export function RulesEditor({ initial, users }: { initial: RuleRow[]; users: RuleUser[] }) {
  const [saved, setSaved] = useState(initial);
  const [rules, setRules] = useState<Draft[]>(() => withKeys(initial));
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const dirty = useMemo(() => JSON.stringify(strip(rules)) !== JSON.stringify(saved), [rules, saved]);

  function update(key: string, patch: Partial<RuleRow>) {
    setRules((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    if (patch.userIds?.length) setInvalid((s) => new Set([...s].filter((k) => k !== key)));
  }
  function add(ws: Workspace) {
    setRules((rs) => [...rs, { key: crypto.randomUUID(), workspace: ws, projectType: null, urgency: null, userIds: [], enabled: true }]);
  }
  function remove(key: string) {
    setRules((rs) => rs.filter((r) => r.key !== key));
  }
  /** Swap with the previous/next rule of the same workspace. */
  function move(key: string, dir: -1 | 1) {
    setRules((rs) => {
      const r = rs.find((x) => x.key === key)!;
      const same = rs.filter((x) => x.workspace === r.workspace);
      const i = same.indexOf(r);
      const other = same[i + dir];
      if (!other) return rs;
      const a = rs.indexOf(r);
      const b = rs.indexOf(other);
      const next = [...rs];
      [next[a], next[b]] = [next[b], next[a]];
      return next;
    });
  }

  function onSave() {
    const bad = rules.filter((r) => r.userIds.length === 0).map((r) => r.key);
    if (bad.length) {
      setInvalid(new Set(bad));
      toast.error("Scegli almeno un utente per ogni regola");
      return;
    }
    const payload = strip(rules);
    start(async () => {
      const r = await saveRulesAction(payload);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setSaved(payload);
      toast.success("Regole salvate");
    });
  }

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Alla creazione di un progetto valgono <strong className="font-medium text-foreground">tutte</strong> le regole attive che
        corrispondono: gli utenti si sommano. Se nessuna regola corrisponde, il progetto va a{" "}
        <strong className="font-medium text-foreground">tutti gli utenti attivi</strong>. Un campo su «Qualsiasi» vale per ogni valore.
      </p>
      {WS.map((ws) => {
        const list = rules.filter((r) => r.workspace === ws);
        return (
          <SettingsCard
            key={ws}
            id={`regole-${ws}`}
            title={WORKSPACES[ws].label}
            action={
              <Button variant="outline" className="h-11 md:h-8" onClick={() => add(ws)}>
                <Plus aria-hidden />
                Aggiungi regola
              </Button>
            }
          >
            <div className="space-y-3">
              {list.length === 0 && (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                  Nessuna regola: ogni nuovo progetto va a tutti gli utenti attivi.
                </p>
              )}
              {list.map((r, i) => (
                <RuleCard
                  key={r.key}
                  rule={r}
                  n={i + 1}
                  first={i === 0}
                  last={i === list.length - 1}
                  users={users}
                  invalid={invalid.has(r.key)}
                  onChange={(p) => update(r.key, p)}
                  onMove={(d) => move(r.key, d)}
                  onRemove={() => remove(r.key)}
                />
              ))}
              <RulePreview ws={ws} rules={strip(rules)} users={users} />
            </div>
          </SettingsCard>
        );
      })}
      <SaveBar dirty={dirty} pending={pending} onSave={onSave} onReset={() => {
          setRules(withKeys(saved));
          setInvalid(new Set());
        }}
      />
    </div>
  );
}

function RuleCard({
  rule,
  n,
  first,
  last,
  users,
  invalid,
  onChange,
  onMove,
  onRemove,
}: {
  rule: Draft;
  n: number;
  first: boolean;
  last: boolean;
  users: RuleUser[];
  invalid: boolean;
  onChange: (p: Partial<RuleRow>) => void;
  onMove: (d: -1 | 1) => void;
  onRemove: () => void;
}) {
  const id = `rule-${rule.key}`;
  const ws = rule.workspace;
  // deactivated users stay visible only while a rule still names them (so they can be removed)
  const shown = users.filter((u) => u.active || rule.userIds.includes(u.id));
  const names = rule.userIds.map((uid) => users.find((u) => u.id === uid)?.name).filter(Boolean);
  const when = [typeLabel(ws, rule.projectType) ?? "ogni tipo", rule.urgency ? `urgenza ${urgencyLabel(rule.urgency)!.toLowerCase()}` : "qualsiasi urgenza"].join(", ");
  return (
    <div
      role="group"
      aria-labelledby={`${id}-title`}
      className={cn("rounded-lg border p-3 md:p-4", !rule.enabled && "bg-muted/40", invalid && "border-destructive")}
    >
      <div className="flex items-center gap-1">
        <h3 id={`${id}-title`} className="mr-auto text-sm font-semibold">
          Regola {n}
        </h3>
        <Label htmlFor={`${id}-enabled`} className="mr-1 flex min-h-11 items-center gap-2 text-sm font-normal text-muted-foreground md:min-h-8">
          <Switch id={`${id}-enabled`} checked={rule.enabled} onCheckedChange={(v) => onChange({ enabled: v })} />
          {rule.enabled ? "Attiva" : "Spenta"}
        </Label>
        <Button variant="ghost" className="size-11 md:size-8" aria-label={`Sposta su regola ${n}`} disabled={first} onClick={() => onMove(-1)}>
          <ArrowUp aria-hidden />
        </Button>
        <Button variant="ghost" className="size-11 md:size-8" aria-label={`Sposta giù regola ${n}`} disabled={last} onClick={() => onMove(1)}>
          <ArrowDown aria-hidden />
        </Button>
        <Button
          variant="ghost"
          className="size-11 text-muted-foreground hover:text-destructive md:size-8"
          aria-label={`Elimina regola ${n}`}
          onClick={onRemove}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>

      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-type`}>Tipo di progetto</Label>
          <Select value={rule.projectType ?? ANY} onValueChange={(v) => onChange({ projectType: v === ANY ? null : v })}>
            <SelectTrigger id={`${id}-type`} className="h-11! w-full md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>Qualsiasi</SelectItem>
              {PROJECT_TYPES[ws].map((t) => (
                <SelectItem key={t.key} value={t.key}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-urgency`}>Urgenza</Label>
          <Select value={rule.urgency ?? ANY} onValueChange={(v) => onChange({ urgency: v === ANY ? null : (v as Urgency) })}>
            <SelectTrigger id={`${id}-urgency`} className="h-11! w-full md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>Qualsiasi</SelectItem>
              {URGENCY_OPTIONS.map((u) => (
                <SelectItem key={u.key} value={u.key}>
                  {u.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="mt-3 grid gap-1.5" role="group" aria-labelledby={`${id}-users`}>
        <span id={`${id}-users`} className="text-sm font-medium">
          Assegna a
        </span>
        <div className="flex flex-wrap gap-2">
          {shown.map((u) => {
            const on = rule.userIds.includes(u.id);
            return (
              <Toggle
                key={u.id}
                variant="outline"
                pressed={on}
                aria-label={u.name}
                className={cn(
                  "h-11 gap-1.5 rounded-full px-3 md:h-8",
                  on && "border-brand/50 bg-brand/10! text-foreground",
                  !u.active && "line-through opacity-70",
                )}
                onPressedChange={(p) => onChange({ userIds: p ? [...rule.userIds, u.id] : rule.userIds.filter((x) => x !== u.id) })}
              >
                {u.name}
                {!u.active && <span className="text-xs no-underline">(disattivato)</span>}
              </Toggle>
            );
          })}
        </div>
        {invalid && <p className="text-sm text-destructive">Scegli almeno un utente</p>}
      </div>

      <p className="mt-3 text-sm text-muted-foreground">
        {rule.enabled ? "" : "Spenta · "}Progetti {when} → {names.length ? names.join(", ") : "nessuno"}
      </p>
    </div>
  );
}

function RulePreview({ ws, rules, users }: { ws: Workspace; rules: RuleRow[]; users: RuleUser[] }) {
  const [type, setType] = useState(PROJECT_TYPES[ws][0].key);
  const [urgency, setUrgency] = useState<Urgency>("standard");
  const id = `preview-${ws}`;
  const active = users.filter((u) => u.active);
  const job = { workspace: ws, projectType: type, urgency };
  // positions follow the on-screen order of this workspace
  const own = rules.filter((r) => r.workspace === ws).map(toRule);
  const activeIds = active.map((u) => u.id);
  const matched = own.flatMap((r, i) => (ruleMatches(r, job) ? [i + 1] : []));
  const names = matchAssignees(own, job, activeIds).map((x) => users.find((u) => u.id === x)?.name ?? "?");
  // matchAssignees falls back to everybody when no matching rule names an active user
  const fallback = !own.some((r) => ruleMatches(r, job) && r.userIds.some((u) => activeIds.includes(u)));

  return (
    <div role="group" aria-labelledby={`${id}-title`} className="rounded-lg bg-muted/50 p-3 md:p-4">
      <h3 id={`${id}-title`} className="flex items-center gap-2 text-sm font-semibold">
        <Users className="size-4 text-brand" aria-hidden />
        Prova le regole
      </h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-type`}>Tipo di prova</Label>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger id={`${id}-type`} className="h-11! w-full bg-background md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROJECT_TYPES[ws].map((t) => (
                <SelectItem key={t.key} value={t.key}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-urgency`}>Urgenza di prova</Label>
          <Select value={urgency} onValueChange={(v) => setUrgency(v as Urgency)}>
            <SelectTrigger id={`${id}-urgency`} className="h-11! w-full bg-background md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {URGENCY_OPTIONS.map((u) => (
                <SelectItem key={u.key} value={u.key}>
                  {u.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <p className="mt-3 text-sm" aria-live="polite">
        Un progetto «{typeLabel(ws, type)}» {URGENCY_PHRASE[urgency]} andrebbe a:{" "}
        <strong className="font-semibold">{names.join(", ") || "nessuno"}</strong>
        <span className="block text-muted-foreground">
          {fallback
            ? "Nessuna regola corrisponde: tutti gli utenti attivi."
            : matched.length === 1
              ? `Secondo la regola ${matched[0]}.`
              : `Secondo le regole ${matched.join(", ")}.`}
        </span>
      </p>
    </div>
  );
}
