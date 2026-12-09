"use client";

import { ArrowRight, ChevronDown, Loader2, Send } from "lucide-react";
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
import { STATUSES, suggestedNext, type Status } from "@/domain/status";
import { useHydrated } from "@/hooks/use-hydrated";
import { HIT_44 } from "@/lib/utils";
import { changeStatusAction } from "@/app/(app)/progetti/[id]/actions";
import type { JobQuote } from "@/server/job-page";
import { QuoteDialog, RecordResponseDialog } from "./quote-card";
import { StatusDot } from "./status-badge";
import { focusStatusToast, showStatusToast } from "./status-toast";
import { useJobEvents } from "@/components/calendar/job-events";
import { useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import labels from "@/i18n/messages/labels";
import jobsStatus from "@/i18n/messages/jobs-status";

/**
 * Header status actions: primary "→ <suggested next>" and the "Cambia stato" menu. Both open
 * the same confirm dialog (email switch); on success a toast offers "Avvisa su WhatsApp".
 * Routing: "Proposta inviata" always opens the quote dialog (amount + description, quote
 * email); Approvato / Rifiutato while a quote awaits an answer open "Registra risposta".
 */
export function StatusActions({
  jobId,
  status,
  emailEnabled,
  customerEmail,
  quote,
  attachPdfByDefault,
  vatRate,
}: {
  jobId: string;
  status: Status;
  /** Template email switch per status (Impostazioni → Messaggi). */
  emailEnabled: Record<Status, boolean>;
  customerEmail: string | null;
  quote: JobQuote | null;
  attachPdfByDefault: boolean;
  vatRate: number;
}) {
  const hydrated = useHydrated();
  const t = useT(jobsStatus);
  const tl = useT(labels);
  const tc = useT(common);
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
    if (to === "proposta_inviata") return setQuoteOpen(true);
    // mirrors manualStatusError on the server: from proposta_inviata an answer must be recorded
    if ((to === "approvato" || to === "rifiutato") && status === "proposta_inviata") {
      if (!quote) return setQuoteOpen(true); // no quote data: send one first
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
      // online: offer to schedule the delivery
      const followUp =
        to === "online" && jobEvents ? { label: t("toast.followUpDelivery"), onClick: () => jobEvents.openNew("consegna") } : undefined;
      const { opener } = returnFocus.current;
      returnFocus.current.toastId = showStatusToast(t, r, undefined, followUp, () =>
        opener instanceof HTMLElement && opener.isConnected ? opener : menuTriggerRef.current,
      );
    });
  }

  const others = STATUSES.filter((s) => s.key !== status);
  const emailDisabledReason = !customerEmail
    ? t("menu.emailNoAddress")
    : target && !emailEnabled[target]
      ? t("menu.emailOffForStatus")
      : null;

  return (
    <div className="flex w-full gap-2 sm:w-auto" data-hydrated={hydrated}>
      {next && (
        <Button
          type="button"
          className="h-11 flex-1 sm:flex-none md:h-9"
          aria-label={next === "proposta_inviata" ? undefined : t("menu.nextAria", { status: tl(`status.${next}`) })}
          disabled={!hydrated}
          onClick={() => open(next)}
        >
          {next === "proposta_inviata" ? <Send aria-hidden /> : <ArrowRight aria-hidden />}
          {next === "proposta_inviata" ? t("menu.sendProposal") : tl(`status.${next}`)}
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
            {t("menu.changeStatus")}
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuLabel className="text-xs text-muted-foreground">{t("menu.moveTo")}</DropdownMenuLabel>
          {others.map((s) => (
            <DropdownMenuItem key={s.key} className="min-h-11 md:min-h-8" onSelect={() => open(s.key)}>
              <StatusDot status={s.key} />
              {tl(`status.${s.key}`)}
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
        attachPdfByDefault={attachPdfByDefault}
        vatRate={vatRate}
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
                <AlertDialogTitle>{t("dialog.title", { to: tl(`status.${target}`) })}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t("dialog.description", { from: tl(`status.${status}`), to: tl(`status.${target}`) })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
                <div className="min-w-0 space-y-0.5">
                  <Label htmlFor="status-send-email">{t("dialog.sendEmail")}</Label>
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
              <AlertDialogFooter>
                <AlertDialogCancel className="h-11 md:h-9" disabled={pending}>
                  {tc("cancel")}
                </AlertDialogCancel>
                {/* plain Button: AlertDialogAction would close the dialog before the action resolves */}
                <Button type="button" className="h-11 md:h-9" onClick={confirm} disabled={pending}>
                  {pending && <Loader2 className="animate-spin" aria-hidden />}
                  {tc("confirm")}
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
