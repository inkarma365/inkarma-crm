"use client";

import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { markWhatsAppClickedAction } from "@/app/(app)/progetti/[id]/actions";
import { useT } from "@/i18n/client";
import jobsStatus from "@/i18n/messages/jobs-status";

/**
 * "Avvisa su WhatsApp": opens the prefilled wa.me chat in a new tab and records the click on
 * the status event. Disabled with a tooltip when the customer's number is missing/invalid.
 * Has its own TooltipProvider because it is also rendered inside toasts (outside the app shell).
 */
export function WhatsAppButton({
  url,
  eventId,
  className,
  size = "default",
  onDone,
  showReason = false,
}: {
  url: string | null;
  eventId: string;
  className?: string;
  size?: "default" | "sm";
  onDone?: () => void;
  /** Disabled state: also print the reason as text (touch users never see tooltips). */
  showReason?: boolean;
}) {
  const t = useT(jobsStatus);
  const classes = cn(size === "sm" ? "h-11 md:h-8" : "h-11 md:h-9", className);
  if (!url) {
    const reasonId = `wa-reason-${eventId}`;
    return (
      <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              {/* disabled buttons get no pointer events: the wrapper carries the tooltip */}
              <span tabIndex={0} className="inline-flex rounded-md" aria-describedby={showReason ? reasonId : undefined}>
                <Button type="button" variant="outline" size={size} disabled className={classes}>
                  <MessageCircle aria-hidden />
                  {t("whatsapp.button")}
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{t("whatsapp.unavailable")}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
        {showReason && (
          <span id={reasonId} className="text-xs text-muted-foreground">
            {t("whatsapp.unavailable")}
          </span>
        )}
      </span>
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      className={cn("border-emerald-600/40 text-emerald-700 hover:text-emerald-800 dark:text-emerald-400", classes)}
      onClick={() => {
        window.open(url, "_blank", "noopener,noreferrer");
        markWhatsAppClickedAction(eventId).catch(() => {});
        onDone?.();
      }}
    >
      <MessageCircle aria-hidden />
      {t("whatsapp.button")}
    </Button>
  );
}
