"use client";

import { Check, Loader2, MessageCircle, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { approveActionAction, rejectActionAction } from "@/app/(app)/approvazioni/actions";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/approvals";

/**
 * "Approva e invia" / "Rifiuta". The server decides who may and whether the request is still open;
 * a refusal comes back as a sentence. After approving a status change the WhatsApp link, if there is
 * one, is shown here: opening it is the person's own act. The component stays mounted when the page
 * refreshes into the decided state (`open` false), so that link does not vanish.
 */
export function ActionButtons({ id, open }: { id: string; open: boolean }) {
  const t = useT(messages);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [whatsapp, setWhatsapp] = useState<string | null>(null);

  const decide = (run: typeof approveActionAction, doneMessage: string) =>
    start(async () => {
      const r = await run(id);
      if (!r.ok) {
        toast.error(r.error);
      } else if (r.outcome === "failed") {
        toast.error(r.error ?? t("buttons.sendFailed"));
      } else {
        toast.success(doneMessage);
        setWhatsapp(r.whatsappUrl);
      }
      router.refresh();
    });

  if (whatsapp) {
    return (
      <Button asChild variant="outline" className="h-11 md:h-9">
        <a href={whatsapp} target="_blank" rel="noopener noreferrer">
          <MessageCircle aria-hidden />
          {t("buttons.whatsapp")}
        </a>
      </Button>
    );
  }
  if (!open) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" className="h-11 md:h-9" disabled={pending} onClick={() => decide(approveActionAction, t("buttons.approved"))}>
        {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Check aria-hidden />}
        {t("buttons.approve")}
      </Button>
      <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending} onClick={() => decide(rejectActionAction, t("buttons.rejected"))}>
        <X aria-hidden />
        {t("buttons.reject")}
      </Button>
    </div>
  );
}
