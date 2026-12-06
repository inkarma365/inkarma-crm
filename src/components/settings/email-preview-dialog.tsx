"use client";

import { Eye, Send } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { previewEmailAction, sendTestEmailAction, type EmailPreviewResult } from "@/app/(app)/impostazioni/messaggi/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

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
      if (r.ok) toast.success(`Prova inviata a ${r.to}`);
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
        Anteprima
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92svh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Anteprima — {label}</DialogTitle>
            <DialogDescription>Con dati di esempio. Il testo non salvato che stai modificando è già incluso.</DialogDescription>
          </DialogHeader>

          <div className="min-h-0 space-y-3 overflow-y-auto">
            {loading || !result ? (
              <p className="py-10 text-center text-sm text-muted-foreground" role="status">
                Preparazione dell&apos;anteprima…
              </p>
            ) : !result.ok ? (
              <p className="py-6 text-sm text-destructive" role="alert">
                {result.error}
              </p>
            ) : (
              <>
                <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
                  <span className="text-muted-foreground">Oggetto: </span>
                  <span className="font-medium break-words">{result.subject}</span>
                </p>
                <Tabs defaultValue="email">
                  <TabsList>
                    <TabsTrigger value="email">Email</TabsTrigger>
                    <TabsTrigger value="text">Testo</TabsTrigger>
                  </TabsList>
                  <TabsContent value="email">
                    <iframe
                      title={`Anteprima dell'email «${label}»`}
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
            <p className="text-xs text-muted-foreground">La prova arriva al tuo indirizzo, con «[Prova]» davanti all&apos;oggetto.</p>
            <Button type="button" className="min-h-11 md:min-h-8" disabled={sending || !result?.ok} onClick={onTest}>
              <Send aria-hidden />
              {sending ? "Invio della prova…" : "Invia una prova a me"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
