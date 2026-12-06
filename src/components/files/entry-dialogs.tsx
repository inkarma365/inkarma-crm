"use client";

import { ChevronRight, Folder, Home, Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  createFolderAction,
  createLinkShareAction,
  deleteEntriesAction,
  moveEntriesAction,
  renameEntryAction,
} from "@/app/(app)/file/actions";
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
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchListing } from "./drive-client";
import { draftToValues, newDraft, validateDraft, type ShareDraft } from "./share-draft";
import { ShareFields } from "./share-fields";
import { ShareResult } from "./share-result";
import { breadcrumbs, isInside, parentPath } from "./paths";
import { formatCount } from "./format";
import { STORAGE_LABELS } from "@/server/files/types";
import type { EntryRef, StorageId } from "./types";

const FOOTER_BTN = "h-11 md:h-9";

function ErrorLine({ id, message }: { id: string; message: string | null }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Nuova cartella
// ---------------------------------------------------------------------------

export function NewFolderDialog({ open, onOpenChange, storage, parent, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; storage: StorageId; parent: string; onDone: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">{open && <NameForm key="new" mode="folder" storage={storage} parent={parent} onClose={() => onOpenChange(false)} onDone={onDone} />}</DialogContent>
    </Dialog>
  );
}

export function RenameDialog({ entry, onClose, storage, onDone }: { entry: EntryRef | null; onClose: () => void; storage: StorageId; onDone: () => void }) {
  return (
    <Dialog open={entry !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">{entry && <NameForm key={entry.path} mode="rename" entry={entry} storage={storage} onClose={onClose} onDone={onDone} />}</DialogContent>
    </Dialog>
  );
}

type NameFormProps =
  | { mode: "folder"; storage: StorageId; parent: string; onClose: () => void; onDone: () => void }
  | { mode: "rename"; entry: EntryRef; storage: StorageId; onClose: () => void; onDone: () => void };

function NameForm(props: NameFormProps) {
  const initial = props.mode === "rename" ? props.entry.name : "";
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLInputElement>(null);
  const uid = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // renaming a file: select the name without its extension, the part people actually change
    const dot = props.mode === "rename" && props.entry.type === "file" ? initial.lastIndexOf(".") : -1;
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the dialog opens
  }, []);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = name.trim();
    if (!value) return setError("Scrivi un nome");
    if (value.includes("/")) return setError("Il nome non può contenere «/»");
    if (props.mode === "rename" && value === props.entry.name) return props.onClose();
    setError(null);
    start(async () => {
      const r =
        props.mode === "folder"
          ? await createFolderAction({ storage: props.storage, parent: props.parent, name: value })
          : await renameEntryAction({ storage: props.storage, path: props.entry.path, newName: value });
      if (!r.ok) {
        setError(r.error);
        ref.current?.focus();
        return;
      }
      toast.success(props.mode === "folder" ? "Cartella creata" : "Nome cambiato");
      props.onClose();
      props.onDone();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{props.mode === "folder" ? "Nuova cartella" : props.entry.type === "dir" ? "Rinomina cartella" : "Rinomina file"}</DialogTitle>
        <DialogDescription>{props.mode === "folder" ? "Si crea nella cartella che stai guardando." : "Il contenuto non cambia: cambia solo il nome."}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={`${uid}-name`}>Nome</Label>
        <Input
          ref={ref}
          id={`${uid}-name`}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          maxLength={255}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${uid}-err` : undefined}
          className="h-11 md:h-9"
          disabled={pending}
          enterKeyHint="done"
        />
        <ErrorLine id={`${uid}-err`} message={error} />
      </div>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className={FOOTER_BTN} disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className={FOOTER_BTN} disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {props.mode === "folder" ? "Crea" : "Rinomina"}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Elimina
// ---------------------------------------------------------------------------

export function DeleteDialog({ entries, onClose, storage, onDone }: { entries: EntryRef[] | null; onClose: () => void; storage: StorageId; onDone: () => void }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const list = entries ?? [];
  const folders = list.filter((e) => e.type === "dir").length;
  const single = list.length === 1 ? list[0] : null;

  function confirm() {
    setError(null);
    start(async () => {
      const r = await deleteEntriesAction({ storage, paths: list.map((e) => e.path) });
      if (!r.ok) return setError(r.error);
      toast.success(list.length === 1 ? "Elemento eliminato" : `${list.length} elementi eliminati`);
      onClose();
      onDone();
    });
  }

  return (
    <AlertDialog
      open={entries !== null}
      onOpenChange={(o) => {
        if (!o && !pending) {
          setError(null);
          onClose();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{single ? `Eliminare «${single.name}»?` : `Eliminare ${list.length} elementi?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {single?.type === "dir" ? "La cartella viene eliminata con tutto quello che contiene. " : folders > 0 ? "Le cartelle vengono eliminate con tutto il loro contenuto. " : ""}
            L&apos;operazione non si può annullare. I link già condivisi con questi file smettono di funzionare.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!single && (
          <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-sm">
            {list.slice(0, 8).map((e) => (
              <li key={e.path} className="truncate">
                {e.name}
              </li>
            ))}
            {list.length > 8 && <li className="list-none text-muted-foreground">e altri {list.length - 8}</li>}
          </ul>
        )}
        <ErrorLine id="delete-error" message={error} />
        <AlertDialogFooter>
          <AlertDialogCancel className={FOOTER_BTN} disabled={pending}>
            Annulla
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className={FOOTER_BTN}
            disabled={pending}
            onClick={(e) => {
              e.preventDefault(); // stays open until the server answers
              confirm();
            }}
          >
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Elimina
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ---------------------------------------------------------------------------
// Sposta
// ---------------------------------------------------------------------------

export function MoveDialog({ entries, onClose, storage, startDir, onDone }: { entries: EntryRef[] | null; onClose: () => void; storage: StorageId; startDir: string; onDone: () => void }) {
  return (
    <Dialog open={entries !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        {entries && <MoveForm entries={entries} storage={storage} startDir={startDir} onClose={onClose} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function MoveForm({ entries, storage, startDir, onClose, onDone }: { entries: EntryRef[]; storage: StorageId; startDir: string; onClose: () => void; onDone: () => void }) {
  const [dir, setDir] = useState(startDir);
  const [folders, setFolders] = useState<{ name: string; path: string }[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const movingDirs = entries.filter((e) => e.type === "dir").map((e) => e.path);
  const sameParent = entries.every((e) => parentPath(e.path) === dir);
  // a folder cannot go into itself or into one of its own subfolders
  const intoItself = movingDirs.some((p) => isInside(dir, p));

  useEffect(() => {
    const ctl = new AbortController();
    fetchListing(storage, dir, STORAGE_LABELS[storage], ctl.signal)
      .then((r) => {
        if (r.ok) {
          setFolders(r.listing.entries.filter((e) => e.type === "dir" && !movingDirs.includes(e.path)).sort((a, b) => a.name.localeCompare(b.name, "it")));
          setLoadError(null);
        } else {
          setFolders([]);
          setLoadError(r.error);
        }
      })
      .catch(() => undefined); // aborted: a newer request is on its way
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- movingDirs derives from `entries`, fixed for the dialog's life
  }, [storage, dir]);

  function go(next: string) {
    setFolders(null);
    setDir(next);
  }

  function submit() {
    setError(null);
    start(async () => {
      const r = await moveEntriesAction({ storage, paths: entries.map((e) => e.path), destDir: dir });
      if (!r.ok) return setError(r.error);
      toast.success(entries.length === 1 ? "Elemento spostato" : `${entries.length} elementi spostati`);
      onClose();
      onDone();
    });
  }

  const crumbs = breadcrumbs(dir);
  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{entries.length === 1 ? `Sposta «${entries[0].name}»` : `Sposta ${entries.length} elementi`}</DialogTitle>
        <DialogDescription>Scegli la cartella di destinazione.</DialogDescription>
      </DialogHeader>
      <nav aria-label="Cartella di destinazione" className="flex flex-wrap items-center gap-0.5 text-sm">
        <Button type="button" variant="ghost" size="sm" className="h-11 px-2 md:h-7" onClick={() => go("")} aria-label={`Cartella principale di ${STORAGE_LABELS[storage]}`}>
          <Home aria-hidden />
        </Button>
        {crumbs.map((c, i) => (
          <span key={c.path} className="flex items-center gap-0.5">
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
            <Button type="button" variant="ghost" size="sm" className="h-11 px-2 md:h-7" onClick={() => go(c.path)} aria-current={i === crumbs.length - 1 ? "location" : undefined}>
              {c.name}
            </Button>
          </span>
        ))}
      </nav>
      <div className="min-h-40 rounded-lg border" aria-busy={folders === null}>
        {folders === null ? (
          <div className="grid gap-2 p-3">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-8 w-1/2" />
          </div>
        ) : loadError ? (
          <p role="alert" className="p-4 text-sm text-destructive">
            {loadError}
          </p>
        ) : folders.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Nessuna sottocartella qui.</p>
        ) : (
          <ul className="max-h-64 divide-y overflow-y-auto">
            {folders.map((f) => (
              <li key={f.path}>
                <button type="button" onClick={() => go(f.path)} className="flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none">
                  <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {intoItself && <p className="text-sm text-muted-foreground">Una cartella non può stare dentro sé stessa.</p>}
      {sameParent && !intoItself && <p className="text-sm text-muted-foreground">Sono già in questa cartella: scegline un&apos;altra.</p>}
      <ErrorLine id="move-error" message={error} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className={FOOTER_BTN} disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="button" className={FOOTER_BTN} disabled={pending || sameParent || intoItself || loadError !== null} onClick={submit}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Sposta qui
        </Button>
      </DialogFooter>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Condividi
// ---------------------------------------------------------------------------

export function ShareDialog({ entries, onClose, storage }: { entries: EntryRef[] | null; onClose: () => void; storage: StorageId }) {
  return (
    <Dialog open={entries !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">{entries && <ShareForm entries={entries} storage={storage} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function ShareForm({ entries, storage, onClose }: { entries: EntryRef[]; storage: StorageId; onClose: () => void }) {
  const [now] = useState(() => new Date());
  const [draft, setDraft] = useState<ShareDraft>(() => newDraft({ title: entries.length === 1 ? entries[0].name : formatCount(entries.length, "elemento", "elementi"), transfer: false }));
  const [errors, setErrors] = useState<ReturnType<typeof validateDraft>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<{ url: string; shareId: string } | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = validateDraft(draft, new Date());
    setErrors(v);
    setFormError(null);
    if (Object.keys(v).length > 0) return;
    start(async () => {
      const r = await createLinkShareAction({ storage, paths: entries.map((x) => x.path), form: draftToValues(draft) });
      if (!r.ok) return setFormError(r.error);
      setResult({ url: r.url, shareId: r.shareId });
      if (draft.recipients.length > 0 || draft.recipientInput.trim()) toast.success("Link creato: le email sono in partenza");
    });
  }

  if (result) {
    return (
      <div className="grid gap-4">
        <DialogHeader>
          <DialogTitle>Condivisione creata</DialogTitle>
          <DialogDescription>{draft.title}</DialogDescription>
        </DialogHeader>
        <ShareResult url={result.url} shareId={result.shareId} onClose={onClose} />
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Condividi</DialogTitle>
        <DialogDescription>
          {entries.length === 1 ? `«${entries[0].name}»` : formatCount(entries.length, "elemento", "elementi")} · chi ha il link potrà scaricarlo, senza accedere al CRM.
        </DialogDescription>
      </DialogHeader>
      <ShareFields
        draft={draft}
        onChange={(patch) => {
          setDraft((d) => ({ ...d, ...patch }));
          setErrors((prev) => (Object.keys(prev).length ? {} : prev));
        }}
        errors={errors}
        disabled={pending}
        mode="link"
        now={now}
      />
      <ErrorLine id="share-error" message={formError} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className={FOOTER_BTN} disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className={FOOTER_BTN} disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {draft.recipients.length > 0 || draft.recipientInput.trim() ? "Crea link e invia" : "Crea link"}
        </Button>
      </DialogFooter>
    </form>
  );
}
