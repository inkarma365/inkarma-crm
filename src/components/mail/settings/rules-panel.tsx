"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  applyRuleAction,
  deleteRuleAction,
  reorderRulesAction,
  setRuleEnabledAction,
} from "@/app/(app)/posta/impostazioni/regole/actions";
import { Stamp } from "@/components/mail/primitives";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Switch } from "@/components/ui/switch";
import { useLocale, useT } from "@/i18n/client";
import messages from "@/i18n/messages/mailset-rules";
import { ConfirmDelete } from "./confirm-delete";
import type { StampInfo } from "./kb-list";
import { formatInt, groupedCount } from "./logic";
import { RuleEditor, type RuleAccount } from "./rule-editor";
import { EMPTY_RULE, formFromRule, ruleSentence, type RuleLike } from "./rule-form";
import { SortableRows } from "./sortable-rows";
import { useAction } from "./use-action";

export type RuleItem = RuleLike & {
  id: string;
  origin: "utente" | "blocco" | "suggerita";
  hits: number;
  /** Messages already in the inboxes that match. */
  matches: number;
};

const ORIGIN_KEYS = { utente: null, blocco: "panel.originBlock", suggerita: "panel.originSuggested" } as const;

function RuleRow({
  rule,
  account,
  folderName,
  onEdit,
}: {
  rule: RuleItem;
  account: StampInfo | undefined;
  folderName: (id: string) => string | null;
  onEdit: () => void;
}) {
  const t = useT(messages);
  const locale = useLocale();
  const [on, setOn] = useState(rule.enabled);
  const { pending, run } = useAction();
  const originKey = ORIGIN_KEYS[rule.origin];
  const sentence = ruleSentence(rule, folderName, locale);
  return (
    <div className="min-w-0 space-y-2 py-1">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 font-medium break-words">{rule.name}</span>
            {originKey && <Badge variant="outline">{t(originKey)}</Badge>}
          </p>
          <p className="text-sm break-words text-muted-foreground">{sentence}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {account ? (
              <>
                <Stamp color={account.color} monogram={account.monogram} name={account.name} size="xs" decorative />
                {account.name}
              </>
            ) : (
              t("panel.allAccounts")
            )}
            <span aria-hidden>·</span>
            {groupedCount(t.plural("panel.hits", rule.hits), rule.hits, locale)}
          </p>
        </div>
        <label className="flex min-h-11 shrink-0 items-center gap-2 text-sm">
          <Switch
            aria-label={t("panel.switchLabel", { name: rule.name })}
            checked={on}
            disabled={pending}
            onCheckedChange={(next) => {
              setOn(next);
              run(async () => {
                const result = await setRuleEnabledAction(rule.id, next);
                if (!result.ok) setOn(!next);
                return result;
              });
            }}
          />
          <span aria-hidden className="hidden sm:inline">
            {on ? t("panel.on") : t("panel.off")}
          </span>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal md:min-h-8" disabled={pending || rule.matches === 0}>
              {t("panel.applyExisting", { matches: formatInt(rule.matches, locale) })}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("panel.applyTitle", { name: rule.name })}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("panel.applyDescription", {
                  matches: groupedCount(t.plural("panel.applyMatches", rule.matches), rule.matches, locale),
                  sentence,
                })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("panel.cancel")}</AlertDialogCancel>
              <AlertDialogAction onClick={() => run(() => applyRuleAction(rule.id), { success: (r) => r.message })}>
                {t("panel.apply")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <Button type="button" variant="ghost" className="h-11 md:h-8" aria-label={t("panel.editLabel", { name: rule.name })} onClick={onEdit}>
          <Pencil aria-hidden />
          {t("panel.edit")}
        </Button>
        <ConfirmDelete
          trigger={<Trash2 aria-hidden />}
          triggerLabel={t("panel.deleteLabel", { name: rule.name })}
          title={t("panel.deleteTitle", { name: rule.name })}
          description={t("panel.deleteDescription")}
          confirm={t("panel.deleteConfirm")}
          pending={pending}
          onConfirm={() => run(() => deleteRuleAction(rule.id), { success: t("panel.deleted") })}
        />
      </div>
    </div>
  );
}

export function RulesPanel({ rules, accounts, stamps }: { rules: RuleItem[]; accounts: RuleAccount[]; stamps: StampInfo[] }) {
  const t = useT(messages);
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const current = editing?.id ? rules.find((r) => r.id === editing.id) : undefined;
  const folderName = (id: string) => accounts.flatMap((a) => a.folders).find((f) => f.id === id)?.path ?? null;

  return (
    <section aria-labelledby="regole-titolo" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="regole-titolo" className="text-lg font-semibold tracking-tight">
          {t("panel.title")}
        </h2>
        <Button type="button" className="h-11 md:h-8" onClick={() => setEditing({ id: null })}>
          <Plus aria-hidden />
          {t("panel.new")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("panel.intro")}</p>

      {rules.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t("panel.empty")}</EmptyTitle>
            <EmptyDescription>{t("panel.emptyExample")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <SortableRows items={rules} label={t("panel.listLabel")} nameOf={(r) => r.name} onReorder={reorderRulesAction}>
          {(rule) => (
            <RuleRow
              // a change made elsewhere resets the switch
              key={`${rule.id}-${rule.enabled}`}
              rule={rule}
              account={stamps.find((s) => s.id === rule.accountId)}
              folderName={folderName}
              onEdit={() => setEditing({ id: rule.id })}
            />
          )}
        </SortableRows>
      )}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{current ? t("panel.editTitle") : t("panel.new")}</DialogTitle>
            <DialogDescription>{t("panel.dialogDescription")}</DialogDescription>
          </DialogHeader>
          {editing && (
            <RuleEditor
              key={editing.id ?? "nuova"}
              ruleId={current?.id ?? null}
              initial={current ? formFromRule(current) : EMPTY_RULE}
              accounts={accounts}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
