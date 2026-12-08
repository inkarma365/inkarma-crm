"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import shared from "@/i18n/messages/settings-shared";

export function ResendReminderButton({
  resendAction,
}: {
  resendAction: () => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const t = useT(shared);
  const [pending, start] = useTransition();

  return (
    <Button
      type="button"
      variant="outline"
      className="min-h-11 md:min-h-8"
      disabled={pending}
      onClick={() => start(async () => {
        const result = await resendAction();
        if (result.ok) toast.success(t("resend.sent"));
        else toast.error(result.error);
      })}
    >
      {pending ? t("resend.sending") : t("resend.button")}
    </Button>
  );
}
