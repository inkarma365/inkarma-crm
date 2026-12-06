"use client";

import { FileText, Loader2, Mail, Printer, X } from "lucide-react";
import { useEffect, useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { sendReceiptEmailAction } from "@/app/(app)/progetti/[id]/actions";
import { Button } from "@/components/ui/button";
import { NO_EMAIL, receiptPath } from "@/domain/documents";
import { useHydrated } from "@/hooks/use-hydrated";

/**
 * "Scheda progetto": the PDF opens in a new tab and can be emailed to the customer (disabled, with
 * the reason, when the customer has no email).
 */
export function DocumentsCard({ jobId, customerEmail }: { jobId: string; customerEmail: string | null }) {
  const hydrated = useHydrated();
  const [pending, start] = useTransition();
  const reasonId = useId();

  function sendEmail() {
    start(async () => {
      const r = await sendReceiptEmailAction(jobId);
      if (r.ok) toast.success(`Scheda progetto inviata a ${r.email}`);
      else toast.error(r.error);
    });
  }

  return (
    <div className="space-y-3" data-hydrated={hydrated}>
      <Button asChild className="h-11 w-full md:h-9">
        <a href={receiptPath(jobId)} target="_blank" rel="noopener">
          <Printer aria-hidden />
          Stampa scheda progetto
        </a>
      </Button>
      <div className="space-y-1">
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full md:h-9"
          disabled={!customerEmail || pending || !hydrated}
          aria-describedby={customerEmail ? undefined : reasonId}
          onClick={sendEmail}
        >
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Mail aria-hidden />}
          Invia scheda via email
        </Button>
        {!customerEmail && (
          <p id={reasonId} className="text-xs text-muted-foreground">
            {NO_EMAIL}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * After "Crea e stampa" (`?stampa=1`): browsers block window.open without a click, so a prominent
 * banner offers the project sheet one click away. The query parameter is removed at once
 * (history.replaceState, no refetch), so a reload does not show it again.
 */
export function PrintPrompt({ jobId, code, open }: { jobId: string; code: string; open: boolean }) {
  const [visible, setVisible] = useState(open);

  useEffect(() => {
    if (!open) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("stampa")) return;
    url.searchParams.delete("stampa");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [open]);

  if (!visible) return null;
  return (
    <section
      aria-label="Stampa documenti"
      // the customer is waiting for the sheet: the "Novità" window comes at the next page
      data-news-wait
      className="mb-6 flex flex-col gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4 sm:flex-row sm:items-center"
    >
      <FileText className="hidden size-6 shrink-0 text-primary sm:block" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Progetto {code} creato</p>
        <p className="text-sm text-muted-foreground">Stampa la scheda progetto da far firmare al cliente.</p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button asChild className="h-11 md:h-9">
          <a href={receiptPath(jobId)} target="_blank" rel="noopener">
            <Printer aria-hidden />
            Apri scheda progetto
          </a>
        </Button>
        <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => setVisible(false)}>
          <X aria-hidden />
          Chiudi
        </Button>
      </div>
    </section>
  );
}
