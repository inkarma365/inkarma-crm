"use client";

import { TriangleAlert } from "lucide-react";
import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/api-settings";
import { cn } from "@/lib/utils";
import { API_SCOPES, PRESETS } from "@/server/api/scopes";

const GROUPS = ["catalog", "customers", "services", "jobs", "tasks", "calendar", "domains", "files", "mail"] as const;

export const PRESET_OPTIONS = [
  { key: "readOnly", scopes: PRESETS.readOnly.scopes },
  { key: "operational", scopes: PRESETS.operational.scopes },
] as const;

export function presetOf(selected: readonly string[]): "readOnly" | "operational" | "custom" {
  for (const p of PRESET_OPTIONS) {
    if (p.scopes.length === selected.length && p.scopes.every((s) => selected.includes(s))) return p.key;
  }
  return "custom";
}

/**
 * Scope checkboxes grouped by area; the high-risk ones are marked. `allowed` limits the choice
 * (editing a key can only shrink it): scopes outside it are not shown.
 */
export function ScopePicker({
  selected,
  onChange,
  allowed,
  disabled,
}: {
  selected: string[];
  onChange: (next: string[]) => void;
  allowed?: readonly string[];
  disabled?: boolean;
}) {
  const t = useT(messages);
  const uid = useId();
  const toggle = (scope: string, on: boolean) =>
    onChange(on ? [...selected, scope] : selected.filter((s) => s !== scope));
  return (
    <div className="grid gap-4">
      {GROUPS.map((prefix) => {
        const scopes = API_SCOPES.filter((s) => s.scope.startsWith(`${prefix}:`) && (!allowed || allowed.includes(s.scope)));
        if (scopes.length === 0) return null;
        return (
          <fieldset key={prefix} className="grid gap-1">
            <legend className="mb-1 text-sm font-semibold">{t(`scopes.group.${prefix}`)}</legend>
            {scopes.map((s) => {
              const id = `${uid}-${s.scope}`;
              return (
                <div
                  key={s.scope}
                  className={cn(
                    "flex min-h-11 items-start gap-3 rounded-md px-2 py-2 md:min-h-9",
                    s.highRisk && "bg-amber-500/10 ring-1 ring-amber-600/30",
                  )}
                >
                  <Checkbox
                    id={id}
                    className="mt-0.5"
                    checked={selected.includes(s.scope)}
                    disabled={disabled}
                    onCheckedChange={(v) => toggle(s.scope, v === true)}
                  />
                  <div className="min-w-0">
                    <label htmlFor={id} className="flex cursor-pointer flex-wrap items-center gap-x-2 text-sm">
                      <code className="font-mono text-xs">{s.scope}</code>
                      {s.highRisk && (
                        <Badge variant="outline" className="border-amber-600/40 text-amber-700 dark:text-amber-400">
                          <TriangleAlert aria-hidden className="size-3" />
                          {t("scopes.highRisk")}
                        </Badge>
                      )}
                    </label>
                    <p className="text-xs text-muted-foreground">{t(`scope.${s.scope}`)}</p>
                  </div>
                </div>
              );
            })}
          </fieldset>
        );
      })}
    </div>
  );
}
