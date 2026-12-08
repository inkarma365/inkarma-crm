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
  setServiceArchivedAction,
  updateCategoryAction,
  type CategoryResult,
} from "@/app/(app)/impostazioni/categorie/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CATEGORY_COLOR_LABELS, CATEGORY_COLORS, CATEGORY_LABEL_MAX, SERVICE_LABEL_MAX, categoryColorClass } from "@/domain/categories";
import { cn } from "@/lib/utils";
import type { CategoryRow, ServiceRow } from "@/server/categories";
import { SettingsCard } from "./section";

const plural = (n: number) => `${n} ${n === 1 ? "progetto" : "progetti"}`;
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

/** Settings → Categorie: categories (colour, order, archive) and, under each, its services. */
export function CategoriesEditor({ categories }: { categories: CategoryRow[] }) {
  const active = categories.filter((c) => !c.archived);
  const archived = categories.filter((c) => c.archived);
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Ogni progetto ha una o più <strong className="font-medium text-foreground">categorie</strong> (per esempio Siti web, Marketing) e,
        se serve, dei <strong className="font-medium text-foreground">servizi</strong> specifici della categoria. Una categoria o un
        servizio archiviato non si può più assegnare ai nuovi progetti, ma resta visibile su quelli che lo hanno già.
      </p>
      <NewCategory />
      <SettingsCard id="categorie" title="Categorie" description="L'ordine qui è quello in cui compaiono nei filtri e nei moduli.">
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
            Archiviate ({archived.length})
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
  const { run, pending } = useRun();
  const [label, setLabel] = useState("");
  const id = useId();
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!label.trim()) {
      toast.error("Scrivi il nome della categoria");
      return;
    }
    run(() => createCategoryAction({ label }), "Categoria creata", () => setLabel(""));
  }
  return (
    <SettingsCard id="nuova-categoria" title="Nuova categoria">
      <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="grid flex-1 gap-1.5">
          <Label htmlFor={id}>Nome della categoria</Label>
          <Input id={id} className="h-11 md:h-9" maxLength={CATEGORY_LABEL_MAX} placeholder="Per esempio «Formazione»" value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          <Plus aria-hidden />
          Aggiungi categoria
        </Button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">Il colore viene scelto in automatico: puoi cambiarlo dopo.</p>
    </SettingsCard>
  );
}

