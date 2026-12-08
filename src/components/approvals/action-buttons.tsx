"use client";

import { Check, Loader2, MessageCircle, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { approveActionAction, rejectActionAction } from "@/app/(app)/approvazioni/actions";
import { Button } from "@/components/ui/button";

/**
 * "Approva e invia" / "Rifiuta". The server decides who may and whether the request is still open;
 * a refusal comes back as a sentence. After approving a status change the WhatsApp link, if there is
 * one, is shown here: opening it is the person's own act. The component stays mounted when the page
 * refreshes into the decided state (`open` false), so that link does not vanish.
 */
export function ActionButtons({ id, open }: { id: string; open: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [whatsapp, setWhatsapp] = useState<string | null>(null);

  const decide = (run: typeof approveActionAction, doneMessage: string) =>
    start(async () => {
      const r = await run(id);
      if (!r.ok) {
        toast.error(r.error);
      } else if (r.outcome === "failed") {
        toast.error(r.error ?? "L'invio non è riuscito");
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
          Apri WhatsApp
        </a>
      </Button>
    );
  }
  if (!open) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" className="h-11 md:h-9" disabled={pending} onClick={() => decide(approveActionAction, "Richiesta approvata")}>
        {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Check aria-hidden />}
        Approva e invia
      </Button>
      <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending} onClick={() => decide(rejectActionAction, "Richiesta rifiutata")}>
        <X aria-hidden />
        Rifiuta
      </Button>
    </div>
  );
}
