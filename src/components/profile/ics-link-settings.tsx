"use client";

import { Check, Copy, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { regenerateIcsLinkAction } from "@/app/(app)/calendario/actions";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useHydrated } from "@/hooks/use-hydrated";
import { useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import shellCalendar from "@/i18n/messages/shell-calendar";

/**
 * Body of the "Calendario sul telefono" profile section: the personal subscription link (ICS feed
 * of the events assigned to me), Copia, short Google / Apple instructions, Rigenera. No card or
 * heading of its own: /profilo wraps it in its `Section`.
 */
export function IcsLinkSettings({ url: initialUrl }: { url: string }) {
  const t = useT(shellCalendar);
  const tc = useT(common);
  const hydrated = useHydrated();
  const inputId = useId();
  const [url, setUrl] = useState(initialUrl);
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [pending, start] = useTransition();
  const webcal = url.replace(/^https?:/, "webcal:");

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      (document.getElementById(inputId) as HTMLInputElement | null)?.select();
      toast.error(t("ics.copyFailed"));
    }
  }

  function regenerate() {
    start(async () => {
      const r = await regenerateIcsLinkAction();
      setConfirm(false);
      if (!r.ok) return void toast.error(r.error);
      setUrl(r.url);
      toast.success(t("ics.newLink"), { description: t("ics.newLinkDescription") });
    });
  }

  return (
    <div data-hydrated={hydrated} className="space-y-4">
        <div className="grid gap-2">
          <Label htmlFor={inputId}>{t("ics.title")}</Label>
          <div className="flex gap-2">
            <Input
              id={inputId}
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="h-11 min-w-0 font-mono text-xs md:h-9"
            />
            <Button type="button" variant="outline" className="h-11 shrink-0 md:h-9" onClick={copy} disabled={!hydrated}>
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? tc("copied") : tc("copy")}
            </Button>
          </div>
          <p className="sr-only" aria-live="polite">
            {copied ? t("ics.copiedLive") : ""}
          </p>
        </div>

        <ul className="space-y-2 text-sm text-muted-foreground">
          <li>
            <span className="font-medium text-foreground">{t("ics.googleLabel")}</span> {t("ics.googleHow")}
          </li>
          <li>
            <span className="font-medium text-foreground">{t("ics.appleLabel")}</span>:{" "}
            <a href={webcal} className="font-medium text-foreground underline underline-offset-4">
              {t("ics.openLink")}
            </a>{" "}
            {t("ics.appleOr")}
          </li>
        </ul>

        <Button type="button" variant="ghost" className="-ml-2 h-11 text-muted-foreground md:h-9" onClick={() => setConfirm(true)} disabled={!hydrated}>
          <RefreshCw aria-hidden />
          {t("ics.regenerate")}
        </Button>

      <AlertDialog open={confirm} onOpenChange={(o) => !pending && setConfirm(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("ics.regenerateTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("ics.regenerateDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <p className="flex gap-2 text-sm text-amber-700 dark:text-amber-400">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t("ics.regenerateWarning")}
          </p>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-9" disabled={pending}>
              {tc("cancel")}
            </AlertDialogCancel>
            <Button type="button" variant="destructive" className="h-11 md:h-9" onClick={regenerate} disabled={pending}>
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              {t("ics.regenerateConfirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
