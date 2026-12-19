"use client";

import { Copy, Loader2, Plus, Trash2 } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { deleteNoteAction, saveNoteAction } from "@/app/(app)/note/actions";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import notesMsg from "@/i18n/messages/notes";
import { NOTE_BODY_MAX, NOTE_TITLE_MAX } from "@/domain/user-notes";
import { useCopyNote } from "./use-copy-note";
import type { NoteView } from "./notes-board";

/**
 * "Nuova nota" / editing an existing note. Without `open` it brings its own "Nuova nota" button;
 * the board drives it with `open`/`onOpenChange` when a note is clicked.
 */
export function NoteEditorDialog({
  note,
  open: controlledOpen,
  onOpenChange,
}: {
  note?: NoteView;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const [gen, setGen] = useState(0);
  const t = useT(notesMsg);
  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : ownOpen;
  const setOpen = (o: boolean) => {
    if (o) setGen((g) => g + 1); // a fresh form from the current data at every opening
    if (!controlled) setOwnOpen(o);
    onOpenChange?.(o);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!controlled && (
        <DialogTrigger asChild>
          <Button className="h-11 md:h-9">
            <Plus aria-hidden />
            {t("page.new")}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <NoteForm key={`${note?.id ?? "new"}-${gen}`} note={note} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function NoteForm({ note, onDone }: { note?: NoteView; onDone: () => void }) {
  const t = useT(notesMsg);
  const tc = useT(common);
  const copy = useCopyNote();
  const [title, setTitle] = useState(note?.title ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();

  function save() {
    setError(null);
    if (!title.trim()) {
      setError(t("errors.nameEmpty"));
      document.getElementById(`${uid}-title`)?.focus();
      return;
    }
    start(async () => {
      const r = await saveNoteAction(note?.id ?? null, { title, body });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      toast.success(t("form.saved"));
      onDone();
    });
  }

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <DialogHeader>
        <DialogTitle>{note ? t("form.editTitle") : t("form.newTitle")}</DialogTitle>
        <DialogDescription>{t("form.description")}</DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <Label htmlFor={`${uid}-title`}>{t("form.name")}</Label>
        <Input
          id={`${uid}-title`}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t("form.namePlaceholder")}
          maxLength={NOTE_TITLE_MAX}
          aria-invalid={error && !title.trim() ? true : undefined}
          className="h-11 md:h-9"
          disabled={pending}
          autoFocus={!note}
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor={`${uid}-body`}>{t("form.body")}</Label>
        <Textarea
          id={`${uid}-body`}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            // Ctrl/⌘ + Enter saves without leaving the keyboard
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              save();
            }
          }}
          placeholder={t("form.bodyPlaceholder")}
          maxLength={NOTE_BODY_MAX}
          className="min-h-64 resize-y md:min-h-80"
          disabled={pending}
          autoFocus={!!note}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <DialogFooter className="gap-2 sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {note && <DeleteNoteButton note={note} disabled={pending} onDeleted={onDone} />}
          {body && (
            <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending} onClick={() => copy(body)}>
              <Copy aria-hidden />
              {tc("copy")}
            </Button>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <DialogClose asChild>
            <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
              {tc("cancel")}
            </Button>
          </DialogClose>
          <Button type="submit" className="h-11 md:h-9" disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {tc("save")}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

function DeleteNoteButton({ note, disabled, onDeleted }: { note: NoteView; disabled: boolean; onDeleted: () => void }) {
  const t = useT(notesMsg);
  const tc = useT(common);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function remove() {
    setError(null);
    start(async () => {
      const r = await deleteNoteAction(note.id);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      toast.success(t("delete.done"));
      setOpen(false);
      onDeleted();
    });
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setError(null);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" className="h-11 text-destructive md:h-9" disabled={disabled}>
          <Trash2 aria-hidden />
          {tc("delete")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">{t("delete.title", { name: note.title })}</AlertDialogTitle>
          <AlertDialogDescription>{t("delete.text")}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel type="button" className="h-11 md:h-9" disabled={pending}>
            {tc("cancel")}
          </AlertDialogCancel>
          <Button type="button" variant="destructive" className="h-11 md:h-9" disabled={pending} onClick={remove}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {t("delete.confirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
