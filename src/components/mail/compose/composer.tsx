"use client";

import { useEffect, useRef, useState } from "react";
import { openDraftAction } from "@/app/(app)/posta/compose-actions";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale, useT } from "@/i18n/client";
import mailCompose from "@/i18n/messages/mail-compose";
import { tFor } from "@/i18n/translate";
import { announceDrafts } from "./api";
import type { ComposeRequest } from "./dock-logic";
import { DraftEditor } from "./draft-editor";
import { pendingFlush, type DraftSession } from "./session";
import type { ComposeContext, DraftView } from "./types";
import { createDraftSession } from "./use-draft-session";

export type OpenedDraft = {
  session: DraftSession;
  context: ComposeContext;
  draft: DraftView;
  /** Made for this composer: closed untouched, it is thrown away. */
  created: boolean;
};

/** A draft the composer made and nobody changed: leaving it behind would only pile up empty drafts. */
export function isUntouched({ created, draft, session }: OpenedDraft): boolean {
  const state = session.getSnapshot();
  return created && !state.discarded && state.draft?.version === draft.version && !state.dirty && !state.uploading && !state.generation;
}

type State = { status: "loading" } | { status: "error"; error: string } | ({ status: "ready" } & OpenedDraft);

/** Opens (or creates) the draft a composer was asked for and shows its editor. */
export function Composer({
  request,
  onOpened,
  onDiscarded,
  fallbackHref,
}: {
  request: ComposeRequest;
  onOpened?: (opened: OpenedDraft) => void;
  onDiscarded: () => void;
  fallbackHref?: string;
}) {
  const t = useT(mailCompose);
  const locale = useLocale();
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  // one request per attempt: a second run of the effect must not create a second draft
  const pending = useRef<{ attempt: number; reply: ReturnType<typeof openDraftAction> } | null>(null);
  const callbacks = useRef({ onOpened, onDiscarded });
  useEffect(() => {
    callbacks.current = { onOpened, onDiscarded };
  });

  useEffect(() => {
    let current = true;
    if (pending.current?.attempt !== attempt) {
      pending.current = {
        attempt,
        reply: (async () => {
          // a reply opened by its email may be the draft a reading pane is saving right now
          await pendingFlush(request.draftId);
          return openDraftAction(request);
        })(),
      };
    }
    void pending.current.reply
      .catch(() => null)
      .then((reply) => {
        if (!current) return;
        if (!reply?.ok) return setState({ status: "error", error: reply?.error ?? tFor(mailCompose, locale)("errors.offline") });
        const session = createDraftSession({
          draft: reply.draft,
          now: reply.now,
          locale,
          onEvent: (event) => {
            if (event === "discarded") callbacks.current.onDiscarded();
          },
        });
        const opened = { session, context: reply.context, draft: reply.draft, created: reply.created };
        setState({ status: "ready", ...opened });
        callbacks.current.onOpened?.(opened);
        // the panel under that email must learn there is a draft now
        if (reply.created) announceDrafts();
      });
    return () => {
      current = false;
    };
  }, [request, attempt, locale]);

  if (state.status === "loading") {
    return (
      <div aria-busy="true" className="grid h-full content-start gap-3 rounded-[14px] border bg-card p-4">
        <span className="sr-only">{t("composer.opening")}</span>
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div role="alert" className="grid h-full content-start justify-items-start gap-3 rounded-[14px] border bg-card p-4 text-sm">
        <p>{t("composer.failed", { error: state.error })}</p>
        <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => setAttempt((n) => n + 1)}>
          {t("strip.retry")}
        </Button>
      </div>
    );
  }
  return <DraftEditor session={state.session} context={state.context} fill autoFocus fallbackHref={fallbackHref} />;
}
