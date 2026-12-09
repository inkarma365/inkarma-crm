"use client";

import { CalendarPlus } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { EmailStatus } from "@/server/status";
import type { Translator } from "@/i18n/translate";
import type jobsStatus from "@/i18n/messages/jobs-status";
import { WhatsAppButton } from "./whatsapp-button";

/** The status namespace translator, passed in by the client caller (`useT(jobsStatus)`). */
export type StatusT = Translator<typeof jobsStatus.it>;

const EMAIL_RESULT_KEY: Record<EmailStatus, "emailSent" | "emailNoAddress" | "emailDisabled" | "emailError"> = {
  inviata: "emailSent",
  non_inviata_no_email: "emailNoAddress",
  disattivata: "emailDisabled",
  errore: "emailError",
};

const DURATION_MS = 12_000;
/** Left once the keyboard focus leaves the toast's buttons. */
const AFTER_FOCUS_MS = 6_000;

/** A second action next to WhatsApp, e.g. "Fissa il ritiro" after Pronto. */
export type StatusToastFollowUp = { label: string; onClick: () => void };

/**
 * The toast's buttons. While the focus is on them the toast stays (sonner would otherwise remove
 * it, focus included, after 12 s); `onKeep(false)` when the focus leaves.
 */
function ToastActions({ toastId, onKeep, children }: { toastId: string; onKeep: (keep: boolean) => void; children: ReactNode }) {
  return (
    <div
      data-status-toast={toastId}
      className="ml-auto flex shrink-0 flex-col items-stretch gap-1.5"
      onFocus={() => onKeep(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onKeep(false);
      }}
    >
      {children}
    </div>
  );
}

/**
 * Success toast after a status change (or a quote): email outcome + "Avvisa su WhatsApp".
 * Returns its id, for `focusStatusToast` (keyboard users: see status-menu.tsx).
 * `focusBack`: where the focus goes when one of the toast's actions removes it while focused
 * (default: the page's main region), so a keyboard user does not restart from the top.
 */
export function showStatusToast(
  t: StatusT,
  r: { eventId: string; label: string; emailStatus: EmailStatus; whatsappUrl: string | null },
  title: string = t("toast.statusTitle", { label: r.label }),
  followUp?: StatusToastFollowUp,
  focusBack?: () => HTMLElement | null,
): string {
  const id = `status-${r.eventId}`;
  /** Dismisses the toast; if the focus was in it, hands it to `focusBack` first. */
  const close = () => {
    const inToast = !!document.activeElement?.closest(`[data-status-toast="${id}"]`);
    if (inToast) {
      const back = focusBack?.() ?? document.getElementById("contenuto");
      back?.focus({ preventScroll: true });
    }
    toast.dismiss(id);
  };
  const emailLine = t(`toast.${EMAIL_RESULT_KEY[r.emailStatus]}`);
  const description = r.whatsappUrl ? emailLine : t("toast.whatsappMissing", { email: emailLine });
  let kept = false;
  const show = (duration: number) =>
    toast.success(title, {
      id,
      description,
      duration,
      action: (
        <ToastActions
          toastId={id}
          onKeep={(keep) => {
            if (keep === kept) return;
            kept = keep;
            show(keep ? Infinity : AFTER_FOCUS_MS); // same id: updated in place, focus stays
          }}
        >
          <WhatsAppButton url={r.whatsappUrl} eventId={r.eventId} size="sm" onDone={close} />
          {followUp && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-11 md:h-7"
              onClick={() => {
                close(); // before the dialog opens: it returns the focus there when it closes
                followUp.onClick();
              }}
            >
              <CalendarPlus aria-hidden />
              {followUp.label}
            </Button>
          )}
        </ToastActions>
      ),
    });
  show(DURATION_MS);
  return id;
}

/** Moves the focus to the toast's first enabled button (it may take a frame or two to render). */
export function focusStatusToast(id: string, fallback?: HTMLElement | null): void {
  let tries = 0;
  const attempt = () => {
    const btn = document.querySelector<HTMLElement>(`[data-status-toast="${id}"] button:not([disabled])`);
    if (btn) return btn.focus();
    if (++tries < 30) return void requestAnimationFrame(attempt);
    fallback?.focus();
  };
  attempt();
}
