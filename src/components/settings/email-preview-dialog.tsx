"use client";

import { Eye, Send } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { previewEmailAction, sendTestEmailAction, type EmailPreviewResult } from "@/app/(app)/impostazioni/messaggi/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/i18n/client";
import shared from "@/i18n/messages/settings-shared";

type Draft = { subject?: string; body?: string };

/**
 * «Anteprima» button of an email kind: a dialog with the subject, the HTML email in a sandboxed
 * iframe (no scripts, no same-origin), its plain-text part and «Invia una prova a me».
 * `draft` is the unsaved text being edited: the preview shows it, not the saved one.
 */
export function EmailPreviewDialog({
  kind,
  label,
  draft,
  size = "default",
}: {
  kind: string;
  label: string;
  draft?: Draft;
  size?: "default" | "sm";
}) {
  const t = useT(shared);
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<EmailPreviewResult | null>(null);
  const [loading, startLoad] = useTransition();
  const [sending, startSend] = useTransition();
  const seq = useRef(0);
  // the draft at the moment the dialog opens (the dialog is modal: it cannot change meanwhile)
  const draftRef = useRef<Draft | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    const mine = ++seq.current;
    startLoad(async () => {
      const r = await previewEmailAction(kind, draftRef.current);
      if (seq.current === mine) setResult(r);
    });
  }, [open, kind]);

  function onTest() {
    startSend(async () => {
      const r = await sendTestEmailAction(kind, draftRef.current);
      if (r.ok) toast.success(t("preview.sent", { to: r.to }));
      else toast.error(r.error);
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size={size}
        className={size === "sm" ? "min-h-11 md:min-h-7" : "min-h-11 md:min-h-8"}
        onClick={() => {
          draftRef.current = draft;
          setResult(null);
          setOpen(true);
        }}
      >
        <Eye aria-hidden />
        {t("preview.open")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92svh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("preview.title", { label })}</DialogTitle>
            <DialogDescription>{t("preview.description")}</DialogDescription>
          </DialogHeader>

          <div className="min-h-0 space-y-3 overflow-y-auto">
            {loading || !result ? (
              <p className="py-10 text-center text-sm text-muted-foreground" role="status">
                {t("preview.preparing")}
              </p>
            ) : !result.ok ? (
              <p className="py-6 text-sm text-destructive" role="alert">
                {result.error}
              </p>
            ) : (
              <>
                <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
                  <span className="text-muted-foreground">{t("preview.subject")}</span>
                  <span className="font-medium break-words">{result.subject}</span>
                </p>
                <Tabs defaultValue="email">
                  <TabsList>
                    <TabsTrigger value="email">{t("preview.tabEmail")}</TabsTrigger>
                    <TabsTrigger value="text">{t("preview.tabText")}</TabsTrigger>
                  </TabsList>
                  <TabsContent value="email">
                    <iframe
                      title={t("preview.iframeTitle", { label })}
                      sandbox=""
                      srcDoc={result.html}
                      className="h-[55svh] w-full rounded-lg border bg-white"
                    />
                  </TabsContent>
                  <TabsContent value="text">
                    <pre className="max-h-[55svh] overflow-auto rounded-lg border bg-muted/40 p-3 font-sans text-sm leading-relaxed break-words whitespace-pre-wrap">
                      {result.text}
                    </pre>
                  </TabsContent>
                </Tabs>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">{t("preview.testNote")}</p>
            <Button type="button" className="min-h-11 md:min-h-8" disabled={sending || !result?.ok} onClick={onTest}>
              <Send aria-hidden />
              {sending ? t("preview.sending") : t("preview.send")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
