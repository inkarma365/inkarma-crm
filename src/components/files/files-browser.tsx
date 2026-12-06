"use client";

import { AlertTriangle, Archive, ChevronRight, Download, FolderDown, FolderPlus, HardDriveUpload, Home, Loader2, MoveRight, RefreshCw, Share2, Trash2, Upload, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { UnsavedGuard } from "@/components/shell/unsaved-guard";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { STORAGE_LABELS } from "@/server/files/types";
import { DeleteDialog, MoveDialog, NewFolderDialog, RenameDialog, ShareDialog } from "./entry-dialogs";
import { EntryList, type EntryAction } from "./entry-list";
import { dragHasFiles, extractDroppedFiles, foldersSkippedMessage } from "./drop-files";
import { fetchListing, submitZipForm } from "./drive-client";
import { formatBytes, formatCount } from "./format";
import { breadcrumbs, browserHref, downloadAllLabel, downloadHref, selectionLabel } from "./paths";
import { DEFAULT_SORT, nextSort, sortEntries, type SortKey, type SortState } from "./sort";
import type { ClientEntry, EntryRef, Listing, StorageId, StorageTab } from "./types";
import { isActiveUpload } from "./upload-engine";
import { UploadPanel } from "./upload-panel";
import { useUploadManager, useUploads } from "./use-uploads";

/** A file above this goes to Hetzner: the production disk is nearly full (DESIGN-FILE §1). */
const BIG_FILE_ON_DISK = 1024 ** 3;

export type BrowserProps = {
  storages: StorageTab[];
  initialStorage: StorageId;
  initialPath: string;
  initialListing: Listing | null;
  initialError: string | null;
  /** Server time: the relative dates render the same on the server and at hydration. */
  nowIso: string;
};

type View = { listing: Listing | null; error: string | null; loading: boolean };

export function FilesBrowser(props: BrowserProps) {
  const { storages } = props;
  const [storage, setStorage] = useState<StorageId>(props.initialStorage);
  const [path, setPath] = useState(props.initialPath);
  const [view, setView] = useState<View>({ listing: props.initialListing, error: props.initialError, loading: false });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const [now, setNow] = useState(() => new Date(props.nowIso));
  const [dragging, setDragging] = useState(false);

  const [newFolder, setNewFolder] = useState(false);
  const [renaming, setRenaming] = useState<EntryRef | null>(null);
  const [moving, setMoving] = useState<EntryRef[] | null>(null);
  const [deleting, setDeleting] = useState<EntryRef[] | null>(null);
  const [sharing, setSharing] = useState<EntryRef[] | null>(null);

  const manager = useUploadManager();
  const uploads = useUploads(manager);
  const uploading = uploads.some(isActiveUpload);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const request = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const current = useRef({ storage, path });
  useEffect(() => {
    current.current = { storage, path };
  }, [storage, path]);

  const tab = storages.find((s) => s.id === storage);
  const configured = tab?.configured ?? false;
  const label = STORAGE_LABELS[storage];

  // relative dates ("5 min fa") stay fresh while the page is open
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const load = useCallback(async (st: StorageId, p: string, opts: { keepView?: boolean } = {}) => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    const mine = ++request.current;
    setView((v) => ({ listing: opts.keepView ? v.listing : null, error: null, loading: !opts.keepView }));
    try {
      const r = await fetchListing(st, p, STORAGE_LABELS[st], ctl.signal);
      if (mine !== request.current) return;
      if (r.ok) {
        setView({ listing: r.listing, error: null, loading: false });
        const here = new Set(r.listing.entries.map((e) => e.path));
        setSelected((prev) => (prev.size === 0 ? prev : new Set([...prev].filter((x) => here.has(x)))));
      } else {
        setView((v) => ({ listing: opts.keepView ? v.listing : null, error: r.error, loading: false }));
      }
    } catch {
      // aborted by a newer navigation: that one owns the view now
    }
  }, []);

  // never leave a request running behind an unmounted page
  useEffect(() => () => abort.current?.abort(), []);

  function navigate(st: StorageId, p: string) {
    setSelected(new Set());
    setStorage(st);
    setPath(p);
    window.history.replaceState(null, "", browserHref(st, p));
    const target = props.storages.find((s) => s.id === st);
    if (!target?.configured) {
      abort.current?.abort();
      request.current++;
      setView({ listing: null, error: null, loading: false });
      return;
    }
    void load(st, p);
  }

  const reload = useCallback(() => {
    const c = current.current;
    if (storages.find((s) => s.id === c.storage)?.configured) void load(c.storage, c.path, { keepView: true });
  }, [load, storages]);

  // a finished upload into the folder on screen shows up without a manual refresh
  const seen = useRef(new Set<string>());
  useEffect(() => {
    let fresh = false;
    for (const u of uploads) {
      if (u.status === "completato" && !seen.current.has(u.id)) {
        seen.current.add(u.id);
        if (u.storage === current.current.storage && u.dir === current.current.path) fresh = true;
      }
    }
    if (!fresh) return;
    const t = window.setTimeout(reload, 300);
    return () => window.clearTimeout(t);
  }, [uploads, reload]);

  // ---- uploads ------------------------------------------------------------------------------
  function addFiles(files: File[]) {
    if (files.length === 0) return;
    if (!configured || view.error) {
      toast.error("Qui non si può caricare: l'archivio non è raggiungibile");
      return;
    }
    if (storage === "locale") {
      const big = files.find((f) => f.size > BIG_FILE_ON_DISK);
      if (big) toast.warning("File grande sul disco del server", { description: "Lo spazio sul server è poco: per i file grandi usa Hetzner." });
    }
    manager.add(files, { storage, dir: path });
  }

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    addFiles(Array.from(e.target.files ?? []));
    e.target.value = ""; // the same file can be chosen again
  }

  function onDragEnter(e: React.DragEvent) {
    if (!dragHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepth.current++;
    setDragging(true);
  }
  function onDragLeave(e: React.DragEvent) {
    if (!dragHasFiles(e.dataTransfer)) return;
    dragDepth.current = Math.max(dragDepth.current - 1, 0);
    if (dragDepth.current === 0) setDragging(false);
  }
  function onDrop(e: React.DragEvent) {
    if (!dragHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const { files, folders } = extractDroppedFiles(e.dataTransfer);
    if (folders > 0) {
      const m = foldersSkippedMessage(folders);
      toast.info(m.title, { description: m.description });
    }
    addFiles(files);
  }

  // ---- list ---------------------------------------------------------------------------------
  const entries = useMemo(() => sortEntries(view.listing?.entries ?? [], sort), [view.listing, sort]);
  const byPath = useMemo(() => new Map(entries.map((e) => [e.path, e])), [entries]);
  const picked = useMemo(() => [...selected].map((p) => byPath.get(p)).filter((e): e is ClientEntry => !!e), [selected, byPath]);

  const toggle = (p: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  const toggleAll = () => setSelected((prev) => (entries.length > 0 && entries.every((e) => prev.has(e.path)) ? new Set() : new Set(entries.map((e) => e.path))));
  const onSort = (k: SortKey) => setSort((s) => nextSort(s, k));
  const ref = (e: ClientEntry): EntryRef => ({ name: e.name, path: e.path, type: e.type });
  const onAction = (a: EntryAction, e: ClientEntry) => {
    if (a === "rename") setRenaming(ref(e));
    else if (a === "move") setMoving([ref(e)]);
    else if (a === "delete") setDeleting([ref(e)]);
    else setSharing([ref(e)]);
  };

  const downloadAll = downloadAllLabel(path);
  const singleFile = picked.length === 1 && picked[0].type === "file" ? picked[0] : null;
  const crumbs = breadcrumbs(path);
  const space = view.listing?.space;
  const spaceText =
    space && (space.freeBytes !== null || space.usedBytes !== null)
      ? [space.usedBytes !== null ? `${formatBytes(space.usedBytes)} usati` : null, space.freeBytes !== null ? `${formatBytes(space.freeBytes)} liberi` : null].filter(Boolean).join(" · ")
      : null;
  const lowDisk = storage === "locale" && space?.freeBytes != null && space.freeBytes < 5 * 1024 ** 3;

  return (
    <div
      onDragEnter={onDragEnter}
      onDragOver={(e) => dragHasFiles(e.dataTransfer) && e.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className="relative"
    >
      <UnsavedGuard dirty={uploading} title="Caricamento in corso" description="Se esci ora, i file che si stanno caricando andranno persi." />

      {/* archive tabs */}
      <div role="tablist" aria-label="Archivio" className="mb-3 flex gap-1 rounded-lg bg-muted p-1">
        {storages.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            id={`tab-${s.id}`}
            aria-selected={s.id === storage}
            aria-controls="file-panel"
            tabIndex={s.id === storage ? 0 : -1}
            onClick={() => s.id !== storage && navigate(s.id, "")}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              const i = storages.findIndex((x) => x.id === storage);
              const next = storages[(i + (e.key === "ArrowRight" ? 1 : storages.length - 1)) % storages.length];
              navigate(next.id, "");
              requestAnimationFrame(() => document.getElementById(`tab-${next.id}`)?.focus());
            }}
            className={cn(
              "flex min-h-11 flex-1 flex-col items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:min-h-9 md:flex-row md:gap-2",
              s.id === storage ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span>{STORAGE_LABELS[s.id]}</span>
            {!s.configured && <span className="text-xs font-normal text-muted-foreground">Non configurato</span>}
          </button>
        ))}
      </div>

      <div id="file-panel" role="tabpanel" aria-labelledby={`tab-${storage}`} tabIndex={-1} className="outline-none">
        {storage === "locale" && (
          <p className={cn("mb-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", lowDisk ? "border-amber-500/40 bg-amber-500/10" : "text-muted-foreground")}>
            <HardDriveUpload className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{lowDisk ? "Spazio quasi esaurito sul disco del server. " : ""}Il disco del server ha poco spazio: i file grandi caricali su Hetzner Storage Box.</span>
          </p>
        )}

        {configured && (
          <>
            {/* path + actions */}
            <div className="mb-3 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
              <nav aria-label="Percorso" className="min-w-0">
                <ol className="flex flex-wrap items-center gap-0.5 text-sm">
                  <li>
                    <Button type="button" variant="ghost" size="sm" className="h-11 px-2 md:h-8" onClick={() => navigate(storage, "")} aria-current={path === "" ? "location" : undefined}>
                      <Home aria-hidden />
                      {label}
                    </Button>
                  </li>
                  {crumbs.map((c, i) => (
                    <li key={c.path} className="flex items-center gap-0.5">
                      <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
                      <Button type="button" variant="ghost" size="sm" className="h-11 max-w-48 px-2 md:h-8" onClick={() => navigate(storage, c.path)} aria-current={i === crumbs.length - 1 ? "location" : undefined}>
                        <span className="truncate">{c.name}</span>
                      </Button>
                    </li>
                  ))}
                </ol>
              </nav>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <input ref={fileInput} type="file" multiple onChange={onPick} className="sr-only" tabIndex={-1} aria-hidden="true" />
                <Button type="button" className="h-11 md:h-9" onClick={() => fileInput.current?.click()} disabled={!!view.error}>
                  <Upload aria-hidden />
                  Carica
                </Button>
                <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => setNewFolder(true)} disabled={!!view.error}>
                  <FolderPlus aria-hidden />
                  Nuova cartella
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 md:h-9"
                  aria-label={downloadAll.aria}
                  onClick={() => submitZipForm(storage, [path])}
                  disabled={!!view.error || view.loading || entries.length === 0}
                >
                  <Archive aria-hidden />
                  {downloadAll.label}
                </Button>
                <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label="Aggiorna l'elenco" onClick={reload} disabled={view.loading}>
                  <RefreshCw className={cn(view.loading && "animate-spin")} aria-hidden />
                </Button>
              </div>
            </div>
            {spaceText && <p className="-mt-1 mb-3 text-xs text-muted-foreground">{spaceText}</p>}
          </>
        )}

        <UploadPanel items={uploads} onCancel={(id) => manager.cancel(id)} onRetry={(id) => manager.retry(id)} onRemove={(id) => manager.remove(id)} onClear={() => manager.clearFinished()} />

        {picked.length > 0 && (
          <section aria-label="Azioni sulla selezione" className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2 shadow-sm">
            <p className="px-2 text-sm font-medium" role="status">
              {selectionLabel(picked.length)} selezionati
            </p>
            <div className="flex flex-1 flex-wrap items-center gap-2">
              {singleFile ? (
                <Button asChild variant="outline" className="h-11 md:h-8">
                  <a href={downloadHref(storage, singleFile.path)} download>
                    <Download aria-hidden />
                    Scarica
                  </a>
                </Button>
              ) : (
                <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => submitZipForm(storage, picked.map((e) => e.path))}>
                  <FolderDown aria-hidden />
                  {picked.length === 1 ? "Scarica come ZIP" : `Scarica ${picked.length} elementi (ZIP)`}
                </Button>
              )}
              <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => setSharing(picked.map(ref))}>
                <Share2 aria-hidden />
                Condividi
              </Button>
              <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => setMoving(picked.map(ref))}>
                <MoveRight aria-hidden />
                Sposta
              </Button>
              <Button type="button" variant="destructive" className="h-11 md:h-8" onClick={() => setDeleting(picked.map(ref))}>
                <Trash2 aria-hidden />
                Elimina
              </Button>
            </div>
            <Button type="button" variant="ghost" size="icon" className="size-11 md:size-8" aria-label="Deseleziona tutto" onClick={() => setSelected(new Set())}>
              <X aria-hidden />
            </Button>
          </section>
        )}

        {/* the list */}
        {!configured ? (
          <StateBox icon="warn" title="Archivio non configurato" text="Chiedi all'amministratore di collegare Hetzner Storage Box: servono indirizzo, utente e password nel file di configurazione del server." />
        ) : view.loading ? (
          <ListSkeleton />
        ) : view.error && !view.listing ? (
          <StateBox
            icon="warn"
            title={view.error}
            action={
              <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => void load(storage, path)}>
                <RefreshCw aria-hidden />
                Riprova
              </Button>
            }
            extra={
              path ? (
                <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => navigate(storage, "")}>
                  Torna alla cartella principale
                </Button>
              ) : null
            }
          />
        ) : entries.length === 0 ? (
          <StateBox
            icon="folder"
            title={path ? "Questa cartella è vuota" : "Nessun file ancora"}
            text="Trascina qui i file oppure usa «Carica». Per i file grandi o da mandare ai clienti puoi anche creare un «Nuovo trasferimento»."
            action={
              <Button type="button" className="h-11 md:h-9" onClick={() => fileInput.current?.click()}>
                <Upload aria-hidden />
                Carica file
              </Button>
            }
          />
        ) : (
          <>
            <p className="sr-only" role="status">
              {formatCount(entries.filter((e) => e.type === "dir").length, "cartella", "cartelle")} e {formatCount(entries.filter((e) => e.type === "file").length, "file", "file")}
            </p>
            <EntryList
              entries={entries}
              sort={sort}
              onSort={onSort}
              onToggleAll={toggleAll}
              storage={storage}
              selected={selected}
              onToggle={toggle}
              onOpen={(e) => navigate(storage, e.path)}
              onAction={onAction}
              now={now}
            />
          </>
        )}
      </div>

      {dragging && (
        <div aria-hidden className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/85 backdrop-blur-[1px]">
          <p className="flex items-center gap-2 text-lg font-medium">
            <Upload aria-hidden /> Rilascia qui per caricare in «{path ? crumbs[crumbs.length - 1].name : label}»
          </p>
        </div>
      )}

      <NewFolderDialog open={newFolder} onOpenChange={setNewFolder} storage={storage} parent={path} onDone={reload} />
      <RenameDialog entry={renaming} onClose={() => setRenaming(null)} storage={storage} onDone={reload} />
      <MoveDialog entries={moving} onClose={() => setMoving(null)} storage={storage} startDir={path} onDone={reload} />
      <DeleteDialog entries={deleting} onClose={() => setDeleting(null)} storage={storage} onDone={reload} />
      <ShareDialog entries={sharing} onClose={() => setSharing(null)} storage={storage} />
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="divide-y rounded-lg border" aria-busy="true" aria-label="Caricamento dell'elenco">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-3 py-3">
          <Skeleton className="size-5 rounded" />
          <Skeleton className="h-4 flex-1" style={{ maxWidth: `${60 - i * 6}%` }} />
          <Skeleton className="hidden h-4 w-16 md:block" />
          <Skeleton className="hidden h-4 w-24 md:block" />
        </div>
      ))}
      <span className="sr-only" role="status">
        <Loader2 className="inline animate-spin" aria-hidden /> Carico l&apos;elenco…
      </span>
    </div>
  );
}

function StateBox({ icon, title, text, action, extra }: { icon: "warn" | "folder"; title: string; text?: string; action?: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <div role={icon === "warn" ? "alert" : undefined} className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
      <span className={cn("flex size-12 items-center justify-center rounded-full", icon === "warn" ? "bg-amber-500/15 text-amber-700 dark:text-amber-400" : "bg-muted text-muted-foreground")}>
        {icon === "warn" ? <AlertTriangle className="size-6" aria-hidden /> : <FolderDown className="size-6" aria-hidden />}
      </span>
      <p className="font-medium">{title}</p>
      {text && <p className="max-w-sm text-sm text-muted-foreground">{text}</p>}
      {(action || extra) && (
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {action}
          {extra}
        </div>
      )}
    </div>
  );
}
