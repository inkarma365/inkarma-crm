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
import { URGENCY_OPTIONS, type Urgency } from "@/domain/intake";
import { categoryColorClass } from "@/domain/categories";
import { matchAssignees, ruleMatches, type Rule } from "@/domain/rules";
import { useLocale, useT } from "@/i18n/client";
import intake from "@/i18n/messages/customers-intake";
import messages from "@/i18n/messages/settings-rules";
import { cn } from "@/lib/utils";
import { displayName, type CategoryRowHr } from "./category-names";
import { Rich } from "./rich";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

export type RuleUser = { id: string; name: string; active: boolean };
export type RuleRow = {
  categoryId: string | null;
  serviceId: string | null;
  urgency: Urgency | null;
  userIds: string[];
  enabled: boolean;
};
type Draft = RuleRow & { key: string };

const ANY = "__any";
const URGENCY_PHRASE = {
  standard: "preview.urgencyStandard",
  priorita: "preview.urgencyPriorita",
  emergenza: "preview.urgencyEmergenza",
} as const satisfies Record<Urgency, string>;

const strip = (rs: Draft[]): RuleRow[] =>
  rs.map(({ categoryId, serviceId, urgency, userIds, enabled }) => ({ categoryId, serviceId, urgency, userIds, enabled }));
const withKeys = (rs: RuleRow[]): Draft[] => rs.map((r) => ({ ...r, key: crypto.randomUUID() }));
/** Category and service names in the viewer's language (Croatian name when set). */
function useCatalogNames(catalog: CategoryRowHr[]) {
  const locale = useLocale();
  return {
    category: (id: string | null) => {
      const c = id ? catalog.find((x) => x.id === id) : undefined;
      return id ? (c ? displayName(c, locale) : id) : null;
    },
    service: (id: string | null) => {
      const s = id ? catalog.flatMap((x) => x.services).find((x) => x.id === id) : undefined;
      return id ? (s ? displayName(s, locale) : id) : null;
    },
  };
}

function toRule(d: RuleRow, i: number): Rule {
  return { id: String(i), position: i, ...d };
}

