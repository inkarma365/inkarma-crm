"use client";

import { ArrowRight, ChevronDown, Loader2, Send, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { isTerminal, STATUS_LABELS, STATUSES, suggestedNext, type Status } from "@/domain/status";
import { useHydrated } from "@/hooks/use-hydrated";
import { HIT_44 } from "@/lib/utils";
import { changeStatusAction } from "@/app/(app)/pratiche/[id]/actions";
import type { JobQuote } from "@/server/job-page";
import { QuoteDialog, RecordResponseDialog } from "./quote-card";
import { StatusDot } from "./status-badge";
import { focusStatusToast, showStatusToast } from "./status-toast";
import { useJobEvents } from "@/components/calendar/job-events";

/**
 * Header status actions: primary "→ <suggested next>" and the "Cambia stato" menu. Both open
 * the same confirm dialog (email switch); on success a toast offers "Avvisa su WhatsApp".
 * Routing: "Preventivo inviato" always opens the quote dialog (amount + description, quote
 * email); Approvato / Rifiutato while a quote awaits an answer open "Registra risposta".
 */
export function StatusActions({
  jobId,
  status,
  emailEnabled,
  customerEmail,
  clearsSecret,
  quote,
}: {
  jobId: string;
  status: Status;
  /** Template email switch per status (Impostazioni → Messaggi). */
  emailEnabled: Record<Status, boolean>;
  customerEmail: string | null;
  /** The job still holds an RD secret (cleared by terminal statuses). */
  clearsSecret: boolean;
  quote: JobQuote | null;
}) {
  const hydrated = useHydrated();
  const router = useRouter();
  const [target, setTarget] = useState<Status | null>(null);
  const [sendEmail, setSendEmail] = useState(true);
  const [pending, start] = useTransition();
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [recordDecision, setRecordDecision] = useState<"approve" | "reject" | null>(null);
  const next = suggestedNext(status);
  const jobEvents = useJobEvents();
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  /** Where the focus goes when the confirm dialog closes (see onCloseAutoFocus). */
  const returnFocus = useRef<{ opener: Element | null; toastId: string | null; keyboard: boolean }>({ opener: null, toastId: null, keyboard: false });

  function open(to: Status) {
    if (to === "preventivo_inviato") return setQuoteOpen(true);
    // mirrors manualStatusError on the server: from preventivo_inviato an answer must be recorded
    if ((to === "approvato" || to === "rifiutato") && status === "preventivo_inviato") {
      if (!quote) return setQuoteOpen(true); // legacy job without quote data: send one first
      return setRecordDecision(to === "approvato" ? "approve" : "reject");
    }
    returnFocus.current = { opener: document.activeElement, toastId: null, keyboard: false };
    setTarget(to);
    setSendEmail(emailEnabled[to] && !!customerEmail);
  }

  function confirm() {
    if (!target) return;
    const to = target;
    // confirmed from the keyboard: the toast's "Avvisa su WhatsApp" takes the focus afterwards
    returnFocus.current.keyboard = !!document.activeElement?.matches(":focus-visible");
    start(async () => {
      const r = await changeStatusAction(jobId, to, sendEmail, status);
      if (!r.ok) {
        toast.error(r.error);
        setTarget(null);
        router.refresh(); // e.g. changed meanwhile by someone else: show the current state
        return;
      }
      setTarget(null);
      // ready: offer the pickup appointment at the counter
      const followUp =
        to === "pronto" && jobEvents ? { label: "Fissa il ritiro", onClick: () => jobEvents.openNew("ritiro") } : undefined;
      const { opener } = returnFocus.current;
      returnFocus.current.toastId = showStatusToast(r, undefined, followUp, () =>
        opener instanceof HTMLElement && opener.isConnected ? opener : menuTriggerRef.current,
      );
    });
  }

  const others = STATUSES.filter((s) => s.key !== status);
  const emailDisabledReason = !customerEmail
    ? "Il cliente non ha un'email"
    : target && !emailEnabled[target]
      ? "Email disattivata per questo stato nelle impostazioni"
      : null;

  return (
    <div className="flex w-full gap-2 sm:w-auto" data-hydrated={hydrated}>
      {next && (
        <Button
          type="button"
          className="h-11 flex-1 sm:flex-none md:h-9"
          aria-label={next === "preventivo_inviato" ? undefined : `Passa a ${STATUS_LABELS[next]}`}
          disabled={!hydrated}
          onClick={() => open(next)}
        >
          {next === "preventivo_inviato" ? <Send aria-hidden /> : <ArrowRight aria-hidden />}
          {next === "preventivo_inviato" ? "Invia preventivo" : STATUS_LABELS[next]}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={menuTriggerRef}
            type="button"
            variant="outline"
            className={next ? "h-11 md:h-9" : "h-11 flex-1 sm:flex-none md:h-9"}
            disabled={!hydrated}
          >
            Cambia stato
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuLabel className="text-xs text-muted-foreground">Passa a…</DropdownMenuLabel>
          {others.map((s) => (
            <DropdownMenuItem key={s.key} className="min-h-11 md:min-h-8" onSelect={() => open(s.key)}>
              <StatusDot status={s.key} />
              {s.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <QuoteDialog
        open={quoteOpen}
        onOpenChange={setQuoteOpen}
        jobId={jobId}
        status={status}
        current={quote}
        customerEmail={customerEmail}
      />
      {quote && (
        <RecordResponseDialog
          open={recordDecision !== null}
          onOpenChange={(o) => !o && setRecordDecision(null)}
          jobId={jobId}
          quote={quote}
          initialDecision={recordDecision ?? undefined}
          emailEnabled={emailEnabled}
          customerEmail={customerEmail}
        />
      )}

      <AlertDialog open={target !== null} onOpenChange={(o) => !o && !pending && setTarget(null)}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            // a menu item opened it and is gone: never drop the focus on <body>
            e.preventDefault();
            const { opener, toastId, keyboard } = returnFocus.current;
            const back = opener instanceof HTMLElement && opener.isConnected ? opener : menuTriggerRef.current;
            if (toastId && keyboard) focusStatusToast(toastId, back);
            else back?.focus();
          }}
        >
          {target && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Passare a «{STATUS_LABELS[target]}»?</AlertDialogTitle>
                <AlertDialogDescription>
                  Da «{STATUS_LABELS[status]}» a «{STATUS_LABELS[target]}». Il cambio resta nella cronologia.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
                <div className="min-w-0 space-y-0.5">
                  <Label htmlFor="status-send-email">Invia email al cliente</Label>
                  <p className="truncate text-xs text-muted-foreground">
                    {emailDisabledReason ?? customerEmail}
                  </p>
                </div>
                <Switch
                  id="status-send-email"
                  checked={sendEmail}
                  onCheckedChange={setSendEmail}
                  disabled={!!emailDisabledReason || pending}
                  className={HIT_44}
                />
              </div>
              {clearsSecret && isTerminal(target) && (
                <p className="flex gap-2 text-sm text-amber-700 dark:text-amber-400">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  La password del cliente verrà cancellata definitivamente.
                </p>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel className="h-11 md:h-9" disabled={pending}>
                  Annulla
                </AlertDialogCancel>
                {/* plain Button: AlertDialogAction would close the dialog before the action resolves */}
                <Button type="button" className="h-11 md:h-9" onClick={confirm} disabled={pending}>
                  {pending && <Loader2 className="animate-spin" aria-hidden />}
                  Conferma
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
