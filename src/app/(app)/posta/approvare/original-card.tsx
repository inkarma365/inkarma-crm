"use client";

import Link from "next/link";
import { useState } from "react";
import { AssistantNote, MailTime, PriorityLabel, Stamp } from "@/components/mail/primitives";
import type { DraftView } from "@/components/mail/compose/types";
import { Button } from "@/components/ui/button";
import { originalSummary } from "@/components/mail/client/ai-text";
import { useLocale, useT } from "@/i18n/client";
import mailDesk from "@/i18n/messages/mail-desk";

/** The email being answered, compact: who, the assistant's summary, the first twelve lines. */
export function OriginalCard({ draft }: { draft: DraftView }) {
  const t = useT(mailDesk);
  const locale = useLocale();
  const [all, setAll] = useState(false);
  const original = draft.original;
  if (!original) {
    return <p className="text-sm text-muted-foreground">{t("original.notReply")}</p>;
  }
  const text = (original.bodyText ?? original.snippet ?? "").trim();
  const long = text.length > 600 || text.split("\n").length > 12;
  return (
    <article aria-label={t("original.aria")} className="grid gap-3 text-sm">
      <header className="grid gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="min-w-0 break-words">
            <span className="font-semibold">{original.fromName || original.fromAddress}</span>{" "}
            {original.fromName && <span className="text-xs text-muted-foreground">{original.fromAddress}</span>}
          </p>
          <MailTime date={original.date} />
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Stamp color={draft.account.color} monogram={draft.account.monogram} name={draft.account.name} size="sm" decorative />
          {draft.account.name}
        </p>
        <h2 className="text-base font-semibold break-words">{original.subject || t("noSubject")}</h2>
      </header>
      {(original.summary || original.priority) && (
        <AssistantNote meta={original.priority ? <PriorityLabel priority={original.priority} /> : undefined}>
          {originalSummary(original, locale)}
        </AssistantNote>
      )}
      <div className={all || !long ? "break-words whitespace-pre-wrap" : "line-clamp-[12] break-words whitespace-pre-wrap"}>
        {text}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {long && (
          <Button type="button" variant="outline" className="h-11 md:h-8" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? t("original.showLess") : t("original.showAll")}
          </Button>
        )}
        <Link
          href={`/posta?m=${encodeURIComponent(original.id)}`}
          className="inline-flex min-h-11 items-center rounded-md underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-8"
        >
          {t("original.open")}
        </Link>
      </div>
    </article>
  );
}
