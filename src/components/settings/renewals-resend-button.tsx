"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function ResendReminderButton({
  resendAction,
}: {
  resendAction: () => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const [pending, start] = useTransition();

  return (
    <Button
      type="button"
      variant="outline"
      className="min-h-11 md:min-h-8"
      disabled={pending}
      onClick={() => start(async () => {
        const result = await resendAction();
        if (result.ok) toast.success("Promemoria inviato");
        else toast.error(result.error);
      })}
    >
      {pending ? "Invio in corso…" : "Invia di nuovo"}
    </Button>
  );
}
