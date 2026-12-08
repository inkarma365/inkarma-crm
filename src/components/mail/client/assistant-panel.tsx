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
import { CATEGORIES, CATEGORY_LABELS, PRIORITIES, PRIORITY_LABELS, type Category, type Priority } from "@/domain/mail/types";
import type { ThreadMessage } from "@/server/mail/queries";
import { formatDay } from "./format";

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
  const [retrying, setRetrying] = useState(false);
  const { triage, triageStatus } = message;
  const category = message.category;
  const priority = message.priority as Priority | null;

  const retry = async () => {
    setRetrying(true);
    const result = await retriageAction(message.id).catch(() => null);
    setRetrying(false);
    if (!result?.ok) toast.error(result?.error ?? "Smistamento non riuscito: riprova tra poco.");
    actions.onRetried();
  };

  const waiting = triageStatus === "da_fare" || triageStatus === "in_corso";
  const failed = triageStatus === "errore" || (triageStatus === "saltato" && !category);

  if (retrying || (waiting && enabled)) {
    return (
      <AssistantNote>
        <p role="status" className="text-muted-foreground">
          L&apos;assistente sta leggendo…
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
          {triageStatus === "errore" ? "Smistamento non riuscito" : "Smistamento non eseguito"}
          <Button variant="outline" size="sm" onClick={() => void retry()}>
            Riprova
          </Button>
        </p>
      </AssistantNote>
    );
  }
  if (!triage && !category) return null;

  const isSpam = message.folderUse === "junk" || category === "spam";
  const suggested = triage?.suggestedAction;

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
              Correggi
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Categoria</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-48">
                <DropdownMenuRadioGroup value={category ?? ""} onValueChange={(v) => actions.onCorrect({ category: v as Category })}>
                  {CATEGORIES.map((c) => (
                    <DropdownMenuRadioItem key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Importanza</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-40">
                <DropdownMenuRadioGroup
                  value={priority == null ? "" : String(priority)}
                  onValueChange={(v) => actions.onCorrect({ priority: Number(v) as Priority })}
                >
                  {[...PRIORITIES].reverse().map((p) => (
                    <DropdownMenuRadioItem key={p} value={String(p)}>
                      {PRIORITY_LABELS[p]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={isSpam ? actions.onNotSpam : actions.onSpam}>
              {isSpam ? "Non è spam" : "È spam"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <div className="space-y-2">
        {(triage?.summary || message.summary) && <p>{message.summary ?? triage?.summary}</p>}
        {!!triage?.keyPoints.length && (
          <ul className="list-disc space-y-0.5 pl-5">
            {triage.keyPoints.map((point, i) => (
              <li key={i}>{point}</li>
            ))}
          </ul>
        )}
        {triage?.deadline && (
          <p>
            <span className="font-medium">Scadenza:</span> {formatDay(triage.deadline)}
          </p>
        )}
        {triage?.reason && (
          <p className="text-xs text-muted-foreground">
            {priority != null ? `${PRIORITY_LABELS[priority]} · ` : ""}perché: {triage.reason}
          </p>
        )}
        {suggested === "rispondi" && (
          <Button variant="outline" size="sm" onClick={actions.onPrepare}>
            Prepara risposta
          </Button>
        )}
        {suggested === "disiscriviti" && (
          <Button asChild variant="outline" size="sm">
            <Link href="/posta/iscrizioni">Disiscriviti</Link>
          </Button>
        )}
        {suggested === "archivia" && message.folderUse === "inbox" && (
          <Button variant="outline" size="sm" onClick={actions.onArchive}>
            Archivia
          </Button>
        )}
        {suggested === "segnala_spam" && !isSpam && (
          <Button variant="outline" size="sm" onClick={actions.onSpam}>
            Segnala come spam
          </Button>
        )}
      </div>
    </AssistantNote>
  );
}
