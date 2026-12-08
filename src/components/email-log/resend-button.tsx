"use client";

import { Loader2, Send } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { resendEmailAction } from "@/app/(app)/email/actions";
import { Button } from "@/components/ui/button";

export function ResendEmailButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="grid justify-items-start gap-2">
      <Button
        type="button"
        className="h-11 md:h-9"
        disabled={pending}
        onClick={() => {
          setError(null);
          start(async () => {
            const r = await resendEmailAction(id);
            if (!r.ok) return setError(r.error);
            toast.success("Email reinviata");
          });
        }}
      >
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
        Reinvia
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
