"use client";

import { Check, ChevronsUpDown, Link2 } from "lucide-react";
import { useEffect, useState } from "react";
import { customerDomainsAction, linkableJobsAction } from "@/app/(app)/w/[ws]/nuova/actions";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PROJECT_TYPES, type Workspace } from "@/domain/catalog";
import type { DomainOption, LinkableJob } from "@/domain/intake";
import { STATUS_LABELS, type Status } from "@/domain/status";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const SELECTED: Record<Workspace, string> = {
  web: "data-[state=on]:border-ws-web data-[state=on]:bg-ws-web/10 data-[state=on]:text-foreground data-[state=on]:ring-1 data-[state=on]:ring-ws-web",
  mkt: "data-[state=on]:border-ws-mkt data-[state=on]:bg-ws-mkt/10 data-[state=on]:text-foreground data-[state=on]:ring-1 data-[state=on]:ring-ws-mkt",
};

/** Project type as a segmented choice of chips (one type per project). */
export function ProjectTypePicker({
  ws,
  value,
  onChange,
  error,
}: {
  ws: Workspace;
  value: string;
  onChange: (type: string) => void;
  error?: string;
}) {
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel id="project-type-label">Tipo di progetto *</FieldLabel>
      <ToggleGroup
        type="single"
        variant="outline"
        spacing={2}
        value={value}
        onValueChange={(v) => v && onChange(v)}
        aria-labelledby="project-type-label"
        aria-invalid={!!error || undefined}
        className="flex w-full flex-wrap items-stretch justify-start"
      >
        {PROJECT_TYPES[ws].map((t) => (
          <ToggleGroupItem
            key={t.key}
            value={t.key}
            className={cn("h-11 px-3 text-sm font-medium text-muted-foreground hover:text-foreground md:h-9", SELECTED[ws])}
          >
            {t.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <FieldError>{error}</FieldError>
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
      <FieldLabel htmlFor="domain">Dominio</FieldLabel>
      <Select
        value={value?.id ?? NO_DOMAIN}
        onValueChange={(v) => onChange(v === NO_DOMAIN ? null : (items.find((d) => d.id === v) ?? null))}
      >
        <SelectTrigger id="domain" className="h-11! w-full md:h-9!" aria-invalid={!!error || undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_DOMAIN}>Nessun dominio</SelectItem>
          {items.map((d) => (
            <SelectItem key={d.id} value={d.id}>
              {d.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldDescription>Facoltativo: il sito o il dominio del cliente a cui si riferisce il progetto.</FieldDescription>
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
      <FieldLabel htmlFor="linked-job">Progetto collegato</FieldLabel>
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
              {value ? <span className="font-mono text-foreground">{value.code}</span> : "Nessun collegamento"}
            </span>
            <ChevronsUpDown className="opacity-50" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
          <Command>
            <CommandInput placeholder="Cerca codice o titolo…" />
            <CommandList>
              <CommandEmpty>{loading ? "Caricamento…" : "Nessun altro progetto per questo cliente."}</CommandEmpty>
              <CommandGroup>
                {value && (
                  <CommandItem
                    value="nessun collegamento"
                    onSelect={() => {
                      onChange(null);
                      setOpen(false);
                    }}
                    className="min-h-11 md:min-h-8"
                  >
                    Nessun collegamento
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
                        {[formatDate(j.createdAt), STATUS_LABELS[j.status as Status] ?? j.status].filter(Boolean).join(" · ")}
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
        <FieldDescription>Seleziona prima il cliente per vedere i suoi progetti.</FieldDescription>
      ) : (
        <FieldDescription>Facoltativo: ad esempio una manutenzione che segue un sito già realizzato.</FieldDescription>
      )}
      <FieldError>{error}</FieldError>
    </Field>
  );
}
