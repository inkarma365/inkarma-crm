"use client";

import { TriangleAlert } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { confirmCustomerContactAction } from "@/app/(app)/clienti/[id]/actions";
import { Button } from "@/components/ui/button";

/**
 * Shown on a customer whose email or phone an agent (external API) set: renewal reminders and sends wait
 * until a person confirms the contacts here.
 */
export function ContactChangedNotice({ customerId }: { customerId: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function confirm() {
    setError(null);
    start(async () => {
      const r = await confirmCustomerContactAction(customerId);
      if (!r.ok) return setError(r.error);
      toast.success("Contatti confermati: i promemoria riprendono");
    });
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-medium text-amber-800 dark:text-amber-400">
      <span className="inline-flex items-center gap-1.5">
        <TriangleAlert className="size-4" aria-hidden /> Contatti modificati dall&apos;agente: promemoria e invii sospesi finché non confermi
      </span>
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={confirm}>
        Conferma contatti
      </Button>
      {error && <span role="alert" className="text-destructive">{error}</span>}
    </div>
  );
}
