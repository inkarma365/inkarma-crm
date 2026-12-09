"use client";

import { Loader2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { saveRuleAction } from "@/app/(app)/posta/impostazioni/regole/actions";
import { priorityLabel } from "@/components/mail/client/priority-label";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CATEGORIES, type Category, type SpecialUse } from "@/domain/mail/types";
import { MAIL_LIMITS } from "@/domain/mail/validation";
import { useLocale, useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import messages from "@/i18n/messages/mailset-rules";
import logic from "@/i18n/messages/mailset-rules-logic";
import { CheckRow, CONTROL, FormError, FormField, NativeSelect } from "./fields";
import {
  categoryRuleCaveat,
  CONDITION_FIELDS,
  conditionPlaceholder,
  conditionsFromForm,
  RULE_DESTINATIONS,
  ruleFromForm,
  ruleSentence,
  type ConditionKey,
  type RuleForm,
} from "./rule-form";
import { useAction } from "./use-action";

export type RuleAccount = { id: string; name: string; folders: { id: string; path: string; specialUse: SpecialUse }[] };

/** The «Quando … allora …» form inside the dialog. */
export function RuleEditor({
  ruleId,
  initial,
  accounts,
  onDone,
}: {
  ruleId: string | null;
  initial: RuleForm;
  accounts: RuleAccount[];
  onDone: () => void;
}) {
  const t = useT(messages);
  const tl = useT(labels);
  const tf = useT(logic);
  const locale = useLocale();
  const [form, setForm] = useState(initial);
  const { pending, error, setError, run } = useAction();
  const patch = (p: Partial<RuleForm>) => setForm((f) => ({ ...f, ...p }));
  const folders = accounts.find((a) => a.id === form.accountId)?.folders ?? [];
  const free = CONDITION_FIELDS.filter((f) => !form.conditions.some((c) => c.key === f.key));
  const input = ruleFromForm(form, locale);
  const complete = Object.keys(conditionsFromForm(form)).length > 0 && Object.keys(input.actions).length > 0;
  const folderName = (id: string) => folders.find((f) => f.id === id)?.path ?? null;
  const setCondition = (index: number, p: Partial<RuleForm["conditions"][number]>) =>
    patch({ conditions: form.conditions.map((c, i) => (i === index ? { ...c, ...p } : c)) });

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!Object.keys(input.conditions).length) return setError(t("editor.needCondition"));
        if (!Object.keys(input.actions).length) return setError(t("editor.needAction"));
        run(() => saveRuleAction(ruleId, input), { success: t("editor.saved"), then: onDone });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t("editor.name")}>
          {(id) => <Input id={id} className={CONTROL} maxLength={MAIL_LIMITS.ruleName} value={form.name} onChange={(e) => patch({ name: e.target.value })} />}
        </FormField>
        <FormField label={t("editor.account")}>
          {(id) => (
            <NativeSelect
              id={id}
              value={form.accountId}
              onChange={(e) => {
                const special = (RULE_DESTINATIONS as readonly string[]).includes(form.moveTo);
                // a folder belongs to one mailbox
                patch({ accountId: e.target.value, moveTo: special ? form.moveTo : "" });
              }}
            >
              <option value="">{t("editor.allAccounts")}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-semibold">{t("editor.when")}</legend>
        {form.conditions.map((c, i) => {
          const field = CONDITION_FIELDS.find((f) => f.key === c.key)!;
          return (
            <div key={c.key} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <NativeSelect
                aria-label={t("editor.condition", { number: i + 1 })}
                className="sm:w-56"
                value={c.key}
                onChange={(e) => setCondition(i, { key: e.target.value as ConditionKey, value: "" })}
              >
                {[field, ...free].map((f) => (
                  <option key={f.key} value={f.key}>
                    {tf(`field.${f.key}`)}
                  </option>
                ))}
              </NativeSelect>
              {c.key === "category" ? (
                <NativeSelect aria-label={t("editor.conditionValue", { number: i + 1 })} className="min-w-0 flex-1" value={c.value} onChange={(e) => setCondition(i, { value: e.target.value })}>
                  <option value="">{t("editor.pickCategory")}</option>
                  {CATEGORIES.map((k) => (
                    <option key={k} value={k}>
                      {tl(`mail.category.${k}`)}
                    </option>
                  ))}
                </NativeSelect>
              ) : (
                <Input
                  aria-label={t("editor.conditionValue", { number: i + 1 })}
                  className={`${CONTROL} min-w-0 flex-1`}
                  maxLength={200}
                  placeholder={conditionPlaceholder(field.key, locale)}
                  autoCapitalize="off"
                  spellCheck={false}
                  value={c.value}
                  onChange={(e) => setCondition(i, { value: e.target.value })}
                />
              )}
              <Button
                type="button"
                variant="ghost"
                className="size-11 shrink-0 md:size-9"
                aria-label={t("editor.removeCondition", { number: i + 1 })}
                disabled={form.conditions.length === 1}
                onClick={() => patch({ conditions: form.conditions.filter((_, j) => j !== i) })}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          );
        })}
        {free.length > 0 && (
          <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => patch({ conditions: [...form.conditions, { key: free[0].key, value: "" }] })}>
            <Plus aria-hidden />
            {t("editor.addCondition")}
          </Button>
        )}
        {form.conditions.length > 1 && <p className="text-xs text-muted-foreground">{t("editor.allTrue")}</p>}
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-semibold">{t("editor.then")}</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label={t("editor.moveTo")} hint={form.accountId ? undefined : t("editor.moveHint")}>
            {(id, d) => (
              <NativeSelect id={id} aria-describedby={d} value={form.moveTo} onChange={(e) => patch({ moveTo: e.target.value })}>
                <option value="">{t("editor.dontMove")}</option>
                {RULE_DESTINATIONS.map((k) => (
                  <option key={k} value={k}>
                    {tl(`mail.specialUse.${k}`)}
                  </option>
                ))}
                {folders
                  .filter((f) => f.specialUse === "altro" || f.id === form.moveTo)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.path}
                    </option>
                  ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField label={t("editor.category")}>
            {(id) => (
              <NativeSelect id={id} value={form.setCategory} onChange={(e) => patch({ setCategory: e.target.value as Category | "" })}>
                <option value="">{t("editor.keep")}</option>
                {CATEGORIES.map((k) => (
                  <option key={k} value={k}>
                    {tl(`mail.category.${k}`)}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField label={t("editor.priority")}>
            {(id) => (
              <NativeSelect id={id} value={form.setPriority} onChange={(e) => patch({ setPriority: e.target.value as RuleForm["setPriority"] })}>
                <option value="">{t("editor.keep")}</option>
                {([3, 2, 1, 0] as const).map((p) => (
                  <option key={p} value={p}>
                    {priorityLabel(tl, p)}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
        </div>
        <div className="grid sm:grid-cols-2">
          <CheckRow label={t("editor.markRead")} checked={form.markRead} onChange={(markRead) => patch({ markRead })} />
          <CheckRow label={t("editor.skipAi")} checked={form.skipAi} onChange={(skipAi) => patch({ skipAi })} />
          <CheckRow label={t("editor.noAutoDraft")} checked={form.noAutoDraft} onChange={(noAutoDraft) => patch({ noAutoDraft })} />
          <CheckRow label={t("editor.notify")} checked={form.notify} onChange={(notify) => patch({ notify })} />
        </div>
      </fieldset>

      <CheckRow label={t("editor.enabled")} checked={form.enabled} onChange={(enabled) => patch({ enabled })} />

      <div aria-live="polite" className="space-y-1">
        {complete && <p className="rounded-lg bg-muted p-2 text-sm break-words">{ruleSentence(input as Parameters<typeof ruleSentence>[0], folderName, locale)}</p>}
        {categoryRuleCaveat(form) && (
          <p className="text-xs text-muted-foreground">
            {t("editor.categoryCaveat")}
          </p>
        )}
      </div>
      <FormError error={error} />
      <DialogFooter>
        <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={onDone}>
          {t("editor.cancel")}
        </Button>
        <Button type="submit" className="h-11 md:h-8" disabled={pending}>
          {pending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
          {t("editor.save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
