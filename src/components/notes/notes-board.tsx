"use client";

import { Copy, NotebookPen, Search } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Input } from "@/components/ui/input";
import { useFormat, useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import notesMsg from "@/i18n/messages/notes";
import { NoteEditorDialog } from "./note-editor-dialog";
import { useCopyNote } from "./use-copy-note";

/** A note as the page hands it to the client (dates as ISO text). */
export type NoteView = { id: string; title: string; body: string; updatedAt: string };

const fold = (s: string) => s.toLocaleLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/**
 * The notes as cards. Hovering a card (mouse) shows the whole text with a "Copia" button; a click
 * or a tap opens the editor, which can copy too.
 */
export function NotesBoard({ notes }: { notes: NoteView[] }) {
  const t = useT(notesMsg);
  const [q, setQ] = useState("");
  const term = useDeferredValue(q.trim());
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = editingId ? notes.find((n) => n.id === editingId) : undefined;

  const shown = useMemo(() => {
    if (!term) return notes;
    const needle = fold(term);
    return notes.filter((n) => fold(n.title).includes(needle) || fold(n.body).includes(needle));
  }, [notes, term]);

  if (notes.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <NotebookPen aria-hidden />
          </EmptyMedia>
          <EmptyTitle>{t("empty.title")}</EmptyTitle>
          <EmptyDescription>{t("empty.text")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("search.placeholder")}
            aria-label={t("search.label")}
            className="h-11 pl-9 md:h-9"
          />
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {t.plural("page.count", shown.length)}
        </p>
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("search.noMatch", { term })}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((n) => (
            <li key={n.id} className="min-w-0">
              <NoteCard note={n} editorOpen={!!editingId} onOpen={() => setEditingId(n.id)} />
            </li>
          ))}
        </ul>
      )}

      <NoteEditorDialog
        note={editing}
        open={!!editing}
        onOpenChange={(o) => {
          if (!o) setEditingId(null);
        }}
      />
    </div>
  );
}

/** `editorOpen`: a note is being edited, so no preview may float over the editor. */
function NoteCard({ note, editorOpen, onOpen }: { note: NoteView; editorOpen: boolean; onOpen: () => void }) {
  const t = useT(notesMsg);
  const tc = useT(common);
  const fmt = useFormat();
  const copy = useCopyNote();
  const [preview, setPreview] = useState(false);
  const updated = t("card.updated", { date: fmt.date(note.updatedAt), time: fmt.time(note.updatedAt) });

  return (
    <HoverCard open={preview && !editorOpen} onOpenChange={setPreview} openDelay={300} closeDelay={150}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          onClick={() => {
            setPreview(false);
            onOpen();
          }}
          aria-label={t("card.open", { name: note.title })}
          className="flex h-full min-h-32 w-full flex-col gap-2 rounded-xl border bg-card p-4 text-left text-card-foreground transition-colors outline-none hover:border-primary/50 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="line-clamp-2 font-medium break-words">{note.title}</span>
          <span className="line-clamp-4 text-sm break-words whitespace-pre-line text-muted-foreground">
            {note.body || <em>{t("card.emptyBody")}</em>}
          </span>
          <span className="mt-auto pt-1 text-xs text-muted-foreground">{updated}</span>
        </button>
      </HoverCardTrigger>
      <HoverCardContent side="bottom" align="start" collisionPadding={16} className="flex w-[min(32rem,calc(100vw-2rem))] flex-col gap-2 p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{t("card.preview")}</p>
            <p className="font-medium break-words">{note.title}</p>
          </div>
          {note.body && (
            <Button type="button" size="sm" variant="outline" className="shrink-0" onClick={() => copy(note.body)}>
              <Copy aria-hidden />
              {tc("copy")}
            </Button>
          )}
        </div>
        <div className="max-h-[min(24rem,50dvh)] overflow-y-auto rounded-md bg-muted/50 p-2.5 text-sm break-words whitespace-pre-wrap select-text">
          {note.body || <em className="text-muted-foreground">{t("card.emptyBody")}</em>}
        </div>
        <p className="text-xs text-muted-foreground">{updated}</p>
      </HoverCardContent>
    </HoverCard>
  );
}
