"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { saveLinksAction } from "@/app/(app)/impostazioni/link/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { QuickLink } from "@/domain/defaults";
import { QUICK_LINK_LIMITS, quickLinkSchema, quickLinksSchema } from "@/domain/settings-validation";
import { useLocale, useT } from "@/i18n/client";
import messages from "@/i18n/messages/settings-company";
import { localizeZodIssue } from "@/i18n/zod";
import type { Locale } from "@/i18n/locales";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

type Row = { id: string; label: string; url: string; adminOnly: boolean };
type RowErrors = { label?: string; url?: string };

const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 10);
const toRows = (links: QuickLink[]): Row[] => links.map((l) => ({ id: newId(), ...l }));
const fromRow = ({ label, url, adminOnly }: Row): QuickLink => ({ label, url, adminOnly });
/** Serialized for the unsaved-changes check (ids are not part of the data). */
const comparable = (rows: Row[]) => JSON.stringify(rows.map(fromRow));

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

/** Per-row field errors, by row id. */
function rowErrors(rows: Row[], locale: Locale): Record<string, RowErrors> {
  const out: Record<string, RowErrors> = {};
  for (const r of rows) {
    const parsed = quickLinkSchema.safeParse(fromRow(r));
    if (parsed.success) continue;
    const errs: RowErrors = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if ((key === "label" || key === "url") && !errs[key]) errs[key] = localizeZodIssue(issue, locale);
    }
    out[r.id] = errs;
  }
  return out;
}

export function LinksEditor({ initial }: { initial: QuickLink[] }) {
  const t = useT(messages);
  const locale = useLocale();
  const [saved, setSaved] = useState(() => toRows(initial));
  const [rows, setRows] = useState(saved);
  const [errors, setErrors] = useState<Record<string, RowErrors>>({});
  const [saving, save] = useTransition();
  const dirty = comparable(rows) !== comparable(saved);

  const patch = (id: string, change: Partial<Row>) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...change } : r)));
    setErrors((e) => (id in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)) : e));
  };
  function remove(id: string) {
    setRows((rs) => rs.filter((r) => r.id !== id));
    // the focused button goes away with its row: keep keyboard users in the list
    requestAnimationFrame(() => document.getElementById("links-add")?.focus());
  }
  const add = () => setRows((rs) => [...rs, { id: newId(), label: "", url: "", adminOnly: false }]);

  function onSave() {
    const found = rowErrors(rows, locale);
    if (Object.keys(found).length > 0) {
      setErrors(found);
      toast.error(t("links.checkLinks"));
      return;
    }
    const parsed = quickLinksSchema.safeParse(rows.map(fromRow));
    if (!parsed.success) {
      toast.error(parsed.error.issues[0] ? localizeZodIssue(parsed.error.issues[0], locale) : t("links.checkOne"));
      return;
    }
    save(async () => {
      const result = await saveLinksAction({ links: parsed.data });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      // keep what was typed, trimmed like the stored values
      const clean = rows.map((r, i) => ({ ...r, ...parsed.data[i] }));
      setRows(clean);
      setSaved(clean);
      setErrors({});
      toast.success(t("links.saved"));
    });
  }

  return (
    <div className="space-y-6">
      <SettingsCard
        id="links-list"
        title={t("links.title")}
        description={t("links.description")}
        action={
          <Button id="links-add" type="button" variant="outline" className="min-h-11 md:min-h-8" disabled={saving || rows.length >= QUICK_LINK_LIMITS.count} onClick={add}>
            <Plus aria-hidden /> {t("links.add")}
          </Button>
        }
      >
        <fieldset className="min-w-0 space-y-4" disabled={saving}>
          {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("links.empty")}</p>}
          <ul className="space-y-4">
            {rows.map((r, i) => {
              const e = errors[r.id] ?? {};
              const name = r.label.trim() || t("links.fallbackName", { n: i + 1 });
              return (
                <li key={r.id} aria-label={t("links.itemAria", { n: i + 1 })} className="space-y-3 rounded-xl border p-4">
                  <div className="grid gap-4 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
                    <Field data-invalid={e.label ? true : undefined}>
                      <FieldLabel htmlFor={`link-label-${r.id}`}>{t("links.name")}</FieldLabel>
                      <Input id={`link-label-${r.id}`} className="h-11 md:h-9" maxLength={QUICK_LINK_LIMITS.label} placeholder="T3" value={r.label}
                        aria-invalid={e.label ? true : undefined} aria-describedby={e.label ? `link-label-err-${r.id}` : undefined}
                        onChange={(ev) => patch(r.id, { label: ev.target.value })} />
                      {e.label && <FieldError id={`link-label-err-${r.id}`}>{e.label}</FieldError>}
                    </Field>
                    <Field data-invalid={e.url ? true : undefined}>
                      <FieldLabel htmlFor={`link-url-${r.id}`}>{t("links.url")}</FieldLabel>
                      <Input id={`link-url-${r.id}`} type="url" className="h-11 md:h-9" autoCapitalize="none" spellCheck={false} placeholder="https://…" value={r.url}
                        aria-invalid={e.url ? true : undefined} aria-describedby={e.url ? `link-url-err-${r.id}` : undefined}
                        onChange={(ev) => patch(r.id, { url: ev.target.value })} />
                      {e.url ? <FieldError id={`link-url-err-${r.id}`}>{e.url}</FieldError> : <FieldDescription>{t("links.urlHint")}</FieldDescription>}
                    </Field>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <FieldLabel htmlFor={`link-admin-${r.id}`} className="min-h-11 font-normal">
                      <Checkbox id={`link-admin-${r.id}`} checked={r.adminOnly} onCheckedChange={(v) => patch(r.id, { adminOnly: v === true })} />
                      {t("links.adminOnly")}
                    </FieldLabel>
                    <span className="grow" />
                    <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label={t("links.moveUp", { name })}
                      disabled={i === 0} onClick={() => setRows((rs) => move(rs, i, i - 1))}>
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label={t("links.moveDown", { name })}
                      disabled={i === rows.length - 1} onClick={() => setRows((rs) => move(rs, i, i + 1))}>
                      <ArrowDown aria-hidden />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label={t("links.remove", { name })} onClick={() => remove(r.id)}>
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </fieldset>
      </SettingsCard>

      <SaveBar dirty={dirty} pending={saving} onSave={onSave} onReset={() => { setRows(saved); setErrors({}); }} />
    </div>
  );
}
