"use client";

import { createSuggestedRuleAction } from "@/app/(app)/posta/impostazioni/assistente/actions";
import { SettingsCard } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { CATEGORY_LABELS, type Category } from "@/domain/mail/types";
import { useAction } from "./use-action";

export type Suggestion = { fromAddress: string; accountId: string; accountName: string; category: Category; count: number };

export function RuleSuggestions({ suggestions }: { suggestions: Suggestion[] }) {
  const { pending, run } = useAction();
  return (
    <SettingsCard id="suggerimenti" title="Regole suggerite" description="Nascono dalle tue correzioni: confermale e l'assistente non sbaglierà di nuovo.">
      {suggestions.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nessun suggerimento per ora.</p>
      ) : (
        <ul className="divide-y">
          {suggestions.map((s) => (
            <li key={`${s.accountId} ${s.fromAddress}`} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <p className="min-w-0 flex-1 basis-64 text-sm break-words">
                Le email di <strong className="font-semibold">{s.fromAddress}</strong> in «{s.accountName}» sono {CATEGORY_LABELS[s.category]}
                <span className="block text-xs text-muted-foreground">
                  {s.count === 1 ? "1 correzione" : `${s.count} correzioni`}
                </span>
              </p>
              <Button
                type="button"
                variant="outline"
                className="h-11 md:h-8"
                disabled={pending}
                aria-label={`Crea regola per ${s.fromAddress}`}
                onClick={() =>
                  run(() => createSuggestedRuleAction({ fromAddress: s.fromAddress, accountId: s.accountId, category: s.category }), {
                    success: "Regola creata",
                  })
                }
              >
                Crea regola
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
