"use client";

import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { StoredDraft } from "@/domain/intake";
import { useFormat, useT } from "@/i18n/client";
import customersIntake from "@/i18n/messages/customers-intake";

/** "Hai una bozza non salvata": a stored intake draft, offered until the user resumes or discards it. */
export function DraftOffer({ offer, onResume, onDiscard }: { offer: StoredDraft; onResume: () => void; onDiscard: () => void }) {
  const t = useT(customersIntake);
  const fmt = useFormat();
  const d = offer.draft;
  const summary = [d.customer?.name, d.title.trim(), d.categoryIds.length > 0 && t.plural("draft.categories", d.categoryIds.length)]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      role="region"
      aria-label={t("draft.regionAria")}
      className="flex flex-col gap-3 rounded-xl border border-brand/30 bg-brand/5 p-3 sm:flex-row sm:items-center md:p-4"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <History className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />
        <div className="min-w-0">
          <p className="font-medium">{t("draft.title")}</p>
          <p className="text-sm text-muted-foreground">{offer.ignoredOnce ? t("draft.ignoredOnce") : t("draft.keepWork")}</p>
          <p className="truncate text-sm text-muted-foreground">
            {offer.savedAt.getTime() > 0 && `${fmt.dateTime(offer.savedAt)} · `}
            {summary || t("draft.untitled")}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={onDiscard}>
          {t("draft.discard")}
        </Button>
        <Button type="button" className="h-11 md:h-8" onClick={onResume}>
          {t("draft.resume")}
        </Button>
      </div>
    </div>
  );
}
