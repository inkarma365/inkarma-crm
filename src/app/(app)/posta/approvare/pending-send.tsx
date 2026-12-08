"use client";

import { useEffect } from "react";
import { announcement, ScheduledStatus } from "@/components/mail/compose/approval-strip";
import { clockLabel } from "@/components/mail/compose/format";
import type { DraftSession } from "@/components/mail/compose/session";
import { useDraftSession } from "@/components/mail/compose/use-draft-session";
import { Button } from "@/components/ui/button";
import { displayName } from "@/domain/mail/addresses";

/** An approved draft that left the desk: still cancellable until its time. */
export function PendingSend({ session, onReopen, onDone }: { session: DraftSession; onReopen: () => void; onDone: () => void }) {
  const state = useDraftSession(session);
  const draft = state.draft;
  const sent = draft?.status === "inviata";

  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(onDone, 6000);
    return () => clearTimeout(timer);
  }, [sent, onDone]);

  if (!draft) return null;
  const to = draft.to.map(displayName).join(", ");
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-2.5 text-sm">
      <p className="min-w-0 flex-1 basis-52 truncate">
        <span className="font-medium">{draft.subject || "(senza oggetto)"}</span>
        {to && <span className="text-muted-foreground"> · a {to}</span>}
      </p>
      {draft.status === "programmata" || draft.status === "in_invio" ? (
        <ScheduledStatus session={session} state={state} stamp={false} />
      ) : sent ? (
        <p className="font-medium">{draft.sentAt ? `Inviata alle ${clockLabel(draft.sentAt)}` : "Inviata"}</p>
      ) : (
        <>
          <p className="text-destructive">{draft.error ?? "Non inviata."}</p>
          <Button type="button" variant="outline" className="h-11 md:h-8" onClick={onReopen}>
            Riapri la bozza
          </Button>
        </>
      )}
      {state.error && (
        <p role="alert" className="w-full text-destructive">
          {state.error}
        </p>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement(state, session.remainingMs())}
      </p>
    </li>
  );
}
