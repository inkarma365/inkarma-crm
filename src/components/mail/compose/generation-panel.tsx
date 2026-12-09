"use client";

import { LoaderCircle, SlidersHorizontal } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { listDraftModelsAction } from "@/app/(app)/posta/compose-actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { DRAFT_TONES, type DraftKind, type DraftTone } from "@/domain/mail/types";
import { useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import mailCompose from "@/i18n/messages/mail-compose";
import { cn } from "@/lib/utils";
import { appendLine, INSTRUCTION_CHIPS, modelName } from "./format";
import type { GenerateParams, Generation } from "./session";
import type { ComposeAccount, ModelChoice } from "./types";

const chip =
  "inline-flex min-h-8 items-center rounded-full border px-3 text-xs text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

function Segmented<T extends string>({
  legend,
  options,
  value,
  onChange,
  disabled,
}: {
  legend: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <fieldset disabled={disabled} className="flex flex-wrap items-center gap-1.5">
      <legend className="float-left mr-2 text-xs text-muted-foreground">{legend}</legend>
      {options.map((o) => (
        <label
          key={o.value}
          className={cn(
            "inline-flex min-h-8 cursor-pointer items-center rounded-full border px-3 text-xs has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
            value === o.value ? "border-foreground/40 bg-muted font-medium" : "text-muted-foreground hover:bg-muted",
          )}
        >
          <input type="radio" name={name} className="sr-only" checked={value === o.value} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

/** Model and skills for this draft only. */
function Overrides({
  account,
  model,
  skillIds,
  onModel,
  onSkills,
}: {
  account: ComposeAccount;
  model: string;
  skillIds: string[] | undefined;
  onModel: (model: string | undefined) => void;
  onSkills: (ids: string[] | undefined) => void;
}) {
  const t = useT(mailCompose);
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<ModelChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const groupName = useId();

  async function load() {
    const reply = await listDraftModelsAction().catch(() => null);
    if (reply?.ok) setModels(reply.models);
    else setError(reply?.error ?? t("generation.modelsUnavailable"));
  }

  const needle = search.trim().toLowerCase();
  const found = (models ?? []).filter((m) => !needle || `${m.name} ${m.id}`.toLowerCase().includes(needle)).slice(0, 40);
  const own = account.skills.filter((s) => s.mode !== null).map((s) => s.id);
  const chosen = skillIds ?? own;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next && !models) void load();
      }}
    >
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="text-muted-foreground">
          <SlidersHorizontal aria-hidden />
          {t("generation.change")}
          <span className="sr-only">{t("generation.changeSr")}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-[min(26rem,70dvh)] w-80 overflow-y-auto">
        <fieldset className="grid gap-1">
          <legend className="mb-1 text-xs font-medium">{t("generation.modelLegend")}</legend>
          <Input aria-label={t("generation.searchModel")} placeholder={t("generation.searchModel")} value={search} onChange={(e) => setSearch(e.target.value)} />
          {error && <p className="text-xs text-destructive">{error}</p>}
          {!models && !error && <p className="text-xs text-muted-foreground">{t("generation.loadingModels")}</p>}
          <div className="max-h-40 overflow-y-auto">
            {found.map((m) => (
              <label key={m.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 hover:bg-muted">
                <input type="radio" name={groupName} checked={model === m.id} onChange={() => onModel(m.id === account.model ? undefined : m.id)} />
                <span className="min-w-0 truncate">{m.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {account.skills.length > 0 && (
          <fieldset className="grid gap-1 border-t pt-2">
            <legend className="text-xs font-medium">{t("generation.skillsLegend")}</legend>
            {account.skills.map((s) => (
              <label key={s.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 hover:bg-muted">
                <Checkbox
                  checked={chosen.includes(s.id)}
                  onCheckedChange={(on) => onSkills(on === true ? [...chosen, s.id] : chosen.filter((id) => id !== s.id))}
                />
                <span className="min-w-0 truncate">{s.name}</span>
              </label>
            ))}
            {skillIds && (
              <button type="button" className="justify-self-start text-xs underline underline-offset-2" onClick={() => onSkills(undefined)}>
                {t("generation.backToSkills")}
              </button>
            )}
          </fieldset>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * «Prepara risposta» (UX.md §2), also used to rewrite an existing draft. The instructions stay after
 * a generation, so they can be adjusted and tried again.
 */
export function GenerationPanel({
  account,
  kind,
  onKind,
  instructions,
  onInstructions,
  initialTone = "casella",
  revise = false,
  disabled = false,
  submitLabel,
  onSubmit,
  onCancel,
  autoFocus = false,
}: {
  account: ComposeAccount;
  kind: DraftKind;
  /** Shown only when the kind can still change (no draft yet). */
  onKind?: (kind: DraftKind) => void;
  instructions: string;
  onInstructions: (text: string) => void;
  initialTone?: DraftTone;
  revise?: boolean;
  disabled?: boolean;
  submitLabel: string;
  onSubmit: (params: GenerateParams) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const t = useT(mailCompose);
  const tl = useT(labels);
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [tone, setTone] = useState<DraftTone>(initialTone);
  const [model, setModel] = useState<string | undefined>();
  const [skillIds, setSkillIds] = useState<string[] | undefined>();

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const submit = () => {
    if (!disabled) onSubmit({ kind, instructions, tone, model, skillIds, revise });
  };
  const skills = account.skills.filter((s) => (skillIds ? skillIds.includes(s.id) : s.mode !== null)).map((s) => s.name);

  return (
    <div
      className="grid gap-3"
      onKeyDown={(e) => {
        // here ⌘/Ctrl+Enter writes the draft: it must never reach the approval around it
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          e.stopPropagation();
          submit();
        }
      }}
    >
      <div className="grid gap-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          {t("generation.instructionsLabel")}
        </label>
        <Textarea
          ref={ref}
          id={id}
          data-mail-instructions
          rows={3}
          maxLength={4000}
          value={instructions}
          onChange={(e) => onInstructions(e.target.value)}
          placeholder={t("generation.placeholder")}
          className="bg-background"
        />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("generation.addToInstructions")}>
          {INSTRUCTION_CHIPS.map((c) => (
            <button key={c.id} type="button" className={chip} onClick={() => onInstructions(appendLine(instructions, c.line))}>
              {t(`chips.${c.id}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <Segmented
          legend={t("generation.tone")}
          value={tone}
          onChange={setTone}
          options={DRAFT_TONES.map((tone) => ({ value: tone, label: tl(`mail.draftTone.${tone}`) }))}
        />
        {onKind && (kind === "risposta" || kind === "risposta_tutti") && (
          <Segmented
            legend={t("generation.type")}
            value={kind}
            onChange={onKind}
            options={[
              { value: "risposta", label: t("generation.reply") },
              { value: "risposta_tutti", label: t("generation.replyAll") },
            ]}
          />
        )}
      </div>
      <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
        <span>
          {t.plural("generation.summary", account.kbCount, {
            model: modelName(model ?? account.model),
            skills: skills.length ? skills.join(", ") : t("generation.noSkills"),
          })}
        </span>
        <Overrides account={account} model={model ?? account.model} skillIds={skillIds} onModel={setModel} onSkills={setSkillIds} />
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={submit} disabled={disabled} className="h-11 bg-brand px-4 text-brand-foreground hover:bg-brand/90 md:h-9">
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel} className="h-11 md:h-9">
            {t("generation.close")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** The steps in grey, then the text appearing in the letter, with «Interrompi». */
export function GenerationProgress({ generation, onStop }: { generation: Generation; onStop: () => void }) {
  const t = useT(mailCompose);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <ul role="status" aria-live="polite" className="grid gap-0.5 text-sm text-muted-foreground">
          {(generation.steps.length ? generation.steps : [t("generation.preparing")]).map((step, i, all) => (
            <li key={step} className="flex items-center gap-2">
              {i === all.length - 1 && <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />}
              {step}…
            </li>
          ))}
        </ul>
        <Button type="button" variant="outline" onClick={onStop} className="h-11 md:h-8">
          {t("generation.stop")}
        </Button>
      </div>
      {generation.text && <div className="max-w-[68ch] font-letter text-base leading-[1.65] whitespace-pre-wrap">{generation.text}</div>}
    </div>
  );
}
