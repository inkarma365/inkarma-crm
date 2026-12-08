"use client";

import { ImagePlus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { formatWhen } from "@/lib/format";
import { SettingsCard } from "./section";

export type LogoInfo = { width: number; height: number; originalName: string; updatedAt: string; url: string };

/** Display box of the PDF letterhead (pt) and the email header (px). */
const PDF_BOX = { w: 180, h: 40 };

function Sample({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</figcaption>
      <div className={`flex items-center overflow-hidden rounded-lg border bg-white p-4 ${className ?? ""}`}>{children}</div>
    </figure>
  );
}

export function LogoForm({ initial, companyName, conditionsText }: { initial: LogoInfo | null; companyName: string; conditionsText: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [logo, setLogo] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function upload(file: File) {
    setError(null);
    setBusy(true);
    try {
      const body = new FormData();
      body.set("file", file);
      const res = await fetch("/api/settings/logo", { method: "POST", body });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; logo?: LogoInfo };
      if (!res.ok || !data.logo) {
        setError(data.error ?? "Caricamento non riuscito: riprova");
        return;
      }
      // the URL is relative: the page lives on the same host
      setLogo({ ...data.logo, url: new URL(data.logo.url).pathname });
      toast.success("Logo aggiornato");
      router.refresh();
    } catch {
      setError("Caricamento non riuscito: riprova");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const res = await fetch("/api/settings/logo", { method: "DELETE" });
      if (!res.ok) throw new Error();
      setLogo(null);
      setError(null);
      toast.success("Logo rimosso");
      router.refresh();
    } catch {
      toast.error("Operazione non riuscita. Riprova tra poco.");
    } finally {
      setBusy(false);
      setConfirmRemove(false);
    }
  }

  const ratio = logo ? logo.width / logo.height : 1;
  const emailH = 40;
  const pdfScale = logo ? Math.min(PDF_BOX.w / logo.width, PDF_BOX.h / logo.height) : 1;

  return (
    <SettingsCard
      id="logo-title"
      title="Logo"
      description="Usa un PNG con sfondo trasparente, largo almeno 600 px. Compare su preventivi, schede progetto, email e pagine per i clienti. Favicon e icone dell'app non cambiano."
    >
      <div className="grid gap-5">
        {logo ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Sample title="Su fondo bianco">
                {/* eslint-disable-next-line @next/next/no-img-element -- public logo, user upload */}
                <img src={logo.url} alt={`Logo ${companyName}`} className="max-h-24 w-auto max-w-full object-contain" />
              </Sample>
              <Sample title="Intestazione email">
                {/* eslint-disable-next-line @next/next/no-img-element -- public logo, user upload */}
                <img src={logo.url} alt="" height={emailH} width={Math.round(emailH * ratio)} style={{ height: emailH, width: "auto", maxWidth: "100%" }} />
              </Sample>
              <Sample title="Intestazione PDF" className="sm:col-span-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- public logo, user upload */}
                <img src={logo.url} alt="" style={{ width: logo.width * pdfScale, height: logo.height * pdfScale }} />
              </Sample>
            </div>
            <dl className="grid gap-1 text-sm">
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">File</dt>
                <dd className="min-w-0 break-all font-medium">{logo.originalName}</dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">Dimensioni</dt>
                <dd>
                  {logo.width} × {logo.height} px
                </dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">Aggiornato</dt>
                <dd>{formatWhen(logo.updatedAt)}</dd>
              </div>
            </dl>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Nessun logo caricato: i documenti mostrano il nome dell&apos;azienda in testo.</p>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg"
            className="sr-only"
            tabIndex={-1}
            aria-label="File del logo"
            data-testid="logo-file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
          <Button type="button" className="h-11 md:h-9" disabled={busy} onClick={() => input.current?.click()}>
            <ImagePlus aria-hidden />
            Carica nuovo logo
          </Button>
          {logo && (
            <Button type="button" variant="outline" className="h-11 text-destructive md:h-9" disabled={busy} onClick={() => setConfirmRemove(true)}>
              <Trash2 aria-hidden />
              Rimuovi logo
            </Button>
          )}
          {/* the preview route takes a POST: the current conditions text, like the conditions editor */}
          <form method="post" action="/impostazioni/condizioni/anteprima" target="_blank">
            <input type="hidden" name="text" value={conditionsText} />
            <Button type="submit" variant="outline" className="h-11 md:h-9">
              Anteprima PDF
            </Button>
          </form>
        </div>
      </div>

      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rimuovere il logo?</AlertDialogTitle>
            <AlertDialogDescription>I documenti torneranno a mostrare il nome in testo.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void remove();
              }}
              disabled={busy}
            >
              Rimuovi
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  );
}
