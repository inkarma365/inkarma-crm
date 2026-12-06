"use client";

import { ArrowLeft, ArrowRight, HardDriveUpload, Loader2, Send, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { createTransferAction, discardTransferAction, prepareTransferAction } from "@/app/(app)/file/actions";
import { UnsavedGuard } from "@/components/shell/unsaved-guard";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { STORAGE_LABELS } from "@/server/files/types";
import { dragHasFiles, extractDroppedFiles, foldersSkippedMessage } from "./drop-files";
import { formatBytes, formatCount } from "./format";
import { defaultTitle, draftToValues, newDraft, validateDraft, type DraftErrors, type ShareDraft } from "./share-draft";
import { ShareFields } from "./share-fields";
import { ShareResult } from "./share-result";
import type { StorageId, StorageTab } from "./types";
import { isActiveUpload } from "./upload-engine";
import { ProgressBar, UploadPanel } from "./upload-panel";
import { overallProgress } from "./upload-engine";
import { useUploadManager, useUploads } from "./use-uploads";

type Phase = "files" | "details" | "sending" | "done";

const STEPS: { id: Exclude<Phase, "sending" | "done"> | "send"; label: string }[] = [
  { id: "files", label: "File" },
  { id: "details", label: "Dettagli" },
  { id: "send", label: "Invio" },
];

const STORAGE_HINT: Record<StorageId, string> = {
  hetzner: "Consigliato: ha tanto spazio, anche per i file grandi.",
  locale: "Poco spazio disponibile: va bene solo per file piccoli.",
};

export function TransferWizard({ storages, nowIso }: { storages: StorageTab[]; nowIso: string }) {
  const firstConfigured = (storages.find((s) => s.id === "hetzner" && s.configured) ?? storages.find((s) => s.configured))?.id ?? "locale";
  const [storage, setStorage] = useState<StorageId>(firstConfigured);
  const [files, setFiles] = useState<File[]>([]);
  const [phase, setPhase] = useState<Phase>("files");
  const [draft, setDraft] = useState<ShareDraft>(() => newDraft({ title: "", transfer: true }));
  const [errors, setErrors] = useState<DraftErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [dir, setDir] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<{ url: string; shareId: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [now] = useState(() => new Date(nowIso));

  const manager = useUploadManager();
  const uploads = useUploads(manager);
  const input = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const finalizing = useRef(false);

  const total = files.reduce((n, f) => n + f.size, 0);
  const sending = phase === "sending";

  function addFiles(list: File[]) {
    if (list.length === 0) return;
    setFiles((prev) => {
      // the same file picked twice (same name, size and date) is one file
      const key = (f: File) => `${f.name}\u0000${f.size}\u0000${f.lastModified}`;
      const have = new Set(prev.map(key));
      return [...prev, ...list.filter((f) => !have.has(key(f)))];
    });
  }

  function next() {
    if (files.length === 0) return;
    setDraft((d) => (d.title.trim() ? d : { ...d, title: defaultTitle(files.map((f) => f.name)) }));
    setPhase("details");
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const v = validateDraft(draft, new Date());
    setErrors(v);
    setFormError(null);
    if (Object.keys(v).length > 0) return;
    finalizing.current = false;
    setPhase("sending");
    setStatus("Preparo la cartella del trasferimento…");
    const r = await prepareTransferAction({ storage, title: draft.title });
    if (!r.ok) {
      setPhase("details");
      setFormError(r.error);
      return;
    }
    setDir(r.dir);
    setStatus("Carico i file…");
    manager.add(files, { storage, dir: r.dir });
  }

  async function finalize(folder: string) {
    if (finalizing.current) return;
    finalizing.current = true;
    setStatus("Creo il link e invio le email…");
    setFormError(null);
    const r = await createTransferAction({ storage, dir: folder, form: draftToValues(draft) });
    if (!r.ok) {
      finalizing.current = false;
      setFormError(r.error);
      setStatus("");
      return;
    }
    setResult({ url: r.url, shareId: r.shareId });
    setPhase("done");
    toast.success(draft.recipients.length > 0 || draft.recipientInput.trim() ? "Trasferimento inviato" : "Trasferimento pronto");
  }

  // every file is on the server: make the share (once). Listens to the queue instead of watching
  // its snapshot, so the share is created from an event, not from a render
  useEffect(() => {
    if (!sending || !dir) return;
    const check = () => {
      const all = manager.getSnapshot();
      if (all.length > 0 && all.every((u) => u.status === "completato")) void finalize(dir);
    };
    const off = manager.subscribe(check);
    queueMicrotask(check); // files that finished before this effect subscribed
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- finalize is guarded by a ref and reads the latest draft when it runs
  }, [sending, dir, manager]);

  function removeAllUploads() {
    for (const u of manager.getSnapshot()) manager.remove(u.id);
  }

  /** Gives up while sending: stops the uploads, drops the folder created for them, back to the form. */
  async function abandon() {
    manager.cancelAll();
    removeAllUploads();
    const folder = dir;
    setDir(null);
    finalizing.current = false;
    setFormError(null);
    setPhase("details");
    if (folder) {
      const r = await discardTransferAction({ storage, dir: folder });
      if (!r.ok) console.warn("[file] cartella del trasferimento non eliminata", r.error);
    }
  }

  function reset() {
    removeAllUploads();
    setFiles([]);
    setDraft(newDraft({ title: "", transfer: true }));
    setErrors({});
    setFormError(null);
    setDir(null);
    setResult(null);
    setPhase("files");
  }

  const step = phase === "files" ? 0 : phase === "details" ? 1 : 2;
  const failed = uploads.some((u) => u.status === "errore" || u.status === "annullato");
  const dirty = sending || (phase !== "done" && files.length > 0);

  return (
    <div
      className="relative"
      onDragEnter={(e) => {
        if (phase !== "files" || !dragHasFiles(e.dataTransfer)) return;
        e.preventDefault();
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => phase === "files" && dragHasFiles(e.dataTransfer) && e.preventDefault()}
      onDragLeave={(e) => {
        if (phase !== "files" || !dragHasFiles(e.dataTransfer)) return;
        dragDepth.current = Math.max(dragDepth.current - 1, 0);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(e) => {
        if (phase !== "files" || !dragHasFiles(e.dataTransfer)) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        const { files: dropped, folders } = extractDroppedFiles(e.dataTransfer);
        if (folders > 0) {
          const m = foldersSkippedMessage(folders);
          toast.info(m.title, { description: m.description });
        }
        addFiles(dropped);
      }}
    >
      <UnsavedGuard
        dirty={dirty}
        title={sending ? "Invio in corso" : "Trasferimento non inviato"}
        description={sending ? "Se esci ora, il caricamento si interrompe e il trasferimento non viene inviato." : "Se esci ora, i file scelti e i dati inseriti andranno persi."}
      />

      {phase !== "done" && (
        <ol className="mb-6 flex items-center gap-2 text-sm" aria-label="Passi">
          {STEPS.map((s, i) => (
            <li key={s.id} aria-current={i === step ? "step" : undefined} className="flex flex-1 items-center gap-2">
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
                  i < step && "border-primary bg-primary text-primary-foreground",
                  i === step && "border-primary text-primary",
                  i > step && "text-muted-foreground",
                )}
              >
                {i + 1}
              </span>
              <span className={cn("truncate", i === step ? "font-medium" : "text-muted-foreground")}>{s.label}</span>
              {i < STEPS.length - 1 && <span className="h-px flex-1 bg-border" aria-hidden />}
            </li>
          ))}
        </ol>
      )}

      {phase === "files" && (
        <section aria-labelledby="t-files" className="grid gap-5">
          <h2 id="t-files" className="sr-only">
            Scegli archivio e file
          </h2>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Dove salvare i file</legend>
            <div role="radiogroup" aria-label="Archivio" className="grid gap-2 sm:grid-cols-2">
              {storages.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={storage === s.id}
                  disabled={!s.configured}
                  onClick={() => setStorage(s.id)}
                  className={cn(
                    "flex min-h-14 flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60",
                    storage === s.id ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50",
                  )}
                >
                  <span className="text-sm font-medium">{STORAGE_LABELS[s.id]}</span>
                  <span className="text-xs text-muted-foreground">{s.configured ? STORAGE_HINT[s.id] : "Non configurato: chiedi all'amministratore"}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <div>
            <input
              ref={input}
              type="file"
              multiple
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => input.current?.click()}
              className={cn(
                "flex min-h-40 w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                dragging ? "border-primary bg-primary/5" : "hover:bg-muted/40",
              )}
            >
              <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Upload className="size-6" aria-hidden />
              </span>
              <span className="font-medium">{dragging ? "Rilascia qui i file" : "Trascina qui i file o tocca per sceglierli"}</span>
              <span className="text-sm text-muted-foreground">Anche file molto grandi: vengono caricati a pezzi.</span>
            </button>
          </div>

          {files.length > 0 && (
            <div className="rounded-lg border">
              <p className="border-b px-3 py-2 text-sm font-medium" role="status">
                {formatCount(files.length, "file", "file")} · {formatBytes(total)}
              </p>
              <ul className="max-h-72 divide-y overflow-y-auto">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center gap-2 pl-3">
                    <span className="min-w-0 flex-1 truncate py-2 text-sm" title={f.name}>
                      {f.name}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatBytes(f.size)}</span>
                    <Button type="button" variant="ghost" size="icon" className="size-11 md:size-8" aria-label={`Togli ${f.name}`} onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}>
                      <X aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {storage === "locale" && total > 1024 ** 3 && (
            <p role="alert" className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
              <HardDriveUpload className="mt-0.5 size-4 shrink-0" aria-hidden />
              Stai caricando più di 1 GB sul disco del server, che ha poco spazio: meglio scegliere Hetzner.
            </p>
          )}

          <div className="flex justify-end">
            <Button type="button" className="h-11 md:h-9" disabled={files.length === 0 || !storages.find((s) => s.id === storage)?.configured} onClick={next}>
              Avanti
              <ArrowRight aria-hidden />
            </Button>
          </div>
        </section>
      )}

      {phase === "details" && (
        <form onSubmit={send} noValidate className="grid gap-5">
          <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
            {formatCount(files.length, "file", "file")} · {formatBytes(total)} · {STORAGE_LABELS[storage]}
          </p>
          <ShareFields
            draft={draft}
            onChange={(patch) => {
              setDraft((d) => ({ ...d, ...patch }));
              setErrors((prev) => (Object.keys(prev).length ? {} : prev));
            }}
            errors={errors}
            mode="transfer"
            now={now}
          />
          {formError && (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => setPhase("files")}>
              <ArrowLeft aria-hidden />
              Indietro
            </Button>
            <Button type="submit" className="h-11 md:h-9">
              <Send aria-hidden />
              {draft.recipients.length > 0 || draft.recipientInput.trim() ? "Carica e invia" : "Carica e crea il link"}
            </Button>
          </div>
        </form>
      )}

      {phase === "sending" && (
        <section aria-labelledby="t-send" className="grid gap-4">
          <div>
            <h2 id="t-send" className="text-lg font-medium">
              Invio in corso
            </h2>
            <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
              {status}
            </p>
          </div>
          {uploads.length > 0 && <ProgressBar value={overallProgress(uploads)} label="Avanzamento totale" />}
          <UploadPanel items={uploads} title="File" onCancel={(id) => manager.cancel(id)} onRetry={(id) => manager.retry(id)} onRemove={(id) => manager.remove(id)} />
          {formError && (
            <div role="alert" className="grid gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
              <p className="text-destructive">{formError}</p>
              {dir && (
                <Button type="button" variant="outline" className="h-11 w-fit md:h-9" onClick={() => void finalize(dir)}>
                  Riprova
                </Button>
              )}
            </div>
          )}
          {failed && !uploads.some(isActiveUpload) && <p className="text-sm text-muted-foreground">Alcuni file non sono stati caricati: riprovali con l&apos;icona accanto al file, oppure annulla il trasferimento.</p>}
          <div className="flex justify-end">
            <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => void abandon()}>
              Annulla il trasferimento
            </Button>
          </div>
          {!dir && !formError && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Un attimo…
            </p>
          )}
        </section>
      )}

      {phase === "done" && result && (
        <section aria-labelledby="t-done" className="mx-auto grid max-w-xl gap-4">
          <h2 id="t-done" className="text-xl font-semibold">
            Trasferimento pronto
          </h2>
          <ShareResult
            url={result.url}
            shareId={result.shareId}
            summary={draft.recipients.length > 0 ? `Inviato a ${formatCount(draft.recipients.length, "destinatario", "destinatari")}.` : "Il link è pronto: condividilo come preferisci."}
          />
          <div className="flex justify-end">
            <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={reset}>
              Nuovo trasferimento
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
