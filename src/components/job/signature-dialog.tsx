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
import { DECLARATION, receiptPath } from "@/domain/documents";
import { cleanPersonName, NAME_ERROR, NAME_MAX, NAME_TOO_LONG, personNameError } from "@/domain/person-name";
import { resizePhoto } from "@/lib/image-resize";
import { useFormat, useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import jobsSignature from "@/i18n/messages/jobs-signature";
import type { Translator } from "@/i18n/translate";

const SCAN_MAX_BYTES = 8 * 1024 * 1024;
const SCAN_IMAGE_MIMES = ["image/webp", "image/jpeg", "image/png"];
type SignT = Translator<typeof jobsSignature.it>;

/** The person-name rule (domain, Italian) with the operator's text. */
function nameErrorText(name: string, t: SignT): string | null {
  const error = personNameError(name);
  if (error === null) return null;
  return error === NAME_ERROR ? t("dialog.name.required") : error === NAME_TOO_LONG ? t("dialog.name.tooLong", { max: NAME_MAX }) : error;
}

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
  const t = useT(jobsSignature);
  const tc = useT(common);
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
    const nameError = nameErrorText(name, t);
    if (nameError) {
      setError({ field: "name", message: nameError });
      nameRef.current?.focus();
      return;
    }
    const png = padRef.current?.toPng();
    if (!png) return setError({ field: null, message: t("dialog.screen.missing") });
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
      if (r.ok) toast.success(t("dialog.screen.sent", { email: r.email }));
      else toast.error(r.error);
    });
  }

  if (signedBy) {
    return (
      <div className="grid gap-4">
        <DialogHeader>
          <DialogTitle>{t("dialog.screen.title")}</DialogTitle>
          <DialogDescription className="sr-only">{t("dialog.screen.savedAria")}</DialogDescription>
        </DialogHeader>
        <div role="status" className="flex gap-3 rounded-lg border border-emerald-600/25 bg-emerald-500/8 p-4 text-emerald-900 dark:text-emerald-100">
          <CircleCheck className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">{t("dialog.screen.savedTitle")}</p>
            <p className="text-sm opacity-90">{t("dialog.screen.savedBody", { code, signedBy })}</p>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button asChild className="h-11 md:h-9">
            <a href={receiptPath(jobId)} target="_blank" rel="noopener">
              <Printer aria-hidden />
              {t("dialog.screen.print")}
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
              {t("dialog.screen.sendEmail")}
            </Button>
            {!customerEmail && (
              <p id={ids.emailReason} className="text-xs text-muted-foreground">
                {t("dialog.screen.noEmail")}
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" className="h-11 md:h-9">
              {tc("close")}
            </Button>
          </DialogClose>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form onSubmit={confirm} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{t("dialog.screen.title")}</DialogTitle>
        <DialogDescription>{t("dialog.screen.subtitle", { code })}</DialogDescription>
      </DialogHeader>
      {replace && <ReplaceWarning />}
      <div className="grid gap-2">
        <Label htmlFor={ids.name}>{t("dialog.screen.nameLabel")}</Label>
        <Input
          ref={nameRef}
          id={ids.name}
          autoComplete="off"
          maxLength={NAME_MAX}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (error?.field === "name" && !nameErrorText(e.target.value, t)) setError(null);
          }}
          aria-invalid={error?.field === "name" || undefined}
          aria-describedby={error ? ids.error : undefined}
          className="h-11 md:h-9"
          disabled={pending}
        />
      </div>
      {/* i18n: customer-facing. Declaration of the signed sheet: legal text, stays in Italian */}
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
            {tc("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-9" disabled={empty || pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <PenLine aria-hidden />}
          {tc("confirm")}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ReplaceWarning() {
  const t = useT(jobsSignature);
  return (
    <p className="flex gap-2 rounded-lg border border-amber-600/30 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{t("dialog.warn")}</span>
    </p>
  );
}

// ---------------------------------------------------------------------------------------------
// Remote link
// ---------------------------------------------------------------------------------------------

/** Copies text to the clipboard; falls back to selecting the field when the API is unavailable. */
async function copyText(text: string, field: HTMLInputElement | null, t: SignT) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(t("card.link.copied"));
  } catch {
    field?.select();
    toast.message(t("dialog.share.selectHint"));
  }
}

/** "Copia link" + "Invia su WhatsApp" (disabled with a visible reason when the phone is invalid). */
export function SignLinkShare({ url, whatsappUrl }: { url: string; whatsappUrl: string | null }) {
  const t = useT(jobsSignature);
  const ids = { link: useId(), wa: useId() };
  const fieldRef = useRef<HTMLInputElement>(null);
  return (
    <div className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor={ids.link}>{t("dialog.share.linkLabel")}</Label>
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
        <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => copyText(url, fieldRef.current, t)}>
          <Copy aria-hidden />
          {t("dialog.share.copy")}
        </Button>
        <div className="grid gap-1">
          {whatsappUrl ? (
            <Button asChild variant="outline" className="h-11 md:h-9">
              <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
                <MessageCircle aria-hidden />
                {t("dialog.share.whatsapp")}
              </a>
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" className="h-11 md:h-9" disabled aria-describedby={ids.wa}>
                <MessageCircle aria-hidden />
                {t("dialog.share.whatsapp")}
              </Button>
              <p id={ids.wa} className="text-xs text-muted-foreground">
                {t("dialog.share.whatsappMissing")}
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
  const t = useT(jobsSignature);
  const tc = useT(common);
  const format = useFormat();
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
        <DialogTitle>{t("dialog.link.title")}</DialogTitle>
        <DialogDescription>
          {result
            ? t("dialog.link.validUntil", { date: format.date(result.expiresAt) })
            : customerEmail
              ? t("dialog.link.withEmail", { email: customerEmail })
              : t("dialog.link.noEmail")}
        </DialogDescription>
      </DialogHeader>
      {!result && replace && <ReplaceWarning />}
      {!result && activeLink && !activeLink.expired && (
        <p className="text-sm text-muted-foreground">
          {t("dialog.link.previous", { date: format.date(activeLink.expiresAt) })}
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
                ? t("dialog.link.emailSent", { email: result.emailedTo })
                : (result.emailError ?? t("dialog.link.noEmailHint"))}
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
            {result ? t("dialog.link.close") : tc("cancel")}
          </Button>
        </DialogClose>
        {!result && (
          <Button type="button" className="h-11 md:h-9" disabled={pending} onClick={create}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
            {customerEmail ? t("dialog.link.createAndSend") : t("dialog.link.create")}
          </Button>
        )}
      </DialogFooter>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Paper
// ---------------------------------------------------------------------------------------------

/** Image → resized (like photos); PDF → as is. Returns the blob or an error message for the operator. */
async function prepareScan(file: File, t: SignT): Promise<Blob | string> {
  if (file.type === "application/pdf") {
    return file.size > SCAN_MAX_BYTES ? t("dialog.scan.tooLarge") : file;
  }
  if (!file.type.startsWith("image/") && file.type !== "") return t("dialog.scan.badFormat");
  try {
    const out = await resizePhoto(file);
    return out.size > SCAN_MAX_BYTES ? t("dialog.scan.tooLarge") : out;
  } catch {
    if (!SCAN_IMAGE_MIMES.includes(file.type)) return t("dialog.scan.badFormat");
    return file.size > SCAN_MAX_BYTES ? t("dialog.scan.tooLarge") : file;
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
  const t = useT(jobsSignature);
  const tc = useT(common);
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
        const blob = await prepareScan(file, t);
        if (typeof blob === "string") return setError(blob);
        fd.append("file", blob, file.name);
      }
      if (replace) fd.append("replace", "1");
      const r = await markPaperSignedAction(jobId, fd);
      if (!r.ok) return setError(r.error);
      toast.success(t("dialog.paper.saved"));
      onOpenChange(false);
    });
  }

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("dialog.paper.title")}</DialogTitle>
        <DialogDescription>{t("dialog.paper.description")}</DialogDescription>
      </DialogHeader>
      {replace && <ReplaceWarning />}
      <div className="grid gap-2">
        <Label htmlFor={ids.file}>{t("dialog.paper.attach")}</Label>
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
              aria-label={t("dialog.paper.remove")}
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
            {t("dialog.paper.pick")}
          </Button>
        )}
        <p id={ids.help} className="text-xs text-muted-foreground">
          {t("dialog.paper.help")}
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
            {tc("cancel")}
          </Button>
        </DialogClose>
        <Button type="button" className="h-11 md:h-9" disabled={pending} onClick={confirm}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {t("dialog.paper.confirm")}
        </Button>
      </DialogFooter>
    </div>
  );
}
