"use client";

import { Camera, FileUp, Loader2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { romeDateKey } from "@/domain/rome-time";
import { useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import customersDocuments from "@/i18n/messages/customers-documents";
import type { Translator } from "@/i18n/translate";
import { cn } from "@/lib/utils";
import { DocumentFields, type DocumentFormValues } from "./document-fields";
import { ACCEPT, ALLOWED_EXT, fileExt, MAX_BYTES, titleFromFileName } from "./document-labels";

const blank = (): DocumentFormValues => ({ category: "preventivo", title: "", docDate: romeDateKey(new Date()), amount: "", quoteStatus: "bozza", notes: "" });

type DocT = Translator<typeof customersDocuments.it>;

/** "Carica documento": file (drag or pick; camera on phones), type, title, date, amount, notes. */
export function DocumentUploadDialog({ customerId }: { customerId: string }) {
  const t = useT(customersDocuments);
  const [open, setOpen] = useState(false);
  const [gen, setGen] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setGen((g) => g + 1);
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" className="h-11 md:h-9">
          <Upload aria-hidden />
          {t("upload.button")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <UploadForm key={gen} customerId={customerId} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** XHR instead of fetch: it reports upload progress. */
function send(form: FormData, onProgress: (pct: number) => void, t: DocT): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/customer-documents");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onerror = () => resolve({ ok: false, error: t("upload.interrupted") });
    xhr.onload = () => {
      try {
        resolve(JSON.parse(xhr.responseText));
      } catch {
        resolve({ ok: false, error: xhr.status === 413 ? t("tooLarge") : t("upload.failed") });
      }
    };
    xhr.send(form);
  });
}

function UploadForm({ customerId, onDone }: { customerId: string; onDone: () => void }) {
  const router = useRouter();
  const t = useT(customersDocuments);
  const tc = useT(common);
  const [file, setFile] = useState<File | null>(null);
  const [f, setF] = useState<DocumentFormValues>(blank);
  const [titleTouched, setTitleTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pending = progress !== null;

  function pick(picked: File | null | undefined) {
    if (!picked) return;
    setError(null);
    if (picked.size > MAX_BYTES) return setError(t("tooLarge"));
    if (!ALLOWED_EXT.has(fileExt(picked.name))) {
      return setError(t("upload.unsupported"));
    }
    setFile(picked);
    if (!titleTouched || !f.title) setF((p) => ({ ...p, title: titleFromFileName(picked.name) }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return setError(t("upload.chooseMissing"));
    if (!f.title.trim()) return setError(t("titleMissing"));
    setError(null);
    setProgress(0);
    const body = new FormData();
    body.set("customerId", customerId);
    body.set("file", file);
    for (const [k, v] of Object.entries({ category: f.category, title: f.title, docDate: f.docDate, amount: f.amount, quoteStatus: f.quoteStatus, notes: f.notes })) {
      body.set(k, v);
    }
    const r = await send(body, setProgress, t);
    setProgress(null);
    if (!r.ok) return setError(r.error ?? t("upload.failed"));
    toast.success(t("upload.done"));
    router.refresh();
    onDone();
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("upload.title")}</DialogTitle>
        <DialogDescription>{t("upload.description")}</DialogDescription>
      </DialogHeader>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          if (!pending) pick(e.dataTransfer.files[0]);
        }}
        className={cn("flex flex-col items-center gap-2 rounded-lg border border-dashed p-4 text-center", drag && "border-primary bg-primary/5")}
      >
        <FileUp className="size-6 text-muted-foreground" aria-hidden />
        {file ? (
          <p className="max-w-full truncate text-sm font-medium">
            {file.name} <span className="font-normal text-muted-foreground">· {(file.size / 1024 / 1024).toFixed(file.size > 1024 * 1024 ? 1 : 2)} MB</span>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">{t("upload.drop")}</p>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => input.current?.click()} disabled={pending}>
            {file ? t("upload.changeFile") : t("upload.chooseFile")}
          </Button>
          {/* on phones: straight from the camera (a paper quote, a signed contract) */}
          <Button type="button" variant="outline" className="h-11 md:hidden" onClick={() => document.getElementById("doc-camera")?.click()} disabled={pending}>
            <Camera aria-hidden />
            {t("upload.photo")}
          </Button>
        </div>
        <input ref={input} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label={t("upload.fileAria")} onChange={(e) => pick(e.target.files?.[0])} />
        <input id="doc-camera" type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => pick(e.target.files?.[0])} />
      </div>

      <DocumentFields
        value={f}
        onChange={(v) => {
          if (v.title !== f.title) setTitleTouched(true);
          setF(v);
        }}
        disabled={pending}
      />

      {pending && (
        <div role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label={t("upload.progressAria")} className="h-2 overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-primary transition-[width]" style={{ width: `${progress}%` }} />
        </div>
      )}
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
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {pending ? t("upload.progress", { progress: progress ?? 0 }) : t("upload.submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}