/** Settings → Regole: one ordered list of rules (category + optional service), multi-user targets and a live routing preview. */
export function RulesEditor({ initial, users, catalog }: { initial: RuleRow[]; users: RuleUser[]; /** All categories (archived included: a rule may still name one). */ catalog: CategoryRowHr[] }) {
  const t = useT(messages);
  const [saved, setSaved] = useState(initial);
  const [rules, setRules] = useState<Draft[]>(() => withKeys(initial));
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const dirty = useMemo(() => JSON.stringify(strip(rules)) !== JSON.stringify(saved), [rules, saved]);

  function update(key: string, patch: Partial<RuleRow>) {
    setRules((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    if (patch.userIds?.length) setInvalid((s) => new Set([...s].filter((k) => k !== key)));
  }
  function add() {
    setRules((rs) => [...rs, { key: crypto.randomUUID(), categoryId: null, serviceId: null, urgency: null, userIds: [], enabled: true }]);
  }
  function remove(key: string) {
    setRules((rs) => rs.filter((r) => r.key !== key));
  }
  /** Swap with the previous/next rule. */
  function move(key: string, dir: -1 | 1) {
    setRules((rs) => {
      const a = rs.findIndex((x) => x.key === key);
      const b = a + dir;
      if (b < 0 || b >= rs.length) return rs;
      const next = [...rs];
      [next[a], next[b]] = [next[b], next[a]];
      return next;
    });
  }

  function onSave() {
    const bad = rules.filter((r) => r.userIds.length === 0).map((r) => r.key);
    if (bad.length) {
      setInvalid(new Set(bad));
      toast.error(t("needOneToast"));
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
      toast.success(t("saved"));
    });
  }

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        <Rich text={t("intro")} />
      </p>
      <SettingsCard
        id="regole"
        title={t("title")}
        action={
          <Button variant="outline" className="h-11 md:h-8" onClick={add}>
            <Plus aria-hidden />
            {t("add")}
          </Button>
        }
      >
        <div className="space-y-3">
          {rules.length === 0 && (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t("empty")}</p>
          )}
          {rules.map((r, i) => (
            <RuleCard
              key={r.key}
              rule={r}
              n={i + 1}
              first={i === 0}
              last={i === rules.length - 1}
              users={users}
              catalog={catalog}
              invalid={invalid.has(r.key)}
              onChange={(p) => update(r.key, p)}
              onMove={(d) => move(r.key, d)}
              onRemove={() => remove(r.key)}
            />
          ))}
          <RulePreview rules={strip(rules)} users={users} catalog={catalog} />
        </div>
      </SettingsCard>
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
  catalog,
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
  catalog: CategoryRowHr[];
  invalid: boolean;
  onChange: (p: Partial<RuleRow>) => void;
  onMove: (d: -1 | 1) => void;
  onRemove: () => void;
}) {
  const t = useT(messages);
  const tu = useT(intake);
  const names = useCatalogNames(catalog);
  const locale = useLocale();
  const id = `rule-${rule.key}`;
  const services = catalog.find((c) => c.id === rule.categoryId)?.services ?? [];
  // deactivated users stay visible only while a rule still names them (so they can be removed)
  const shown = users.filter((u) => u.active || rule.userIds.includes(u.id));
  const userNames = rule.userIds.map((uid) => users.find((u) => u.id === uid)?.name).filter(Boolean);
  const category = catalog.find((c) => c.id === rule.categoryId);
  const dot = category ? categoryColorClass(category.color).dot : null;
  const urgencyText = rule.urgency
    ? t("rule.urgencyLevel", { level: tu(`urgency.${rule.urgency}`).toLocaleLowerCase(locale) })
    : t("rule.urgencyAny");
  const what = category
    ? rule.serviceId
      ? t("rule.whatCategoryService", { category: names.category(category.id)!, service: names.service(rule.serviceId)! })
      : t("rule.whatCategory", { category: names.category(category.id)! })
    : t("rule.whatAny");
  const when = t("rule.when", { what, urgency: urgencyText });
  return (
    <div
      role="group"
      aria-labelledby={`${id}-title`}
      className={cn("rounded-lg border p-3 md:p-4", !rule.enabled && "bg-muted/40", invalid && "border-destructive")}
    >
      <div className="flex items-center gap-1">
        <h3 id={`${id}-title`} className="mr-auto text-sm font-semibold">
          {dot && <span className={cn("mr-2 inline-block size-2.5 rounded-full align-baseline", dot)} aria-hidden />}
          {t("rule.title", { n })}
        </h3>
        <Label htmlFor={`${id}-enabled`} className="mr-1 flex min-h-11 items-center gap-2 text-sm font-normal text-muted-foreground md:min-h-8">
          <Switch id={`${id}-enabled`} checked={rule.enabled} onCheckedChange={(v) => onChange({ enabled: v })} />
          {rule.enabled ? t("rule.on") : t("rule.off")}
        </Label>
        <Button variant="ghost" className="size-11 md:size-8" aria-label={t("rule.moveUp", { n })} disabled={first} onClick={() => onMove(-1)}>
          <ArrowUp aria-hidden />
        </Button>
        <Button variant="ghost" className="size-11 md:size-8" aria-label={t("rule.moveDown", { n })} disabled={last} onClick={() => onMove(1)}>
          <ArrowDown aria-hidden />
        </Button>
        <Button
          variant="ghost"
          className="size-11 text-muted-foreground hover:text-destructive md:size-8"
          aria-label={t("rule.remove", { n })}
          onClick={onRemove}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>

      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-category`}>{t("rule.category")}</Label>
          <Select value={rule.categoryId ?? ANY} onValueChange={(v) => onChange({ categoryId: v === ANY ? null : v, serviceId: null })}>
            <SelectTrigger id={`${id}-category`} className="h-11! w-full md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t("rule.any")}</SelectItem>
              {catalog.filter((c) => !c.archived || c.id === rule.categoryId).map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  <span className={cn("size-2.5 shrink-0 rounded-full", categoryColorClass(c.color).dot)} aria-hidden />
                  {names.category(c.id)}
                  {c.archived ? t("rule.archivedCategory") : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {rule.categoryId && services.length > 0 && (
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-service`}>{t("rule.service")}</Label>
            <Select value={rule.serviceId ?? ANY} onValueChange={(v) => onChange({ serviceId: v === ANY ? null : v })}>
              <SelectTrigger id={`${id}-service`} className="h-11! w-full md:h-9!">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>{t("rule.any")}</SelectItem>
                {services.filter((s) => !s.archived || s.id === rule.serviceId).map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {names.service(s.id)}
                    {s.archived ? t("rule.archivedService") : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-urgency`}>{t("rule.urgency")}</Label>
          <Select value={rule.urgency ?? ANY} onValueChange={(v) => onChange({ urgency: v === ANY ? null : (v as Urgency) })}>
            <SelectTrigger id={`${id}-urgency`} className="h-11! w-full md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t("rule.any")}</SelectItem>
              {URGENCY_OPTIONS.map((u) => (
                <SelectItem key={u.key} value={u.key}>
                  {tu(`urgency.${u.key}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="mt-3 grid gap-1.5" role="group" aria-labelledby={`${id}-users`}>
        <span id={`${id}-users`} className="text-sm font-medium">
          {t("rule.assignTo")}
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
                {!u.active && <span className="text-xs no-underline">{t("rule.deactivated")}</span>}
              </Toggle>
            );
          })}
        </div>
        {invalid && <p className="text-sm text-destructive">{t("rule.needOne")}</p>}
      </div>

      <p className="mt-3 text-sm text-muted-foreground">
        {t(rule.enabled ? "rule.summary" : "rule.summaryOff", { when, names: userNames.length ? userNames.join(", ") : t("rule.nobody") })}
      </p>
    </div>
  );
}

