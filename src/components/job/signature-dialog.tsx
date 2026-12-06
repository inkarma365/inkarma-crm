"use client";

import { CircleCheck, Copy, FileUp, Loader2, Mail, MessageCircle, PenLine, Printer, Send, Trash2, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  createSignLinkAction,
  markPaperSignedAction,
  saveScreenSignatureAction,
  sendReceiptEmailAction,
  type SignLinkOk,
} from "@/app/(app)/progetti/[id]/actions";
import { SignaturePadField, type SignaturePadHandle } from "@/components/signature/signature-pad";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DECLARATION, NO_EMAIL, receiptPath } from "@/domain/documents";
import { cleanPersonName, NAME_MAX, personNameError } from "@/domain/person-name";
import { formatDate } from "@/lib/format";
import { resizePhoto } from "@/lib/image-resize";

const SCAN_MAX_BYTES = 8 * 1024 * 1024;
const SCAN_IMAGE_MIMES = ["image/webp", "image/jpeg", "image/png"];

/** Remounts the dialog body on every opening (fresh state). */
function useOpenGeneration(open: boolean): number {
  const [gen, setGen] = useState(0);
  const [prev, setPrev] = useState(open);
  if (open !== prev) {
    setPrev(open);
    if (open) setGen((g) => g + 1);
  }
  return gen;
}

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void; jobId: string; replace: boolean };

// ---------------------------------------------------------------------------------------------
// On screen
// ---------------------------------------------------------------------------------------------

/**
 * "Firma del cliente": name + full-width pad, "Cancella" / "Conferma" (disabled while the pad is
 * empty). After saving: "Stampa scheda firmata" and "Invia scheda firmata via email".
 */
export function ScreenSignatureDialog({
  defaultName,
  customerEmail,
  code,
  ...p
}: DialogProps & { defaultName: string; customerEmail: string | null; code: string }) {
  const gen = useOpenGeneration(p.open);
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent
        className="max-h-[calc(100svh-1rem)] overflow-y-auto sm:max-w-2xl"
        // the name is prefilled: focusing it would open the phone keyboard over the pad
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <ScreenForm key={gen} {...p} defaultName={defaultName} customerEmail={customerEmail} code={code} />
      </DialogContent>
    </Dialog>
  );
}

