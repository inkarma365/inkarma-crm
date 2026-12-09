"use client";

/** What the assistant understood of the email, why, and the one-click correction. */
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { retriageAction } from "@/app/(app)/posta/actions";
import { AssistantNote, CategoryLabel, PriorityLabel } from "@/components/mail/primitives";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { CATEGORIES, PRIORITIES, type Category, type Priority } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import mailClient from "@/i18n/messages/mail-client";
import type { ThreadMessage } from "@/server/mail/queries";
import { messageSummary, triageTexts } from "./ai-text";
import { formatDay } from "./format";
import { priorityLabel } from "./priority-label";

export type AssistantActions = {
  onCorrect: (change: { category?: Category; priority?: Priority }) => void;
  onSpam: () => void;
  onNotSpam: () => void;
  onArchive: () => void;
  onPrepare: () => void;
  onRetried: () => void;
};

export function AssistantPanel({
  message,
  enabled,
  ...actions
}: AssistantActions & {
  message: ThreadMessage;
  /** The assistant is configured and on for this mailbox. */
  enabled: boolean;
}) {
  const t = useT(mailClient);
  const tl = useT(labels);
  const locale = useLocale();
  const [retrying, setRetrying] = useState(false);
  const { triage, triageStatus } = message;
  const category = message.category;
  const priority = message.priority as Priority | null;

  const retry = async () => {
    setRetrying(true);
    const result = await retriageAction(message.id).catch(() => null);
    setRetrying(false);
    if (!result?.ok) toast.error(result?.error ?? t("assistant.triageFailedToast"));
    actions.onRetried();
  };

  const waiting = triageStatus === "da_fare" || triageStatus === "in_corso";
  const failed = triageStatus === "errore" || (triageStatus === "saltato" && !category);

  if (retrying || (waiting && enabled)) {
    return (
      <AssistantNote>
        <p role="status" className="text-muted-foreground">
          {t("assistant.reading")}
        </p>
        <div aria-hidden className="mt-2 space-y-1.5">
          <Skeleton className="h-3 w-4/5" />
          <Skeleton className="h-3 w-3/5" />
        </div>
      </AssistantNote>
    );
  }
  if (failed && !triage) {
    if (!enabled) return null;
    return (
      <AssistantNote>
        <p className="flex flex-wrap items-center gap-2">
          {triageStatus === "errore" ? t("assistant.triageFailed") : t("assistant.triageSkipped")}
          <Button variant="outline" size="sm" onClick={() => void retry()}>
            {t("retry")}
          </Button>
        </p>
      </AssistantNote>
    );
  }
  if (!triage && !category) return null;

  const isSpam = message.folderUse === "junk" || category === "spam";
  const suggested = triage?.suggestedAction;
  const texts = triageTexts(triage, locale);

  return (
    <AssistantNote
      meta={
        <>
          {priority != null && <PriorityLabel priority={priority} />}
          {category && <CategoryLabel category={category} />}
        </>
      }
      action={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm">
              {t("assistant.correct")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>{t("assistant.category")}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-48">
                <DropdownMenuRadioGroup value={category ?? ""} onValueChange={(v) => actions.onCorrect({ category: v as Category })}>
                  {CATEGORIES.map((c) => (
                    <DropdownMenuRadioItem key={c} value={c}>
                      {tl(`mail.category.${c}`)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>{t("assistant.importance")}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-40">
                <DropdownMenuRadioGroup
                  value={priority == null ? "" : String(priority)}
                  onValueChange={(v) => actions.onCorrect({ priority: Number(v) as Priority })}
                >
                  {[...PRIORITIES].reverse().map((p) => (
                    <DropdownMenuRadioItem key={p} value={String(p)}>
                      {priorityLabel(tl, p)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={isSpam ? actions.onNotSpam : actions.onSpam}>
              {isSpam ? t("act.notSpam") : t("assistant.isSpam")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <div className="space-y-2">
        {(triage?.summary || message.summary) && <p>{messageSummary(message, locale)}</p>}
        {!!triage?.keyPoints.length && (
          <ul className="list-disc space-y-0.5 pl-5">
            {texts.keyPoints.map((point, i) => (
              <li key={i}>{point}</li>
            ))}
          </ul>
        )}
        {triage?.deadline && (
          <p>
            <span className="font-medium">{t("assistant.deadline")}</span> {formatDay(triage.deadline, locale)}
          </p>
        )}
        {triage?.reason && (
          <p className="text-xs text-muted-foreground">
            {priority != null ? `${priorityLabel(tl, priority)} · ` : ""}{t("assistant.because")} {texts.reason}
          </p>
        )}
        {suggested === "rispondi" && (
          <Button variant="outline" size="sm" onClick={actions.onPrepare}>
            {t("assistant.prepare")}
          </Button>
        )}
        {suggested === "disiscriviti" && (
          <Button asChild variant="outline" size="sm">
            <Link href="/posta/iscrizioni">{t("assistant.unsubscribe")}</Link>
          </Button>
        )}
        {suggested === "archivia" && message.folderUse === "inbox" && (
          <Button variant="outline" size="sm" onClick={actions.onArchive}>
            {t("act.archive")}
          </Button>
        )}
        {suggested === "segnala_spam" && !isSpam && (
          <Button variant="outline" size="sm" onClick={actions.onSpam}>
            {t("assistant.reportSpam")}
          </Button>
        )}
      </div>
    </AssistantNote>
  );
}
