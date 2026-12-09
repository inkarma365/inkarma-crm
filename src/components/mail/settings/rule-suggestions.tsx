"use client";

import { createSuggestedRuleAction } from "@/app/(app)/posta/impostazioni/assistente/actions";
import { SettingsCard } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import type { Category } from "@/domain/mail/types";
import { useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import messages from "@/i18n/messages/mailset-rules";
import { useAction } from "./use-action";

export type Suggestion = { fromAddress: string; accountId: string; accountName: string; category: Category; count: number };

export function RuleSuggestions({ suggestions }: { suggestions: Suggestion[] }) {
  const t = useT(messages);
  const tl = useT(labels);
  const { pending, run } = useAction();
  return (
    <SettingsCard id="suggerimenti" title={t("suggestions.title")} description={t("suggestions.description")}>
      {suggestions.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("suggestions.empty")}</p>
      ) : (
        <ul className="divide-y">
          {suggestions.map((s) => {
            // one sentence in the catalog; the address in it is bold
            const [before, after] = t("suggestions.sentence", {
              from: "\u0000",
              account: s.accountName,
              category: tl(`mail.category.${s.category}`),
            }).split("\u0000");
            return (
            <li key={`${s.accountId} ${s.fromAddress}`} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <p className="min-w-0 flex-1 basis-64 text-sm break-words">
                {before}
                <strong className="font-semibold">{s.fromAddress}</strong>
                {after}
                <span className="block text-xs text-muted-foreground">
                  {t.plural("suggestions.corrections", s.count)}
                </span>
              </p>
              <Button
                type="button"
                variant="outline"
                className="h-11 md:h-8"
                disabled={pending}
                aria-label={t("suggestions.createFor", { address: s.fromAddress })}
                onClick={() =>
                  run(() => createSuggestedRuleAction({ fromAddress: s.fromAddress, accountId: s.accountId, category: s.category }), {
                    success: t("suggestions.created"),
                  })
                }
              >
                {t("suggestions.create")}
              </Button>
            </li>
            );
          })}
        </ul>
      )}
    </SettingsCard>
  );
}
