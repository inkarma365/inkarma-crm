"use client";

import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { draftPanelAction } from "@/app/(app)/posta/compose-actions";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { DraftKind } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import mailCompose from "@/i18n/messages/mail-compose";
import { tFor } from "@/i18n/translate";
import { DRAFTS_EVENT } from "./api";
import { COMPOSE_EVENT, type ComposeRequest } from "./compose-dock";
import { isInDock, subscribeDock } from "./dock-store";
import { DraftEditor } from "./draft-editor";
import { GenerationPanel, GenerationProgress } from "./generation-panel";
import { draftMemory, pendingFlush, type DraftSession } from "./session";
import type { ComposeAccount, ComposeContext } from "./types";
import { createDraftSession } from "./use-draft-session";

export type DraftPanelProps = {
  messageId: string;
  accountId: string;
  threadId: string;
  /** Open an existing draft instead of the generation panel. */
  draftId?: string;
};

type Loaded =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; context: ComposeContext; session: DraftSession | null };

/** «Prepara risposta» / «Bozza dell'assistente» under the open email (UX.md §2–3). */
export function DraftPanel(props: DraftPanelProps) {
  return <Panel key={`${props.messageId}:${props.draftId ?? ""}`} {...props} />;
}

function Panel({ messageId, accountId, threadId, draftId }: DraftPanelProps) {
  const t = useT(mailCompose);
  const locale = useLocale();
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  /** The session writing a first draft from the instructions. */
  const [writing, setWriting] = useState<DraftSession | null>(null);

  const shown = loaded.status === "ready" ? loaded.session : null;
  const session = writing ?? shown;
  const sessionDraftId = useSyncExternalStore(
    session?.subscribe ?? noSubscription,
    () => session?.getSnapshot().draft?.id ?? null,
    () => null,
  );
  const inDock = useSyncExternalStore(
    subscribeDock,
    () => !!sessionDraftId && isInDock(sessionDraftId),
    () => false,
  );

  useEffect(() => {
    let current = true;
    void (async () => {
      if (draftId) await pendingFlush(draftId);
      const reply = await draftPanelAction({ messageId, threadId, draftId }).catch(() => null);
      if (!current) return;
      if (!reply?.ok) return setLoaded({ status: "error", error: reply?.error ?? tFor(mailCompose, locale)("errors.offline") });
      setWriting(null);
      setLoaded({
        status: "ready",
        context: reply.context,
        session: reply.draft ? createDraftSession({ draft: reply.draft, now: reply.now, locale }) : null,
      });
    })();
    return () => {
      current = false;
    };
  }, [messageId, threadId, draftId, attempt, locale]);

  // a draft made or thrown away elsewhere (composer window, the assistant on its own)
  useEffect(() => {
    const onDrafts = () => {
      const state = session?.getSnapshot();
      if (!state || state.discarded) setAttempt((n) => n + 1);
    };
    window.addEventListener(DRAFTS_EVENT, onDrafts);
    return () => window.removeEventListener(DRAFTS_EVENT, onDrafts);
  }, [session]);

  // about to open in a window: save first, so the window reads the latest text
  useEffect(() => {
    const onCompose = (e: Event) => {
      const request = (e as CustomEvent<ComposeRequest>).detail;
      const id = session?.getSnapshot().draft?.id;
      // registered as a pending flush: the window waits for it before reading the draft
      if (id && (request.draftId === id || request.replyToMessageId === messageId)) void session!.flush();
    };
    window.addEventListener(COMPOSE_EVENT, onCompose, true);
    return () => window.removeEventListener(COMPOSE_EVENT, onCompose, true);
  }, [session, messageId]);

  // the window was closed: read the draft again
  const wasInDock = useRef(false);
  useEffect(() => {
    if (wasInDock.current && !inDock) {
      const id = sessionDraftId;
      void (id ? pendingFlush(id) : Promise.resolve()).then(() => setAttempt((n) => n + 1));
    }
    wasInDock.current = inDock;
  }, [inDock, sessionDraftId]);

  if (loaded.status === "loading") {
    return (
      <div data-draft-panel aria-busy="true" className="grid gap-2 rounded-[14px] border bg-card p-4">
        <span className="sr-only">{t("panel.loading")}</span>
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  if (loaded.status === "error") {
    return (
      <div data-draft-panel role="alert" className="flex flex-wrap items-center gap-3 rounded-[14px] border bg-card p-4 text-sm">
        <span className="min-w-0 flex-1">{t("panel.failed", { error: loaded.error })}</span>
        <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => setAttempt((n) => n + 1)}>
          {t("strip.retry")}
        </Button>
      </div>
    );
  }

  const account = loaded.context.accounts.find((a) => a.id === accountId);
  return (
    <div data-draft-panel className="min-w-0">
      {inDock ? (
        <p className="rounded-[14px] border border-dashed p-4 text-sm text-muted-foreground">
          {t("panel.inDock")}
        </p>
      ) : shown ? (
        <DraftEditor key={sessionDraftId} session={shown} context={loaded.context} />
      ) : !loaded.context.aiConfigured ? (
        <p className="text-sm text-muted-foreground">{t("panel.aiNotConfigured")}</p>
      ) : account && !account.aiEnabled ? (
        <p className="text-sm text-muted-foreground">{t("panel.aiOff")}</p>
      ) : account ? (
        <FirstDraft
          account={account}
          context={loaded.context}
          session={writing}
          onStart={() => {
            const next = createDraftSession({ draft: null, target: { messageId, accountId }, locale });
            setWriting(next);
            return next;
          }}
        />
      ) : null}
    </div>
  );
}

const noSubscription = () => () => {};

/** The button, then the instructions, then the first draft as it is written. */
function FirstDraft({
  account,
  context,
  session,
  onStart,
}: {
  account: ComposeAccount;
  context: ComposeContext;
  session: DraftSession | null;
  onStart: () => DraftSession;
}) {
  const t = useT(mailCompose);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<DraftKind>("risposta");
  const [instructions, setInstructions] = useState("");
  const state = useSyncExternalStore(
    session?.subscribe ?? noSubscription,
    () => session?.getSnapshot() ?? null,
    () => null,
  );

  if (session && state?.draft) {
    draftMemory(state.draft.id).instructions ??= instructions;
    return <DraftEditor session={session} context={context} showInstructions />;
  }

  if (!open) {
    return (
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full justify-center border-brand/40 text-brand hover:text-brand sm:w-auto"
        data-mail-prepare
        onClick={() => setOpen(true)}
      >
        <Sparkles aria-hidden />
        {t("panel.prepareWith")}
      </Button>
    );
  }

  return (
    <section aria-label={t("panel.prepare")} className="grid gap-3 rounded-[14px] border bg-card p-4">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-brand">
        <Sparkles aria-hidden className="size-3.5" />
        {t("panel.prepare")}
      </h3>
      {state?.generationError && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {state.generationError}
        </p>
      )}
      {state?.generation && <GenerationProgress generation={state.generation} onStop={() => session!.stopGeneration()} />}
      <div className={state?.generation ? "hidden" : undefined}>
        <GenerationPanel
          account={account}
          kind={kind}
          onKind={setKind}
          instructions={instructions}
          onInstructions={setInstructions}
          submitLabel={t("panel.write")}
          autoFocus
          onCancel={() => setOpen(false)}
          onSubmit={(params) => {
            // a failed first attempt leaves nothing behind: start clean
            const target = session && !session.getSnapshot().draft ? session : onStart();
            void target.generate(params);
          }}
        />
      </div>
    </section>
  );
}
