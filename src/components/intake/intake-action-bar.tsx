"use client";

import { Loader2, PenLine, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { IntakeAfter } from "@/domain/intake";
import { useT } from "@/i18n/client";
import customersIntake from "@/i18n/messages/customers-intake";

/** The intake's action bar: sticky at the bottom on mobile, at the end of the form on desktop. */
export function IntakeActionBar({
  pending,
  disabled,
  submit,
}: {
  pending: IntakeAfter | null;
  disabled: boolean;
  submit: (after: IntakeAfter) => void;
}) {
  const t = useT(customersIntake);
  return (
  <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur md:static md:z-auto md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none">
    <div className="mx-auto flex max-w-3xl items-center gap-2 md:justify-end">
      <Button
        type="button"
        variant="outline"
        aria-label={t("actions.printAria")}
        disabled={disabled}
        onClick={() => submit("print")}
        className="h-12 flex-1 md:h-9 md:flex-none"
      >
        {pending === "print" ? <Loader2 className="animate-spin" aria-hidden /> : <Printer aria-hidden />}
        <span className="md:hidden">{t("actions.print")}</span>
        <span className="hidden md:inline">{t("actions.printDesktop")}</span>
      </Button>
      <Button
        type="button"
        variant="outline"
        aria-label={t("actions.signAria")}
        disabled={disabled}
        onClick={() => submit("sign")}
        className="h-12 flex-1 md:h-9 md:flex-none"
      >
        {pending === "sign" ? <Loader2 className="animate-spin" aria-hidden /> : <PenLine aria-hidden />}
        <span className="md:hidden">{t("actions.sign")}</span>
        <span className="hidden md:inline">{t("actions.signDesktop")}</span>
      </Button>
      <Button
        type="button"
        disabled={disabled}
        onClick={() => submit("open")}
        className="h-12 flex-[1.4] bg-brand text-base text-brand-foreground hover:bg-brand/90 md:h-9 md:flex-none md:px-6 md:text-sm"
      >
        {pending === "open" && <Loader2 className="animate-spin" aria-hidden />}
        {t("actions.create")}
      </Button>
    </div>
  </div>
  );
}