function CategoryCard({ category: c, first, last, onlyActive }: { category: CategoryRow; first: boolean; last: boolean; onlyActive: boolean }) {
  const { run, pending } = useRun();
  const cls = categoryColorClass(c.color);
  const activeServices = c.services.filter((s) => !s.archived);
  const archivedServices = c.services.filter((s) => s.archived);
  return (
    <li aria-label={`Categoria ${c.label}`} className={cn("space-y-3 rounded-xl border border-l-4 p-3 md:p-4", cls.edge)}>
      <div className="flex flex-wrap items-center gap-1">
        <span className={cn("mr-1 size-3.5 shrink-0 rounded-full", cls.dot)} aria-hidden />
        <InlineName
          value={c.label}
          max={CATEGORY_LABEL_MAX}
          noun={`la categoria ${c.label}`}
          className="text-base font-semibold"
          onSave={(label, done) => run(() => updateCategoryAction(c.id, { label }), "Categoria rinominata", done)}
        />
        <span className="ml-1 text-sm text-muted-foreground">{plural(c.jobCount)}</span>
        <span className="grow" />
        <Button variant="ghost" className={iconBtn} aria-label={`Sposta su ${c.label}`} disabled={first || pending} onClick={() => run(() => moveCategoryAction(c.id, "up"))}>
          <ArrowUp aria-hidden />
        </Button>
        <Button variant="ghost" className={iconBtn} aria-label={`Sposta giù ${c.label}`} disabled={last || pending} onClick={() => run(() => moveCategoryAction(c.id, "down"))}>
          <ArrowDown aria-hidden />
        </Button>
        <Button
          variant="ghost"
          className="h-11 md:h-8"
          disabled={onlyActive || pending}
          aria-describedby={onlyActive ? `last-${c.id}` : undefined}
          onClick={() => run(() => setCategoryArchivedAction(c.id, true), "Categoria archiviata")}
        >
          <Archive aria-hidden />
          Archivia
          <span className="sr-only"> {c.label}</span>
        </Button>
      </div>
      {onlyActive && (
        <p id={`last-${c.id}`} className="text-xs text-muted-foreground">
          È l&apos;unica categoria attiva: non si può archiviare. Creane un&apos;altra prima.
        </p>
      )}

      <ColorPicker
        name={`color-${c.id}`}
        label={`Colore di ${c.label}`}
        value={c.color}
        disabled={pending}
        onChange={(color) => run(() => updateCategoryAction(c.id, { color }))}
      />

      <div className="space-y-2 border-t pt-3">
        <h3 className="text-sm font-semibold">Servizi di {c.label}</h3>
        {activeServices.length === 0 && <p className="text-sm text-muted-foreground">Nessun servizio: i progetti di questa categoria non ne hanno bisogno.</p>}
        <ul className="space-y-1">
          {activeServices.map((s, i) => (
            <ServiceItem key={s.id} service={s} first={i === 0} last={i === activeServices.length - 1} />
          ))}
        </ul>
        <NewService categoryId={c.id} categoryLabel={c.label} />
        {archivedServices.length > 0 && (
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground [&::-webkit-details-marker]:hidden md:min-h-8">
              <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
              Servizi archiviati ({archivedServices.length})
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

function ArchivedCategory({ category: c }: { category: CategoryRow }) {
  const { run, pending } = useRun();
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-lg border p-2 pl-3">
      <span className={cn("size-3 shrink-0 rounded-full opacity-60", categoryColorClass(c.color).dot)} aria-hidden />
      <span className="font-medium text-muted-foreground">{c.label}</span>
      <span className="text-sm text-muted-foreground">{plural(c.jobCount)}</span>
      <span className="grow" />
      <Button variant="outline" className="h-11 md:h-8" disabled={pending} onClick={() => run(() => setCategoryArchivedAction(c.id, false), "Categoria ripristinata")}>
        <RotateCcw aria-hidden />
        Ripristina
        <span className="sr-only"> {c.label}</span>
      </Button>
    </li>
  );
}

function ServiceItem({ service: s, first, last, archived }: { service: ServiceRow; first?: boolean; last?: boolean; archived?: boolean }) {
  const { run, pending } = useRun();
  return (
    <li className="flex flex-wrap items-center gap-1 rounded-lg px-1 hover:bg-muted/40">
      {archived ? (
        <span className="mr-auto min-w-0 truncate py-2 text-sm text-muted-foreground">{s.label}</span>
      ) : (
        <InlineName
          value={s.label}
          max={SERVICE_LABEL_MAX}
          noun={`il servizio ${s.label}`}
          className="mr-auto text-sm"
          onSave={(label, done) => run(() => renameServiceAction(s.id, label), "Servizio rinominato", done)}
        />
      )}
      <span className="text-xs text-muted-foreground">{plural(s.jobCount)}</span>
      {!archived && (
        <>
          <Button variant="ghost" className={iconBtn} aria-label={`Sposta su ${s.label}`} disabled={first || pending} onClick={() => run(() => moveServiceAction(s.id, "up"))}>
            <ArrowUp aria-hidden />
          </Button>
          <Button variant="ghost" className={iconBtn} aria-label={`Sposta giù ${s.label}`} disabled={last || pending} onClick={() => run(() => moveServiceAction(s.id, "down"))}>
            <ArrowDown aria-hidden />
          </Button>
        </>
      )}
      <Button
        variant="ghost"
        className="h-11 md:h-8"
        disabled={pending}
        onClick={() => run(() => setServiceArchivedAction(s.id, !archived), archived ? "Servizio ripristinato" : "Servizio archiviato")}
      >
        {archived ? <RotateCcw aria-hidden /> : <Archive aria-hidden />}
        {archived ? "Ripristina" : "Archivia"}
        <span className="sr-only"> {s.label}</span>
      </Button>
    </li>
  );
}

function NewService({ categoryId, categoryLabel }: { categoryId: string; categoryLabel: string }) {
  const { run, pending } = useRun();
  const [label, setLabel] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!label.trim()) {
      toast.error("Scrivi il nome del servizio");
      return;
    }
    run(() => createServiceAction({ categoryId, label }), "Servizio aggiunto", () => {
      setLabel("");
      ref.current?.focus();
    });
  }
  return (
    <form onSubmit={submit} className="flex gap-2 pt-1">
      <Input
        ref={ref}
        className="h-11 md:h-9"
        aria-label={`Nuovo servizio di ${categoryLabel}`}
        maxLength={SERVICE_LABEL_MAX}
        placeholder="Nuovo servizio"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <Button type="submit" variant="outline" className="h-11 md:h-9" disabled={pending}>
        <Plus aria-hidden />
        Aggiungi
        <span className="sr-only"> servizio a {categoryLabel}</span>
      </Button>
    </form>
  );
}

/** Text with a pencil button; editing swaps it for an input with confirm/cancel (Enter / Escape work too). */
function InlineName({
  value,
  max,
  noun,
  className,
  onSave,
}: {
  value: string;
  max: number;
  noun: string;
  className?: string;
  onSave: (label: string, done: () => void) => void;
}) {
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
    if (!next || next === value) return close();
    onSave(next, close);
  }
  if (!editing) {
    return (
      <>
        <span className={cn("min-w-0 truncate", className)}>{value}</span>
        <Button
          ref={editBtn}
          variant="ghost"
          className={iconBtn}
          aria-label={`Rinomina ${noun}`}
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
      <Input autoFocus className="h-11 md:h-9" aria-label={`Nuovo nome per ${noun}`} maxLength={max} value={draft} onChange={(e) => setDraft(e.target.value)} />
      <Button type="submit" variant="ghost" className={iconBtn} aria-label="Conferma nome">
        <Check aria-hidden />
      </Button>
      <Button type="button" variant="ghost" className={iconBtn} aria-label="Annulla" onClick={close}>
        <X aria-hidden />
      </Button>
    </form>
  );
}

/** Palette as a radio group: native radios (arrow keys work), swatch + name, selected one ringed. */
function ColorPicker({ name, label, value, disabled, onChange }: { name: string; label: string; value: string; disabled?: boolean; onChange: (c: string) => void }) {
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-1 text-xs font-medium text-muted-foreground">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {CATEGORY_COLORS.map((k) => (
          <label key={k} className="relative cursor-pointer" title={CATEGORY_COLOR_LABELS[k]}>
            <input type="radio" name={name} value={k} checked={value === k} onChange={() => onChange(k)} className="peer sr-only" aria-label={CATEGORY_COLOR_LABELS[k]} />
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
