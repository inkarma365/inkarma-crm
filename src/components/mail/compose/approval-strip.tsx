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
import { useLocale, useT } from "@/i18n/client";
import type { Locale } from "@/i18n/locales";
import mailCompose from "@/i18n/messages/mail-compose";
import { tFor } from "@/i18n/translate";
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
  const t = useT(mailCompose);
  const locale = useLocale();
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
      {counting ? t("strip.cancel") : t("strip.cancelSend")}
    </Button>
  );
  return (
    <>
      {stamp && draft.approvedAt && <Postmark label={t("strip.approved")} time={clockLabel(draft.approvedAt)} />}
      {sending ? (
        <p className="text-sm font-medium">{t("strip.sending")}</p>
      ) : counting ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-medium tabular-nums">{t("strip.sendIn", { seconds: Math.ceil(remaining / 1000) })}</span>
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
          <span className="font-medium">
            {t("strip.scheduled", { when: draft.sendAt ? whenLabel(draft.sendAt, new Date(now), locale) : t("strip.later") })}
          </span>
          {cancel}
        </div>
      )}
    </>
  );
}

/** One sentence per change of state, for screen readers (the ticking seconds stay silent). */
export function announcement(state: SessionState, remainingMs: number, locale: Locale = "it"): string {
  const t = tFor(mailCompose, locale);
  const draft = state.draft;
  if (!draft) return "";
  if (draft.status === "programmata") {
    return remainingMs > COUNTDOWN_MAX_MS && draft.sendAt
      ? t("strip.announceApprovedAt", { when: whenLabel(draft.sendAt, new Date(), locale) })
      : t("strip.announceSoon");
  }
  if (draft.status === "in_invio") return t("strip.announceSending");
  if (draft.status === "inviata") return draft.sentAt ? t("strip.announceSentAt", { time: clockLabel(draft.sentAt) }) : t("strip.announceSent");
  if (draft.status === "errore") return t("strip.announceFailed", { error: draft.error ?? "" });
  return "";
}

function ScheduleDialog({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (open: boolean) => void; onPick: (at: Date) => void }) {
  const t = useT(mailCompose);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const at = fromLocalInput(value);
            if (!at || at.getTime() <= Date.now()) return setError(t("strip.pickFuture"));
            setError(null);
            onOpenChange(false);
            onPick(at);
          }}
          className="grid gap-3"
        >
          <DialogHeader>
            <DialogTitle>{t("strip.sendLater")}</DialogTitle>
            <DialogDescription>{t("strip.sendLaterDescription")}</DialogDescription>
          </DialogHeader>
          <label className="grid gap-1.5 text-sm font-medium">
            {t("strip.dateTime")}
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
              {t("strip.approveSchedule")}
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
  const t = useT(mailCompose);
  const locale = useLocale();
  const [menu, setMenu] = useState<{ label: string; at: Date }[]>([]);
  const [picking, setPicking] = useState(false);
  const draft = state.draft!;

  if (draft.status === "programmata" || draft.status === "in_invio") return <ScheduledStatus session={session} state={state} />;

  if (draft.status === "inviata") {
    return (
      <>
        <Postmark label={t("strip.sent")} time={draft.sentAt ? clockLabel(draft.sentAt) : ""} />
        <p className="text-sm font-medium">
          {draft.sentAt ? t("strip.sentAt", { time: clockLabel(draft.sentAt) }) : t("strip.sent")} ·{" "}
          <Link href={sentHref} className="underline underline-offset-4">
            {t("strip.viewSent")}
          </Link>
        </p>
        {draft.warning && <p className="w-full text-sm text-muted-foreground">{draft.warning}</p>}
      </>
    );
  }

  if (draft.status === "generazione") return <p className="text-sm text-muted-foreground">{t("strip.writing")}</p>;
  if (draft.status === "scartata") return <p className="text-sm text-muted-foreground">{t("strip.discarded")}</p>;

  const unchecked = draft.aiNotes.filter((n) => !state.checked.has(n)).length;
  const blocked = state.conflict || !!state.busy || !!state.generation || state.uploading > 0;
  return (
    <>
      {draft.status === "errore" && (
        <div role="alert" className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">{draft.error ?? t("strip.sendFailed")}</span>
          {draft.approvedById && (
            <Button type="button" variant="outline" disabled={blocked} onClick={() => void session.retrySend()} className="h-11 bg-card md:h-8">
              {t("strip.retry")}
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
          {state.busy === "approving" ? t("strip.approving") : approveLabel(unchecked, locale)}
          <kbd aria-hidden className="hidden rounded border border-current px-1 text-[11px] font-medium opacity-80 sm:inline">
            {t("strip.ctrlEnter")}
          </kbd>
        </Button>
        <DropdownMenu
          onOpenChange={(open) => {
            if (open) setMenu(scheduleChoices(new Date(), locale));
          }}
        >
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              disabled={blocked}
              aria-label={t("strip.sendLaterAria")}
              className="h-11 w-11 border-brand/35 bg-transparent text-brand md:w-9"
            >
              <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuLabel>{t("strip.approveLater")}</DropdownMenuLabel>
            {menu.map((c) => (
              <DropdownMenuItem key={c.label} onSelect={() => void session.approve(c.at)}>
                {c.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={() => setPicking(true)}>{t("strip.pickDate")}</DropdownMenuItem>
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
          {t("strip.saveDraft")}
        </Button>
        <Button type="button" variant="ghost" disabled={!!state.busy} onClick={onDiscard} className="h-11 text-muted-foreground md:h-9">
          {t("strip.discard")}
        </Button>
      </div>
      <ScheduleDialog open={picking} onOpenChange={setPicking} onPick={(at) => void session.approve(at)} />
    </>
  );
}
