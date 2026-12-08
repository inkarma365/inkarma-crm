"use client";

import { TriangleAlert } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { confirmAgentEditAction } from "@/components/service/actions";
import { Button } from "@/components/ui/button";

/**
 * Shown on a service or domain an agent (external API) created or edited: its renewal reminders
 * stay suspended until a person confirms the data here.
 */
export function AgentEditNotice({ kind, id, customerId }: { kind: "servizio" | "dominio"; id: string; customerId: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function confirm() {
    setError(null);
    start(async () => {
      const r = await confirmAgentEditAction(kind, id, customerId);
      if (!r.ok) return setError(r.error);
      toast.success("Confermato: i promemoria riprendono");
    });
  }

  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-amber-800 dark:text-amber-400">
      <span className="inline-flex items-center gap-1">
        <TriangleAlert className="size-3" aria-hidden /> Modificato dall&apos;agente: promemoria sospesi finché non confermi
      </span>
      <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={pending} onClick={confirm}>
        Conferma
      </Button>
      {error && <span role="alert" className="text-destructive">{error}</span>}
    </span>
  );
}
