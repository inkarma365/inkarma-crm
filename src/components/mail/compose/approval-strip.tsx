"use client";

import { ChevronDown, CircleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Postmark } from "@/components/mail/primitives";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { approveLabel, clockLabel, fromLocalInput, scheduleChoices, toLocalInput, whenLabel } from "./format";
import type { DraftSession, SessionState } from "./session";

/** Up to this far ahead the send is shown as a countdown; beyond it, as a scheduled time. */
export const COUNTDOWN_MAX_MS = 60_000;

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** «Invio tra 8 s · Annulla» with the draining bar; later times as «Programmata: parte domani…». */
export function ScheduledStatus({
  session,
  state,
  stamp = true,
}: {
  session: DraftSession;
  state: SessionState;
  stamp?: boolean;
}) {
  const now = useNow(250);
  const draft = state.draft!;
  const remaining = session.remainingMs(now);
  const total = draft.sendAt && draft.approvedAt ? draft.sendAt.getTime() - draft.approvedAt.getTime() : 0;
  const counting = draft.status === "programmata" && remaining > 0 && total <= COUNTDOWN_MAX_MS;
  const sending = draft.status === "in_invio" || remaining <= 0;
  const cancel = (
    <Button
      type="button"
      variant="outline"
      disabled={state.busy === "cancelling"}
      onClick={() => void session.cancelSend()}
      className="h-11 bg-card md:h-9"
    >
      {counting ? "Annulla" : "Annulla invio"}
    </Button>
  );
  return (
    <>
      {stamp && draft.approvedAt && <Postmark label="Approvata" time={clockLabel(draft.approvedAt)} />}
      {sending ? (
        <p className="text-sm font-medium">Invio in corso…</p>
      ) : counting ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-medium tabular-nums">Invio tra {Math.ceil(remaining / 1000)} s</span>
          <span aria-hidden className="h-1 w-32 overflow-hidden rounded-full bg-brand/20">
            <span
              className="block h-full bg-brand transition-[width] duration-300 ease-linear motion-reduce:transition-none"
              style={{ width: `${Math.max(0, Math.min(100, (remaining / total) * 100))}%` }}
            />
          </span>
          {cancel}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-medium">Programmata: parte {draft.sendAt ? whenLabel(draft.sendAt, new Date(now)) : "più tardi"}</span>
          {cancel}
        </div>
      )}
    </>
  );
}

/** One sentence per change of state, for screen readers (the ticking seconds stay silent). */
export function announcement(state: SessionState, remainingMs: number): string {
  const draft = state.draft;
  if (!draft) return "";
  if (draft.status === "programmata") {
    return remainingMs > COUNTDOWN_MAX_MS && draft.sendAt
      ? `Bozza approvata: parte ${whenLabel(draft.sendAt, new Date())}. Puoi annullare l'invio.`
      : "Bozza approvata: parte tra pochi secondi. Puoi annullare.";
  }
  if (draft.status === "in_invio") return "Invio in corso.";
  if (draft.status === "inviata") return draft.sentAt ? `Inviata alle ${clockLabel(draft.sentAt)}.` : "Inviata.";
  if (draft.status === "errore") return `Invio non riuscito. ${draft.error ?? ""}`;
  return "";
}

function ScheduleDialog({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (open: boolean) => void; onPick: (at: Date) => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const at = fromLocalInput(value);
            if (!at || at.getTime() <= Date.now()) return setError("Scegli un orario futuro");
            setError(null);
            onOpenChange(false);
            onPick(at);
          }}
          className="grid gap-3"
        >
          <DialogHeader>
            <DialogTitle>Invia più tardi</DialogTitle>
            <DialogDescription>La bozza è approvata adesso e parte all&apos;ora che scegli (ora italiana).</DialogDescription>
          </DialogHeader>
          <label className="grid gap-1.5 text-sm font-medium">
            Data e ora
            <Input
              type="datetime-local"
              required
              min={toLocalInput(new Date())}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="h-11 md:h-8"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" className="h-11 bg-brand text-brand-foreground hover:bg-brand/90 md:h-9">
              Approva e programma l&apos;invio
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Content of the perforated strip: approval, the wait for the send, or how it ended. */
export function ApprovalStrip({
  session,
  state,
  sentHref,
  onDiscard,
}: {
  session: DraftSession;
  state: SessionState;
  /** Where «Vedi in Inviata» leads. */
  sentHref: string;
  onDiscard: () => void;
}) {
  const [menu, setMenu] = useState<{ label: string; at: Date }[]>([]);
  const [picking, setPicking] = useState(false);
  const draft = state.draft!;

  if (draft.status === "programmata" || draft.status === "in_invio") return <ScheduledStatus session={session} state={state} />;

  if (draft.status === "inviata") {
    return (
      <>
        <Postmark label="Inviata" time={draft.sentAt ? clockLabel(draft.sentAt) : ""} />
        <p className="text-sm font-medium">
          {draft.sentAt ? `Inviata alle ${clockLabel(draft.sentAt)}` : "Inviata"} ·{" "}
          <Link href={sentHref} className="underline underline-offset-4">
            Vedi in Inviata
          </Link>
        </p>
        {draft.warning && <p className="w-full text-sm text-muted-foreground">{draft.warning}</p>}
      </>
    );
  }

  if (draft.status === "generazione") return <p className="text-sm text-muted-foreground">L&apos;assistente sta scrivendo…</p>;
  if (draft.status === "scartata") return <p className="text-sm text-muted-foreground">Bozza scartata.</p>;

  const unchecked = draft.aiNotes.filter((n) => !state.checked.has(n)).length;
  const blocked = state.conflict || !!state.busy || !!state.generation || state.uploading > 0;
  return (
    <>
      {draft.status === "errore" && (
        <div role="alert" className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">{draft.error ?? "Invio non riuscito."}</span>
          {draft.approvedById && (
            <Button type="button" variant="outline" disabled={blocked} onClick={() => void session.retrySend()} className="h-11 bg-card md:h-8">
              Riprova
            </Button>
          )}
        </div>
      )}
      <div className="flex items-center gap-1">
        <Button
          type="button"
          disabled={blocked}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          onClick={() => void session.approve()}
          className="h-11 gap-2.5 bg-brand px-4 text-[14.5px] font-semibold text-brand-foreground hover:bg-brand/90"
        >
          {state.busy === "approving" ? "Approvo…" : approveLabel(unchecked)}
          <kbd aria-hidden className="hidden rounded border border-current px-1 text-[11px] font-medium opacity-80 sm:inline">
            Ctrl ↵
          </kbd>
        </Button>
        <DropdownMenu
          onOpenChange={(open) => {
            if (open) setMenu(scheduleChoices(new Date()));
          }}
        >
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              disabled={blocked}
              aria-label="Invia più tardi…"
              className="h-11 w-11 border-brand/35 bg-transparent text-brand md:w-9"
            >
              <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuLabel>Approva e invia più tardi</DropdownMenuLabel>
            {menu.map((c) => (
              <DropdownMenuItem key={c.label} onSelect={() => void session.approve(c.at)}>
                {c.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={() => setPicking(true)}>Scegli data e ora…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="ml-auto flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          disabled={blocked || !state.dirty}
          onClick={() => void session.save()}
          className="h-11 text-muted-foreground md:h-9"
        >
          Salva bozza
        </Button>
        <Button type="button" variant="ghost" disabled={!!state.busy} onClick={onDiscard} className="h-11 text-muted-foreground md:h-9">
          Scarta
        </Button>
      </div>
      <ScheduleDialog open={picking} onOpenChange={setPicking} onPick={(at) => void session.approve(at)} />
    </>
  );
}
