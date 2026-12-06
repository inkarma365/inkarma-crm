"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Field, FieldLabel } from "@/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Workspace } from "@/domain/catalog";
import { cn } from "@/lib/utils";

const SECTION_DOT: Record<Workspace, string> = {
  web: "bg-ws-web/12 text-ws-web",
  mkt: "bg-ws-mkt/12 text-ws-mkt",
};

export function Section({ n, ws, title, children }: { n: number; ws: Workspace; title: string; children: ReactNode }) {
  const id = `section-${n}`;
  return (
    <section aria-labelledby={id} className="grid gap-5 rounded-xl border bg-card p-4 md:p-6">
      <h2 id={id} className="flex items-center gap-2.5 text-base font-semibold">
        <span
          className={cn("flex size-6 items-center justify-center rounded-full text-xs font-semibold", SECTION_DOT[ws])}
          aria-hidden
        >
          {n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

export function Segmented<K extends string>({
  id,
  label,
  value,
  options,
  onChange,
  icons,
  itemClass,
}: {
  id: string;
  label: string;
  value: K;
  options: { key: K; label: string }[];
  onChange: (v: K) => void;
  icons?: Partial<Record<K, LucideIcon>>;
  itemClass: (k: K) => string;
}) {
  return (
    <Field>
      <FieldLabel id={`${id}-label`}>{label}</FieldLabel>
      <ToggleGroup
        type="single"
        variant="outline"
        spacing={0}
        value={value}
        onValueChange={(v) => v && onChange(v as K)}
        aria-labelledby={`${id}-label`}
        className="w-full"
      >
        {options.map((o) => {
          const Icon: LucideIcon | undefined = icons?.[o.key];
          return (
            <ToggleGroupItem
              key={o.key}
              value={o.key}
              className={cn("h-11 flex-1 text-muted-foreground data-[state=on]:font-semibold md:h-9", itemClass(o.key), "data-[state=on]:text-foreground")}
            >
              {Icon && <Icon aria-hidden />}
              {o.label}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
    </Field>
  );
}
