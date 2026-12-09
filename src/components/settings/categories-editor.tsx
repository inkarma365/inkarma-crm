"use client";

import { Archive, ArrowDown, ArrowUp, Check, ChevronDown, Pencil, Plus, RotateCcw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { toast } from "sonner";
import {
  createCategoryAction,
  createServiceAction,
  moveCategoryAction,
  moveServiceAction,
  renameServiceAction,
  setCategoryArchivedAction,
  setCategoryLabelHrAction,
  setServiceArchivedAction,
  setServiceLabelHrAction,
  updateCategoryAction,
  type CategoryResult,
} from "@/app/(app)/impostazioni/categorie/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CATEGORY_COLORS, CATEGORY_LABEL_MAX, SERVICE_LABEL_MAX, categoryColorClass } from "@/domain/categories";
import { useLocale, useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import labels from "@/i18n/messages/labels";
import messages from "@/i18n/messages/settings-categories";
import { cn } from "@/lib/utils";
import { displayName, type CategoryRowHr, type ServiceRowHr } from "./category-names";
import { Rich } from "./rich";
import { SettingsCard } from "./section";

const iconBtn = "size-11 md:size-8";

/** Runs a server action, shows its error as a toast, refreshes the page data on success. */
function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  function run(action: () => Promise<CategoryResult>, success?: string, after?: () => void) {
    start(async () => {
      const r = await action();
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      if (success) toast.success(success);
      after?.();
      router.refresh();
    });
  }
  return { run, pending };
}

/** Name of a category or service in the viewer's language. */
function useDisplayName() {
  const locale = useLocale();
  return (x: { label: string; labelHr: string | null }) => displayName(x, locale);
}

/** Settings → Categorie: categories (colour, order, archive) and, under each, its services. */
export function CategoriesEditor({ categories }: { categories: CategoryRowHr[] }) {
  const t = useT(messages);
  const active = categories.filter((c) => !c.archived);
  const archived = categories.filter((c) => c.archived);
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        <Rich text={t("intro")} />
      </p>
      <NewCategory />
      <SettingsCard id="categorie" title={t("list.title")} description={t("list.description")}>
        <ul className="space-y-3">
          {active.map((c, i) => (
            <CategoryCard key={c.id} category={c} first={i === 0} last={i === active.length - 1} onlyActive={active.length === 1} />
          ))}
        </ul>
      </SettingsCard>
      {archived.length > 0 && (
        <details className="group rounded-xl border bg-card">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
            {t("list.archived", { count: archived.length })}
          </summary>
          <ul className="space-y-2 border-t p-3">
            {archived.map((c) => (
              <ArchivedCategory key={c.id} category={c} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function NewCategory() {
  const t = useT(messages);
  const { run, pending } = useRun();
  const [label, setLabel] = useState("");
  const id = useId();
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!label.trim()) {
      toast.error(t("create.nameRequired"));
      return;
    }
    run(() => createCategoryAction({ label }), t("create.created"), () => setLabel(""));
  }
  return (
    <SettingsCard id="nuova-categoria" title={t("create.title")}>
      <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="grid flex-1 gap-1.5">
          <Label htmlFor={id}>{t("create.nameLabel")}</Label>
          <Input id={id} className="h-11 md:h-9" maxLength={CATEGORY_LABEL_MAX} placeholder={t("create.placeholder")} value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          <Plus aria-hidden />
          {t("create.add")}
        </Button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">{t("create.colorHint")}</p>
    </SettingsCard>
  );
}

function CategoryCard({ category: c, first, last, onlyActive }: { category: CategoryRowHr; first: boolean; last: boolean; onlyActive: boolean }) {
  const t = useT(messages);
  const display = useDisplayName();
  const name = display(c);
  const { run, pending } = useRun();
  const cls = categoryColorClass(c.color);
  const activeServices = c.services.filter((s) => !s.archived);
  const archivedServices = c.services.filter((s) => s.archived);
  return (
    <li aria-label={t("category.aria", { name })} className={cn("space-y-3 rounded-xl border border-l-4 p-3 md:p-4", cls.edge)}>
      <div className="flex flex-wrap items-center gap-1">
        <span className={cn("mr-1 size-3.5 shrink-0 rounded-full", cls.dot)} aria-hidden />
        <InlineName
          value={c.label}
          display={name}
          max={CATEGORY_LABEL_MAX}
          noun={t("category.noun", { name })}
          className="text-base font-semibold"
          onSave={(label, done) => run(() => updateCategoryAction(c.id, { label }), t("category.renamed"), done)}
        />
        <span className="ml-1 text-sm text-muted-foreground">{t.plural("projects", c.jobCount)}</span>
        <span className="grow" />
        <Button variant="ghost" className={iconBtn} aria-label={t("category.moveUp", { name })} disabled={first || pending} onClick={() => run(() => moveCategoryAction(c.id, "up"))}>
          <ArrowUp aria-hidden />
        </Button>
        <Button variant="ghost" className={iconBtn} aria-label={t("category.moveDown", { name })} disabled={last || pending} onClick={() => run(() => moveCategoryAction(c.id, "down"))}>
          <ArrowDown aria-hidden />
        </Button>
        <Button
          variant="ghost"
          className="h-11 md:h-8"
          disabled={onlyActive || pending}
          aria-describedby={onlyActive ? `last-${c.id}` : undefined}
          onClick={() => run(() => setCategoryArchivedAction(c.id, true), t("category.archivedToast"))}
        >
          <Archive aria-hidden />
          {t("category.archive")}
          <span className="sr-only"> {name}</span>
        </Button>
      </div>
      <HrName
        value={c.labelHr}
        name={name}
        max={CATEGORY_LABEL_MAX}
        onSave={(labelHr, done) => run(() => setCategoryLabelHrAction(c.id, labelHr), t("hrName.saved"), done)}
      />
      {onlyActive && (
        <p id={`last-${c.id}`} className="text-xs text-muted-foreground">
          {t("category.onlyActive")}
        </p>
      )}

      <ColorPicker
        name={`color-${c.id}`}
        label={t("category.colorOf", { name })}
        value={c.color}
        disabled={pending}
        onChange={(color) => run(() => updateCategoryAction(c.id, { color }))}
      />

      <div className="space-y-2 border-t pt-3">
        <h3 className="text-sm font-semibold">{t("category.services", { name })}</h3>
        {activeServices.length === 0 && <p className="text-sm text-muted-foreground">{t("category.noServices")}</p>}
        <ul className="space-y-1">
          {activeServices.map((s, i) => (
            <ServiceItem key={s.id} service={s} first={i === 0} last={i === activeServices.length - 1} />
          ))}
        </ul>
        <NewService categoryId={c.id} categoryLabel={name} />
        {archivedServices.length > 0 && (
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground [&::-webkit-details-marker]:hidden md:min-h-8">
              <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
              {t("category.archivedServices", { count: archivedServices.length })}
            </summary>
            <ul className="space-y-1">
              {archivedServices.map((s) => (
                <ServiceItem key={s.id} service={s} archived />
              ))}
            </ul>
          </details>
        )}
      </div>
    </li>
  );
}

function ArchivedCategory({ category: c }: { category: CategoryRowHr }) {
  const t = useT(messages);
  const name = useDisplayName()(c);
  const { run, pending } = useRun();
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-lg border p-2 pl-3">
      <span className={cn("size-3 shrink-0 rounded-full opacity-60", categoryColorClass(c.color).dot)} aria-hidden />
      <span className="font-medium text-muted-foreground">{name}</span>
      <span className="text-sm text-muted-foreground">{t.plural("projects", c.jobCount)}</span>
      <span className="grow" />
      <Button variant="outline" className="h-11 md:h-8" disabled={pending} onClick={() => run(() => setCategoryArchivedAction(c.id, false), t("category.restoredToast"))}>
        <RotateCcw aria-hidden />
        {t("category.restore")}
        <span className="sr-only"> {name}</span>
      </Button>
    </li>
  );
}

function ServiceItem({ service: s, first, last, archived }: { service: ServiceRowHr; first?: boolean; last?: boolean; archived?: boolean }) {
  const t = useT(messages);
  const name = useDisplayName()(s);
  const { run, pending } = useRun();
  return (
    <li className="flex flex-wrap items-center gap-1 rounded-lg px-1 hover:bg-muted/40">
      {archived ? (
        <span className="mr-auto min-w-0 truncate py-2 text-sm text-muted-foreground">{name}</span>
      ) : (
        <InlineName
          value={s.label}
          display={name}
          max={SERVICE_LABEL_MAX}
          noun={t("service.noun", { name })}
          className="mr-auto text-sm"
          onSave={(label, done) => run(() => renameServiceAction(s.id, label), t("service.renamed"), done)}
        />
      )}
      <span className="text-xs text-muted-foreground">{t.plural("projects", s.jobCount)}</span>
      {!archived && (
        <>
          <Button variant="ghost" className={iconBtn} aria-label={t("category.moveUp", { name })} disabled={first || pending} onClick={() => run(() => moveServiceAction(s.id, "up"))}>
            <ArrowUp aria-hidden />
          </Button>
          <Button variant="ghost" className={iconBtn} aria-label={t("category.moveDown", { name })} disabled={last || pending} onClick={() => run(() => moveServiceAction(s.id, "down"))}>
            <ArrowDown aria-hidden />
          </Button>
        </>
      )}
      <Button
        variant="ghost"
        className="h-11 md:h-8"
        disabled={pending}
        onClick={() => run(() => setServiceArchivedAction(s.id, !archived), archived ? t("service.restoredToast") : t("service.archivedToast"))}
      >
        {archived ? <RotateCcw aria-hidden /> : <Archive aria-hidden />}
        {archived ? t("category.restore") : t("category.archive")}
        <span className="sr-only"> {name}</span>
      </Button>
      {!archived && (
        <div className="basis-full pb-1 pl-1">
          <HrName
            value={s.labelHr}
            name={name}
            max={SERVICE_LABEL_MAX}
            small
            onSave={(labelHr, done) => run(() => setServiceLabelHrAction(s.id, labelHr), t("hrName.saved"), done)}
          />
        </div>
      )}
    </li>
  );
}

function NewService({ categoryId, categoryLabel }: { categoryId: string; categoryLabel: string }) {
  const t = useT(messages);
  const { run, pending } = useRun();
  const [label, setLabel] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!label.trim()) {
      toast.error(t("service.nameRequired"));
      return;
    }
    run(() => createServiceAction({ categoryId, label }), t("service.added"), () => {
      setLabel("");
      ref.current?.focus();
    });
  }
  return (
    <form onSubmit={submit} className="flex gap-2 pt-1">
      <Input
        ref={ref}
        className="h-11 md:h-9"
        aria-label={t("service.newAria", { category: categoryLabel })}
        maxLength={SERVICE_LABEL_MAX}
        placeholder={t("service.newPlaceholder")}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <Button type="submit" variant="outline" className="h-11 md:h-9" disabled={pending}>
        <Plus aria-hidden />
        {t("service.add")}
        <span className="sr-only">{t("service.addTo", { category: categoryLabel })}</span>
      </Button>
    </form>
  );
}

/** Text with a pencil button; editing swaps it for an input with confirm/cancel (Enter / Escape work too). */
function InlineName({
  value,
  display,
  max,
  noun,
  className,
  onSave,
  allowEmpty,
  placeholder,
  renameLabel,
  inputLabel,
}: {
  value: string;
  /** What is shown while not editing (default: `value`). */
  display?: string;
  max: number;
  noun: string;
  className?: string;
  onSave: (label: string, done: () => void) => void;
  /** An empty text is saved too (clears the value). */
  allowEmpty?: boolean;
  placeholder?: string;
  renameLabel?: string;
  inputLabel?: string;
}) {
  const t = useT(messages);
  const tc = useT(common);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const editBtn = useRef<HTMLButtonElement>(null);
  const close = () => {
    setEditing(false);
    requestAnimationFrame(() => editBtn.current?.focus());
  };
  function submit(e: FormEvent) {
    e.preventDefault();
    const next = draft.trim();
    if (next === value || (!next && !allowEmpty)) return close();
    onSave(next, close);
  }
  if (!editing) {
    return (
      <>
        <span className={cn("min-w-0 truncate", className)}>{display ?? value}</span>
        <Button
          ref={editBtn}
          variant="ghost"
          className={iconBtn}
          aria-label={renameLabel ?? t("inline.rename", { noun })}
          onClick={() => {
            setDraft(value);
            setEditing(true);
          }}
        >
          <Pencil aria-hidden />
        </Button>
      </>
    );
  }
  return (
    // phones: a whole row of the (flex-wrap) parent, otherwise flex-1 + min-w-0 squeezes the field to nothing
    <form onSubmit={submit} className="flex min-w-full flex-1 items-center gap-1 md:min-w-0" onKeyDown={(e) => e.key === "Escape" && close()}>
      <Input
        autoFocus
        className="h-11 md:h-9"
        aria-label={inputLabel ?? t("inline.newName", { noun })}
        maxLength={max}
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <Button type="submit" variant="ghost" className={iconBtn} aria-label={t("inline.confirm")}>
        <Check aria-hidden />
      </Button>
      <Button type="button" variant="ghost" className={iconBtn} aria-label={tc("cancel")} onClick={close}>
        <X aria-hidden />
      </Button>
    </form>
  );
}

/** «Nome in croato» of a category or service: shown to everyone, empty = the Italian name is used. */
function HrName({
  value,
  name,
  max,
  small,
  onSave,
}: {
  value: string | null;
  name: string;
  max: number;
  small?: boolean;
  onSave: (labelHr: string, done: () => void) => void;
}) {
  const t = useT(messages);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 text-sm" title={t("hrName.help")}>
      <span className="text-xs font-medium text-muted-foreground">{t("hrName.label")}:</span>
      <InlineName
        value={value ?? ""}
        display={value ?? t("hrName.notSet")}
        max={max}
        noun={name}
        className={cn(small ? "text-xs" : "text-sm", !value && "text-muted-foreground italic")}
        allowEmpty
        renameLabel={t("hrName.edit", { name })}
        inputLabel={t("hrName.input", { name })}
        onSave={onSave}
      />
    </div>
  );
}

/** Palette as a radio group: native radios (arrow keys work), swatch + name, selected one ringed. */
function ColorPicker({ name, label, value, disabled, onChange }: { name: string; label: string; value: string; disabled?: boolean; onChange: (c: string) => void }) {
  const tl = useT(labels);
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-1 text-xs font-medium text-muted-foreground">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {CATEGORY_COLORS.map((k) => (
          <label key={k} className="relative cursor-pointer" title={tl(`color.${k}`)}>
            <input type="radio" name={name} value={k} checked={value === k} onChange={() => onChange(k)} className="peer sr-only" aria-label={tl(`color.${k}`)} />
            <span
              className={cn(
                "flex size-11 items-center justify-center rounded-full border-2 border-transparent md:size-8",
                "peer-checked:border-foreground peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50 peer-disabled:opacity-50",
              )}
              aria-hidden
            >
              <span className={cn("flex size-6 items-center justify-center rounded-full md:size-5", categoryColorClass(k).dot)}>
                {value === k && <Check className="size-3.5 text-white" />}
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
