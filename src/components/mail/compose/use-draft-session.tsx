"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { UnsavedGuard } from "@/components/shell/unsaved-guard";
import { announceDrafts, draftApi } from "./api";
import { COUNTDOWN_MAX_MS } from "./approval-strip";
import { DraftSession, type GenerationTarget, type SessionEvent, type SessionState } from "./session";
import type { DraftView } from "./types";

export function createDraftSession(options: {
  draft: DraftView | null;
  now?: number;
  target?: GenerationTarget;
  onEvent?: (event: SessionEvent, draft: DraftView | null) => void;
}): DraftSession {
  return new DraftSession({
    ...options,
    api: draftApi,
    onEvent: (event, draft) => {
      if (event !== "saved") announceDrafts();
      if (event === "sent") toast.success(`Inviata${draft?.subject ? `: ${draft.subject}` : ""}`);
      if (event === "failed") toast.error(draft?.error ?? "Invio non riuscito");
      options.onEvent?.(event, draft);
    },
  });
}

/** Keeps a session alive while its screen is mounted, and keeps «Annulla» within reach afterwards. */
export function useDraftSession(session: DraftSession): SessionState {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);

  useEffect(() => {
    session.attach();
    return () => {
      session.detach();
      // deferred: React's development remount attaches again right away
      setTimeout(() => {
        if (session.isAttached()) return;
        const { draft } = session.getSnapshot();
        const remaining = session.remainingMs();
        if (draft?.status !== "programmata" || remaining <= 0 || remaining > COUNTDOWN_MAX_MS) return;
        toast(`Invio tra pochi secondi${draft.subject ? `: ${draft.subject}` : ""}`, {
          duration: remaining,
          action: {
            label: "Annulla invio",
            onClick: () =>
              void session.cancelSend().then((ok) => {
                if (ok) toast("Invio annullato: l'email è tornata in bozza");
                else toast.error(session.getSnapshot().error ?? "Non è più possibile annullare");
              }),
          },
        });
      }, 0);
    };
  }, [session]);

  return state;
}

const busyWith = (s: SessionState) => s.dirty || s.saving || s.uploading > 0 || !!s.generation;

/**
 * Reload and closing the tab warn while something is not on the server yet. Moving inside the CRM
 * saves on the way out, so it only asks when saving is not possible (error or conflict).
 */
export function SessionGuard({ state, fallbackHref }: { state: SessionState; fallbackHref?: string }) {
  const [warn, stuck] = [busyWith(state), state.dirty && (!!state.saveError || state.conflict)];
  useEffect(() => {
    if (!warn) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [warn]);
  const [armed, setArmed] = useState(false);
  if (stuck && !armed) setArmed(true);
  // stays mounted once used, so that it can take its history entry back
  return armed ? <UnsavedGuard dirty={stuck} fallbackHref={fallbackHref} /> : null;
}