function RulePreview({ rules, users, catalog }: { rules: RuleRow[]; users: RuleUser[]; catalog: CategoryRowHr[] }) {
  const t = useT(messages);
  const tu = useT(intake);
  const catalogNames = useCatalogNames(catalog);
  const first = catalog.find((c) => !c.archived) ?? catalog[0];
  const [categoryId, setCategoryId] = useState(first?.id ?? "");
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [urgency, setUrgency] = useState<Urgency>("standard");
  const id = "preview";
  const services = (catalog.find((c) => c.id === categoryId)?.services ?? []).filter((s) => !s.archived);
  const active = users.filter((u) => u.active);
  const job = { categoryIds: categoryId ? [categoryId] : [], serviceIds: serviceId ? [serviceId] : [], urgency };
  // positions follow the on-screen order
  const own = rules.map(toRule);
  const activeIds = active.map((u) => u.id);
  const matched = own.flatMap((r, i) => (ruleMatches(r, job) ? [i + 1] : []));
  const assigned = matchAssignees(own, job, activeIds).map((x) => users.find((u) => u.id === x)?.name ?? "?");
  // matchAssignees falls back to everybody when no matching rule names an active user
  const categoryName = catalogNames.category(categoryId) ?? t("preview.noCategory");
  const target = serviceId ? t("preview.target", { category: categoryName, service: catalogNames.service(serviceId)! }) : categoryName;
  const fallback = !own.some((r) => ruleMatches(r, job) && r.userIds.some((u) => activeIds.includes(u)));

  return (
    <div role="group" aria-labelledby={`${id}-title`} className="rounded-lg bg-muted/50 p-3 md:p-4">
      <h3 id={`${id}-title`} className="flex items-center gap-2 text-sm font-semibold">
        <Users className="size-4 text-brand" aria-hidden />
        {t("preview.title")}
      </h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-type`}>{t("preview.category")}</Label>
          <Select value={categoryId} onValueChange={(v) => { setCategoryId(v); setServiceId(null); }}>
            <SelectTrigger id={`${id}-type`} className="h-11! w-full bg-background md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {catalog.filter((c) => !c.archived).map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  <span className={cn("size-2.5 shrink-0 rounded-full", categoryColorClass(c.color).dot)} aria-hidden />
                  {catalogNames.category(c.id)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {services.length > 0 && (
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-service`}>{t("preview.service")}</Label>
            <Select value={serviceId ?? ANY} onValueChange={(v) => setServiceId(v === ANY ? null : v)}>
              <SelectTrigger id={`${id}-service`} className="h-11! w-full bg-background md:h-9!">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>{t("preview.none")}</SelectItem>
                {services.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {catalogNames.service(s.id)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-urgency`}>{t("preview.urgency")}</Label>
          <Select value={urgency} onValueChange={(v) => setUrgency(v as Urgency)}>
            <SelectTrigger id={`${id}-urgency`} className="h-11! w-full bg-background md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {URGENCY_OPTIONS.map((u) => (
                <SelectItem key={u.key} value={u.key}>
                  {tu(`urgency.${u.key}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <p className="mt-3 text-sm" aria-live="polite">
        {t("preview.sentence", { target, urgency: t(URGENCY_PHRASE[urgency]) })}{" "}
        <strong className="font-semibold">{assigned.join(", ") || t("rule.nobody")}</strong>
        <span className="block text-muted-foreground">
          {fallback
            ? t("preview.fallback")
            : matched.length === 1
              ? t("preview.matchedOne", { n: matched[0] })
              : t("preview.matchedMany", { list: matched.join(", ") })}
        </span>
      </p>
    </div>
  );
}
