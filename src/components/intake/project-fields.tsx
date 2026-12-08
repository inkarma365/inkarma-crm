"use client";

import { Check, ChevronsUpDown, Link2 } from "lucide-react";
import { useEffect, useState } from "react";
import { customerDomainsAction, linkableJobsAction } from "@/app/(app)/progetti/nuovo/actions";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { categoryColorClass } from "@/domain/categories";
import type { CategoryRow } from "@/server/categories";
import type { DomainOption, LinkableJob } from "@/domain/intake";
import { STATUS_LABELS, type Status } from "@/domain/status";
import { useFormat, useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import customersPickers from "@/i18n/messages/customers-pickers";
import labels from "@/i18n/messages/labels";
import { cn } from "@/lib/utils";

/**
 * Categories (at least one) as toggle chips, then for each selected category its optional
 * services. Deselecting a category drops its services.
 */
export function CategoryServicePicker({
  catalog,
  categoryIds,
  serviceIds,
  onChange,
  error,
}: {
  catalog: CategoryRow[];
  categoryIds: string[];
  serviceIds: string[];
  onChange: (categoryIds: string[], serviceIds: string[]) => void;
  error?: string;
}) {
  const t = useT(customersPickers);
  const toggleCategory = (c: CategoryRow) => {
    if (categoryIds.includes(c.id)) {
      const own = new Set(c.services.map((s) => s.id));
      onChange(
        categoryIds.filter((x) => x !== c.id),
        serviceIds.filter((x) => !own.has(x)),
      );
    } else onChange([...categoryIds, c.id], serviceIds);
  };
  const toggleService = (id: string) =>
    onChange(categoryIds, serviceIds.includes(id) ? serviceIds.filter((x) => x !== id) : [...serviceIds, id]);
  const chip = "inline-flex h-11 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors hover:bg-muted md:h-9";
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel id="project-category-label">{t("project.categories")}</FieldLabel>
      <div role="group" aria-labelledby="project-category-label" className="flex flex-wrap gap-2">
        {catalog.map((c) => {
          const on = categoryIds.includes(c.id);
          // an archived category stays visible (and removable) on the projects that have it, never addable
          if (c.archived && !on) return null;
          const cls = categoryColorClass(c.color);
          return (
            <button key={c.id} type="button" aria-pressed={on} onClick={() => toggleCategory(c)} className={cn(chip, on ? cls.selected : "text-muted-foreground")}>
              <span className={cn("size-2 rounded-full", cls.dot)} aria-hidden />
              {c.label}
              {c.archived && <span className="text-xs font-normal text-muted-foreground">{t("project.categoryArchived")}</span>}
            </button>
          );
        })}
      </div>
      <FieldDescription>{t("project.categoriesHint")}</FieldDescription>
      <FieldError>{error}</FieldError>
      {catalog
        .filter((c) => categoryIds.includes(c.id) && c.services.some((s) => !s.archived || serviceIds.includes(s.id)))
        .map((c) => (
          <div key={c.id} role="group" aria-label={t("project.servicesOf", { label: c.label })} className="mt-2">
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t("project.servicesOf", { label: c.label })}</p>
            <div className="flex flex-wrap gap-2">
              {c.services.filter((s) => !s.archived || serviceIds.includes(s.id)).map((s) => (
                <button key={s.id} type="button" aria-pressed={serviceIds.includes(s.id)} onClick={() => toggleService(s.id)} className={cn(chip, serviceIds.includes(s.id) ? categoryColorClass(c.color).selected : "text-muted-foreground")}>
                  {s.label}
                  {s.archived && <span className="text-xs font-normal text-muted-foreground">{t("project.serviceArchived")}</span>}
                </button>
              ))}
            </div>
          </div>
        ))}
    </Field>
  );
}

const NO_DOMAIN = "__none__";

