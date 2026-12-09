"use client";

import { ChevronsUpDown } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLocale, useT } from "@/i18n/client";
import messages from "@/i18n/messages/mailset-ai-assistant";
import type { ModelInfo } from "@/server/ai/models";
import { CONTROL, FormField } from "./fields";
import { formatContext, formatModelPrice } from "./logic";

const DEFAULT_VALUE = "__predefinito";

export function modelName(models: ModelInfo[], id: string): string {
  return models.find((m) => m.id === id)?.name ?? id;
}

function recommendedFor(m: ModelInfo, purpose: "bozze" | "smistamento"): "picker.recommendedDraft" | "picker.recommendedTriage" | null {
  if (!m.recommended) return null;
  if (purpose === "bozze") return m.id.includes("lite") ? null : "picker.recommendedDraft";
  return m.id.includes("flash") ? "picker.recommendedTriage" : null;
}

/**
 * Searchable list of the OpenRouter models with price per million tokens and context length. With
 * `defaultModel`, the first choice is «Predefinito (<nome>)» (= null). Without the catalogue (it
 * could not be downloaded) the slug is typed by hand.
 */
export function ModelPicker({
  label,
  value,
  onChange,
  models,
  purpose,
  defaultModel,
  hint,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  models: ModelInfo[];
  purpose: "bozze" | "smistamento";
  /** Slug used when the value is null; omit where a model must be chosen. */
  defaultModel?: string;
  hint?: string;
}) {
  const t = useT(messages);
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const fallback = defaultModel ? t("picker.default", { name: modelName(models, defaultModel) }) : t("picker.choose");
  const current = value ? modelName(models, value) : fallback;
  const choose = (id: string | null) => {
    onChange(id);
    setOpen(false);
  };

  if (!models.length) {
    return (
      <FormField label={label} hint={hint ?? t("picker.slugHint")}>
        {(id, describedBy) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            className={`${CONTROL} font-mono`}
            value={value ?? ""}
            placeholder={defaultModel ?? t("picker.slugPlaceholder")}
            onChange={(e) => onChange(e.target.value.trim() || null)}
          />
        )}
      </FormField>
    );
  }

  return (
    <FormField label={label} hint={hint}>
      {(id, describedBy) => (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              id={id}
              type="button"
              variant="outline"
              role="combobox"
              aria-expanded={open}
              aria-label={`${label}: ${current}`}
              aria-describedby={describedBy}
              className={`${CONTROL} w-full min-w-0 justify-between font-normal`}
            >
              <span className="truncate">{current}</span>
              <ChevronsUpDown aria-hidden className="opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[min(28rem,calc(100vw-2rem))] p-0">
            <Command>
              <CommandInput placeholder={t("picker.search")} aria-label={t("picker.searchLabel", { label })} />
              <CommandList>
                <CommandEmpty>{t("picker.empty")}</CommandEmpty>
                <CommandGroup>
                  {defaultModel && (
                    <CommandItem value={`${DEFAULT_VALUE} ${t("picker.defaultKeyword")}`} data-checked={value === null} onSelect={() => choose(null)}>
                      <span className="min-w-0">{fallback}</span>
                    </CommandItem>
                  )}
                  {models.map((m) => {
                    const advice = recommendedFor(m, purpose);
                    return (
                      <CommandItem key={m.id} value={`${m.id} ${m.name}`} data-checked={value === m.id} onSelect={() => choose(m.id)}>
                        <span className="min-w-0">
                          <span className="block truncate">
                            {m.name}
                            {advice && <span className="ml-2 text-xs font-medium text-foreground">{t(advice)}</span>}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {formatModelPrice(m.promptUsdPerM, m.completionUsdPerM, locale)} · {formatContext(m.contextLength, locale)}
                          </span>
                        </span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      )}
    </FormField>
  );
}