function ScreenForm({
  jobId,
  replace,
  defaultName,
  customerEmail,
  code,
}: DialogProps & { defaultName: string; customerEmail: string | null; code: string }) {
  const ids = { name: useId(), error: useId(), emailReason: useId() };
  const padRef = useRef<SignaturePadHandle>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(defaultName);
  const [empty, setEmpty] = useState(true);
  const [error, setError] = useState<{ field: "name" | null; message: string } | null>(null);
  const [signedBy, setSignedBy] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [sending, startSend] = useTransition();

  function confirm(e: React.FormEvent) {
    e.preventDefault();
    const nameError = personNameError(name);
    if (nameError) {
      setError({ field: "name", message: nameError });
      nameRef.current?.focus();
      return;
    }
    const png = padRef.current?.toPng();
    if (!png) return setError({ field: null, message: "Firma mancante: firma nel riquadro" });
    setError(null);
    start(async () => {
      const r = await saveScreenSignatureAction(jobId, png, cleanPersonName(name), replace);
      if (!r.ok) return setError({ field: null, message: r.error });
      setSignedBy(r.name);
    });
  }

  function sendEmail() {
    startSend(async () => {
      const r = await sendReceiptEmailAction(jobId);
      if (r.ok) toast.success(`Scheda progetto firmata inviata a ${r.email}`);
      else toast.error(r.error);
    });
  }

  if (signedBy) {
    return (
      <div className="grid gap-4">
        <DialogHeader>
          <DialogTitle>Firma del cliente</DialogTitle>
          <DialogDescription className="sr-only">Firma salvata</DialogDescription>
        </DialogHeader>
        <div role="status" className="flex gap-3 rounded-lg border border-emerald-600/25 bg-emerald-500/8 p-4 text-emerald-900 dark:text-emerald-100">
          <CircleCheck className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">Scheda progetto firmata</p>
            <p className="text-sm opacity-90">
              Progetto {code}, firmata sullo schermo da {signedBy}. Stampala o inviala al cliente.
            </p>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button asChild className="h-11 md:h-9">
            <a href={receiptPath(jobId)} target="_blank" rel="noopener">
              <Printer aria-hidden />
              Stampa scheda firmata
            </a>
          </Button>
          <div className="grid gap-1">
            <Button
              type="button"
              variant="outline"
              className="h-11 md:h-9"
              disabled={!customerEmail || sending}
              aria-describedby={customerEmail ? undefined : ids.emailReason}
              onClick={sendEmail}
            >
              {sending ? <Loader2 className="animate-spin" aria-hidden /> : <Mail aria-hidden />}
              Invia scheda firmata via email
            </Button>
            {!customerEmail && (
              <p id={ids.emailReason} className="text-xs text-muted-foreground">
                {NO_EMAIL}
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" className="h-11 md:h-9">
              Chiudi
            </Button>
          </DialogClose>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form onSubmit={confirm} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Firma del cliente</DialogTitle>
        <DialogDescription>
          Scheda del progetto {code}. Fai firmare il cliente sullo schermo: la firma viene stampata sulla scheda progetto.
        </DialogDescription>
      </DialogHeader>
      {replace && <ReplaceWarning />}
      <div className="grid gap-2">
        <Label htmlFor={ids.name}>Nome e cognome del firmatario</Label>
        <Input
          ref={nameRef}
          id={ids.name}
          autoComplete="off"
          maxLength={NAME_MAX}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (error?.field === "name" && !personNameError(e.target.value)) setError(null);
          }}
          aria-invalid={error?.field === "name" || undefined}
          aria-describedby={error ? ids.error : undefined}
          className="h-11 md:h-9"
          disabled={pending}
        />
      </div>
      <p className="text-sm font-medium">{DECLARATION}.</p>
      <SignaturePadField ref={padRef} onEmptyChange={setEmpty} disabled={pending} />
      {error && (
        <p id={ids.error} role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-9" disabled={empty || pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <PenLine aria-hidden />}
          Conferma
        </Button>
      </DialogFooter>
    </form>
  );
}

function ReplaceWarning() {
  return (
    <p className="flex gap-2 rounded-lg border border-amber-600/30 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>La firma attuale verrà sostituita; resta archiviata nella cronologia del progetto.</span>
    </p>
  );
}

// ---------------------------------------------------------------------------------------------
// Remote link
// ---------------------------------------------------------------------------------------------

/** Copies text to the clipboard; falls back to selecting the field when the API is unavailable. */
async function copyText(text: string, field: HTMLInputElement | null) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Link copiato");
  } catch {
    field?.select();
    toast.message("Seleziona il link e copialo");
  }
}

/** "Copia link" + "Invia su WhatsApp" (disabled with a visible reason when the phone is invalid). */
export function SignLinkShare({ url, whatsappUrl }: { url: string; whatsappUrl: string | null }) {
  const ids = { link: useId(), wa: useId() };
  const fieldRef = useRef<HTMLInputElement>(null);
  return (
    <div className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor={ids.link}>Link per la firma</Label>
        <Input
          ref={fieldRef}
          id={ids.link}
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          className="h-11 font-mono text-xs md:h-9"
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => copyText(url, fieldRef.current)}>
          <Copy aria-hidden />
          Copia link
        </Button>
        <div className="grid gap-1">
          {whatsappUrl ? (
            <Button asChild variant="outline" className="h-11 md:h-9">
              <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
                <MessageCircle aria-hidden />
                Invia su WhatsApp
              </a>
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" className="h-11 md:h-9" disabled aria-describedby={ids.wa}>
                <MessageCircle aria-hidden />
                Invia su WhatsApp
              </Button>
              <p id={ids.wa} className="text-xs text-muted-foreground">
                Numero di telefono del cliente mancante o non valido
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

type SignLinkProps = DialogProps & {
  customerEmail: string | null;
  activeLink: { expiresAt: Date; expired: boolean } | null;
  updatedAt?: number;
};

export function SignLinkDialog({ customerEmail, activeLink, updatedAt, ...p }: SignLinkProps) {
  const gen = useOpenGeneration(p.open);
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <SignLinkForm key={gen} {...p} customerEmail={customerEmail} activeLink={activeLink} updatedAt={updatedAt} />
      </DialogContent>
    </Dialog>
  );
}

function SignLinkForm({ jobId, replace, customerEmail, activeLink, updatedAt }: SignLinkProps) {
  const router = useRouter();
  const [result, setResult] = useState<SignLinkOk | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function create() {
    setError(null);
    start(async () => {
      const r = await createSignLinkAction(jobId, replace, updatedAt);
      if (!r.ok) {
        setError(r.error);
        return router.refresh(); // e.g. another operator just created a link: show it
      }
      setResult(r);
      if (r.emailError) toast.error(r.emailError);
    });
  }

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Invia link per firmare</DialogTitle>
        <DialogDescription>
          {result
            ? `Link valido fino al ${formatDate(result.expiresAt)}.`
            : customerEmail
              ? `Invieremo a ${customerEmail} un link personale, valido 14 giorni, con la scheda progetto in allegato: il cliente legge le condizioni e firma dal telefono.`
              : "Il cliente non ha un'email: crea il link e invialo su WhatsApp o copialo dove preferisci. È valido 14 giorni."}
        </DialogDescription>
      </DialogHeader>
      {!result && replace && <ReplaceWarning />}
      {!result && activeLink && !activeLink.expired && (
        <p className="text-sm text-muted-foreground">
          Il link già inviato (valido fino al {formatDate(activeLink.expiresAt)}) smetterà di funzionare.
        </p>
      )}
      {result && (
        <>
          <p
            role="status"
            className={
              result.emailedTo
                ? "flex gap-2 rounded-lg border border-emerald-600/25 bg-emerald-500/8 p-3 text-sm text-emerald-900 dark:text-emerald-100"
                : "flex gap-2 rounded-lg border bg-muted/60 p-3 text-sm"
            }
          >
            {result.emailedTo ? <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
            <span>
              {result.emailedTo
                ? `Email inviata a ${result.emailedTo} con la scheda progetto in allegato.`
                : (result.emailError ?? "Il cliente non ha un'email: invia il link su WhatsApp o copialo.")}
            </span>
          </p>
          <SignLinkShare url={result.url} whatsappUrl={result.whatsappUrl} />
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
            {result ? "Chiudi" : "Annulla"}
          </Button>
        </DialogClose>
        {!result && (
          <Button type="button" className="h-11 md:h-9" disabled={pending} onClick={create}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
            {customerEmail ? "Crea e invia link" : "Crea link"}
          </Button>
        )}
      </DialogFooter>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Paper
// ---------------------------------------------------------------------------------------------

/** Image → resized (like photos); PDF → as is. Returns the blob or an Italian error. */
async function prepareScan(file: File): Promise<Blob | string> {
  if (file.type === "application/pdf") {
    return file.size > SCAN_MAX_BYTES ? "File troppo grande (massimo 8 MB)" : file;
  }
  if (!file.type.startsWith("image/") && file.type !== "") return "Formato non supportato: usa una foto (JPG, PNG, WebP) o un PDF";
  try {
    const out = await resizePhoto(file);
    return out.size > SCAN_MAX_BYTES ? "File troppo grande (massimo 8 MB)" : out;
  } catch {
    if (!SCAN_IMAGE_MIMES.includes(file.type)) return "Formato non supportato: usa una foto (JPG, PNG, WebP) o un PDF";
    return file.size > SCAN_MAX_BYTES ? "File troppo grande (massimo 8 MB)" : file;
  }
}

export function PaperSignatureDialog(p: DialogProps) {
  const gen = useOpenGeneration(p.open);
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <PaperForm key={gen} {...p} />
      </DialogContent>
    </Dialog>
  );
}

function PaperForm({ jobId, replace, onOpenChange }: DialogProps) {
  const ids = { file: useId(), help: useId() };
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function confirm() {
    setError(null);
    start(async () => {
      const fd = new FormData();
      if (file) {
        const blob = await prepareScan(file);
        if (typeof blob === "string") return setError(blob);
        fd.append("file", blob, file.name);
      }
      if (replace) fd.append("replace", "1");
      const r = await markPaperSignedAction(jobId, fd);
      if (!r.ok) return setError(r.error);
      toast.success("Scheda progetto firmata su carta");
      onOpenChange(false);
    });
  }

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Firmata su carta</DialogTitle>
        <DialogDescription>
          Conferma che il cliente ha firmato la scheda progetto stampata. Puoi allegare una foto o il PDF della scansione.
        </DialogDescription>
      </DialogHeader>
      {replace && <ReplaceWarning />}
      <div className="grid gap-2">
        <Label htmlFor={ids.file}>Allega la scansione</Label>
        <input
          ref={inputRef}
          id={ids.file}
          type="file"
          accept="image/*,application/pdf"
          className="sr-only"
          tabIndex={-1} // keyboard users get the button below
          aria-describedby={ids.help}
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setError(null);
          }}
        />
        {file ? (
          <div className="flex min-h-11 items-center gap-2 rounded-lg border px-3 py-1.5 text-sm">
            <FileUp className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{file.name}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11 md:size-8"
              aria-label="Rimuovi la scansione"
              disabled={pending}
              onClick={() => {
                setFile(null);
                if (inputRef.current) inputRef.current.value = "";
              }}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        ) : (
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending} onClick={() => inputRef.current?.click()}>
            <FileUp aria-hidden />
            Scegli foto o PDF
          </Button>
        )}
        <p id={ids.help} className="text-xs text-muted-foreground">
          Facoltativa. Le foto vengono ridimensionate; PDF fino a 8 MB.
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="button" className="h-11 md:h-9" disabled={pending} onClick={confirm}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Conferma firma su carta
        </Button>
      </DialogFooter>
    </div>
  );
}