/** Optional domain of the chosen customer; hidden when the customer has none. */
export function DomainSelect({
  customerId,
  value,
  onChange,
  error,
}: {
  customerId: string | null;
  value: DomainOption | null;
  onChange: (v: DomainOption | null) => void;
  error?: string;
}) {
  const t = useT(customersPickers);
  const [domains, setDomains] = useState<{ for: string; items: DomainOption[] }>({ for: "", items: [] });

  useEffect(() => {
    if (!customerId) return;
    let stale = false;
    customerDomainsAction(customerId)
      .then((items) => !stale && setDomains({ for: customerId, items }))
      .catch(() => !stale && setDomains({ for: customerId, items: [] }));
    return () => {
      stale = true;
    };
  }, [customerId]);

  const items = domains.for === customerId ? domains.items : [];
  if (!customerId || items.length === 0) return null;
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel htmlFor="domain">{t("project.domain")}</FieldLabel>
      <Select
        value={value?.id ?? NO_DOMAIN}
        onValueChange={(v) => onChange(v === NO_DOMAIN ? null : (items.find((d) => d.id === v) ?? null))}
      >
        <SelectTrigger id="domain" className="h-11! w-full md:h-9!" aria-invalid={!!error || undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_DOMAIN}>{t("project.noDomain")}</SelectItem>
          {items.map((d) => (
            <SelectItem key={d.id} value={d.id}>
              {d.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldDescription>{t("project.domainHint")}</FieldDescription>
      <FieldError>{error}</FieldError>
    </Field>
  );
}

/** Optional link to another project of the same customer ("Progetto collegato"). */
export function LinkedJobPicker({
  customerId,
  value,
  onChange,
  error,
}: {
  customerId: string | null;
  value: { id: string; code: string } | null;
  onChange: (v: { id: string; code: string } | null) => void;
  error?: string;
}) {
  const t = useT(customersPickers);
  const tc = useT(common);
  const tl = useT(labels);
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  const [jobs, setJobs] = useState<{ for: string; items: LinkableJob[] }>({ for: "", items: [] });

  useEffect(() => {
    if (!customerId) return;
    let stale = false;
    linkableJobsAction(customerId)
      .then((items) => !stale && setJobs({ for: customerId, items }))
      .catch(() => !stale && setJobs({ for: customerId, items: [] }));
    return () => {
      stale = true;
    };
  }, [customerId]);

  const items = jobs.for === customerId ? jobs.items : [];
  const loading = !!customerId && jobs.for !== customerId;
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel htmlFor="linked-job">{t("project.linkedJob")}</FieldLabel>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id="linked-job"
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={!customerId && !value}
            className="h-11 w-full justify-between font-normal md:h-9"
          >
            <span className={cn("flex items-center gap-2 truncate", !value && "text-muted-foreground")}>
              <Link2 aria-hidden />
              {value ? <span className="font-mono text-foreground">{value.code}</span> : t("project.noLink")}
            </span>
            <ChevronsUpDown className="opacity-50" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
          <Command>
            <CommandInput placeholder={t("project.searchJob")} />
            <CommandList>
              <CommandEmpty>{loading ? tc("loading") : t("project.noOtherJobs")}</CommandEmpty>
              <CommandGroup>
                {value && (
                  <CommandItem
                    value={t("project.noLink")}
                    onSelect={() => {
                      onChange(null);
                      setOpen(false);
                    }}
                    className="min-h-11 md:min-h-8"
                  >
                    {t("project.noLink")}
                  </CommandItem>
                )}
                {items.map((j) => (
                  <CommandItem
                    key={j.id}
                    value={`${j.code} ${j.title}`}
                    data-checked={value?.id === j.id}
                    onSelect={() => {
                      onChange({ id: j.id, code: j.code });
                      setOpen(false);
                    }}
                    className="min-h-11 md:min-h-8"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        <span className="font-mono">{j.code}</span> — {j.title}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[fmt.date(j.createdAt), j.status in STATUS_LABELS ? tl(`status.${j.status as Status}`) : j.status].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    {value?.id === j.id && <Check className="ml-auto" aria-hidden />}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {!customerId ? (
        <FieldDescription>{t("project.selectCustomerFirst")}</FieldDescription>
      ) : (
        <FieldDescription>{t("project.linkHint")}</FieldDescription>
      )}
      <FieldError>{error}</FieldError>
    </Field>
  );
}
