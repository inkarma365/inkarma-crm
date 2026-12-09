"use client";

import { Loader2, Pencil, RefreshCw, Unlink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { editJobAction } from "@/app/(app)/progetti/[id]/edit-actions";
import { URGENCY_ON } from "@/components/intake/field-styles";
import { CategoryServicePicker } from "@/components/intake/project-fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DESCRIPTION_MIN, TITLE_MAX, URGENCY_OPTIONS, type DomainOption } from "@/domain/intake";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import jobsEdit from "@/i18n/messages/jobs-edit";
import jobsList from "@/i18n/messages/jobs-list";
import labels from "@/i18n/messages/labels";
import type { CategoryRow } from "@/server/categories";
import type { EditableJob, JobEditPatch, LinkCandidate } from "@/server/job-edit";
import { categoryColorClass } from "@/domain/categories";

export type { EditableJob };

type Form = {
  title: string;
  categoryIds: string[];
  serviceIds: string[];
  description: string;
  urgency: EditableJob["urgency"];
  /** `YYYY-MM-DD`, "" = none. */
  deadline: string;
  domainId: string | null;
  linkedJobId: string | null;
};

const NONE = "nessuna";

const toForm = (j: EditableJob): Form => ({
  title: j.title,
  categoryIds: j.categoryIds,
  serviceIds: j.serviceIds,
  description: j.description,
  urgency: j.urgency,
  deadline: j.deadline ?? "",
  domainId: j.domainId,
  linkedJobId: j.linkedJobId,
});

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * After a stale save: the fields the user changed (form ≠ the data it started from) keep the
 * user's value, every other field takes the current value.
 */
function mergeEdits(form: Form, started: EditableJob, current: EditableJob): Form {
  const before = toForm(started);
  const now = toForm(current);
  const out = { ...now } as Record<keyof Form, unknown>;
  for (const k of Object.keys(now) as (keyof Form)[]) if (!same(form[k], before[k])) out[k] = form[k];
  return out as Form;
}

/**
 * "Modifica progetto": title, categories and services, brief, urgency, expected delivery, domain of the customer and
 * the linked project (same customer). The form is filled from the page data when the dialog opens;
 * if someone else saved meanwhile, "Aggiorna e riprova" loads the current data, keeps the user's own
 * changes and saves again. Not rendered on closed projects.
 */
export function EditJobDialog({
  job,
  candidates,
  domains,
  catalog,
}: {
  job: EditableJob;
  candidates: LinkCandidate[];
  domains: DomainOption[];
  /** Categories the picker offers: the active ones plus those the project already has. */
  catalog: CategoryRow[];
}) {
  const t = useT(jobsEdit);
  const [open, setOpen] = useState(false);
  const [gen, setGen] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setGen((g) => g + 1);
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-11 md:h-8">
          <Pencil aria-hidden />
          {t("dialog.open")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <JobForm key={gen} job={job} candidates={candidates} domains={domains} catalog={catalog} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function JobForm({
  job,
  candidates,
  domains,
  catalog,
  onDone,
}: {
  job: EditableJob;
  candidates: LinkCandidate[];
  domains: DomainOption[];
  catalog: CategoryRow[];
  onDone: () => void;
}) {
  const router = useRouter();
  const t = useT(jobsEdit);
  const tu = useT(jobsList);
  const tl = useT(labels);
  const tc = useT(common);
  // the data the form is based on (captured at opening: a background refresh must not make a stale
  // form look fresh); replaced by the current data on "Aggiorna e riprova"
  const [base, setBase] = useState<EditableJob>(job);
  const [f, setF] = useState<Form>(() => toForm(job));
  const [error, setError] = useState<string | null>(null);
  // newer data returned by a stale save
  const [fresh, setFresh] = useState<EditableJob | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));

  function patchOf(form: Form): JobEditPatch {
    return {
      title: form.title,
      categoryIds: form.categoryIds,
      serviceIds: form.serviceIds,
      description: form.description,
      urgency: form.urgency,
      deadline: form.deadline || null,
      domainId: form.domainId,
      linkedJobId: form.linkedJobId,
    };
  }

  function save(form: Form, seen: number) {
    setError(null);
    setFresh(null);
    start(async () => {
      const r = await editJobAction(job.id, patchOf(form), seen);
      if (!r.ok) {
        setError(r.error);
        if (r.current) setFresh(r.current); // stale: offer "Aggiorna e riprova"
        else router.refresh(); // e.g. closed meanwhile: the page shows the current state
        return;
      }
      toast.success(t("dialog.saved"));
      onDone(); // the action's revalidatePath already refreshes this page
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.title.trim()) {
      setError(t("validation.titleRequired"));
      document.getElementById(id("title"))?.focus();
      return;
    }
    if (f.categoryIds.length === 0) {
      setError(t("validation.categoryRequired"));
      return;
    }
    if (f.description.trim().length < DESCRIPTION_MIN) {
      setError(t("validation.briefMin", { min: DESCRIPTION_MIN }));
      document.getElementById(id("description"))?.focus();
      return;
    }
    save(f, base.updatedAt);
  }

  function retryWithCurrent() {
    if (!fresh) return;
    const merged = mergeEdits(f, base, fresh);
    setBase(fresh);
    setF(merged);
    save(merged, fresh.updatedAt);
  }

  // a domain no longer listed (removed meanwhile) still has to be shown so the select is not blank
  const domainValue = f.domainId && domains.some((d) => d.id === f.domainId) ? f.domainId : NONE;

  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{t("dialog.open")}</DialogTitle>
        <DialogDescription>{t("dialog.description")}</DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <Label htmlFor={id("title")}>{t("field.title")}</Label>
        <Input
          id={id("title")}
          value={f.title}
          onChange={(e) => set("title", e.target.value)}
          maxLength={TITLE_MAX}
          autoComplete="off"
          className="h-11 md:h-9"
          disabled={pending}
        />
      </div>

      <div className="grid gap-2">
        <CategoryServicePicker
          catalog={catalog}
          categoryIds={f.categoryIds}
          serviceIds={f.serviceIds}
          onChange={(categoryIds, serviceIds) => setF((p) => ({ ...p, categoryIds, serviceIds }))}
        />
        <p className="text-xs text-muted-foreground">{t("hint.categories")}</p>
      </div>

      <div className="grid gap-2">
        <Label htmlFor={id("description")}>{t("field.brief")}</Label>
        <Textarea
          id={id("description")}
          rows={5}
          value={f.description}
          onChange={(e) => set("description", e.target.value)}
          disabled={pending}
          maxLength={5000}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label id={id("urgency-label")}>{t("field.urgency")}</Label>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={0}
            value={f.urgency}
            onValueChange={(v) => v && set("urgency", v as Form["urgency"])}
            aria-labelledby={id("urgency-label")}
            className="w-full"
            disabled={pending}
          >
            {URGENCY_OPTIONS.map((o) => (
              <ToggleGroupItem
                key={o.key}
                value={o.key}
                className={cn("h-11 flex-1 text-muted-foreground data-[state=on]:font-semibold md:h-9", URGENCY_ON[o.key], "data-[state=on]:text-foreground")}
              >
                {tu(`urgency.${o.key}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={id("deadline")}>{t("field.deadline")}</Label>
          <Input
            id={id("deadline")}
            type="date"
            value={f.deadline}
            onChange={(e) => set("deadline", e.target.value)}
            className="h-11 md:h-9"
            disabled={pending}
          />
        </div>
      </div>
      <p className="-mt-3 text-xs text-muted-foreground">{t("hint.urgency")}</p>

      {domains.length > 0 && (
        <div className="grid gap-2">
          <Label htmlFor={id("domain")}>{t("field.domain")}</Label>
          <Select value={domainValue} onValueChange={(v) => set("domainId", v === NONE ? null : v)} disabled={pending}>
            <SelectTrigger id={id("domain")} className="h-11! w-full md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t("field.noDomain")}</SelectItem>
              {domains.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="grid gap-2">
        <Label id={id("link-label")}>{t("field.linked")}</Label>
        {candidates.length === 0 && !f.linkedJobId ? (
          <p className="text-sm text-muted-foreground">{t("field.noCandidates")}</p>
        ) : (
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={0}
            orientation="vertical"
            value={f.linkedJobId ?? NONE}
            onValueChange={(v) => v && set("linkedJobId", v === NONE ? null : v)}
            aria-labelledby={id("link-label")}
            className="w-full flex-col items-stretch"
            disabled={pending}
          >
            <ToggleGroupItem value={NONE} className="h-11 justify-start gap-2 px-3 text-muted-foreground data-[state=on]:bg-muted data-[state=on]:text-foreground md:h-9">
              <Unlink aria-hidden />
              {tc("none")}
            </ToggleGroupItem>
            {candidates.map((c) => (
              <ToggleGroupItem key={c.id} value={c.id} className="h-11 justify-start gap-2 px-3 data-[state=on]:bg-muted data-[state=on]:font-semibold md:h-9">
                <span className={cn("size-2 shrink-0 rounded-full", categoryColorClass(c.categories[0]?.color ?? "grigio").dot)} aria-hidden />
                <span className="font-mono">{c.code}</span>
                <span className="truncate text-xs font-normal text-muted-foreground">{c.title} · {tl(`status.${c.status}`)}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </div>

      {error && (
        <div role="alert" className="grid gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
          <p className="text-destructive">{fresh ? t("stale.message") : error}</p>
          {fresh && (
            <>
              <p className="text-muted-foreground">{t("stale.hint")}</p>
              <Button type="button" variant="outline" className="h-11 justify-self-start md:h-9" onClick={retryWithCurrent} disabled={pending}>
                <RefreshCw aria-hidden />
                {t("stale.retry")}
              </Button>
            </>
          )}
        </div>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
            {tc("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-9" disabled={pending || !!fresh}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {t("dialog.save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
