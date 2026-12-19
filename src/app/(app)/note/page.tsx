import type { Metadata } from "next";
import { NotesBoard, type NoteView } from "@/components/notes/notes-board";
import { NoteEditorDialog } from "@/components/notes/note-editor-dialog";
import { PageHeader } from "@/components/shell/page-header";
import { getDb } from "@/db/client";
import { getT } from "@/i18n/server";
import notesMsg from "@/i18n/messages/notes";
import { requireUser } from "@/lib/session";
import { listUserNotes } from "@/server/user-notes";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(notesMsg))("page.metaTitle") };
}

/** "Note": the signed-in account's own notes. Nobody else (admins included) sees them. */
export default async function NotePage() {
  const user = await requireUser();
  const t = await getT(notesMsg);
  const notes: NoteView[] = listUserNotes(getDb(), user.id).map((n) => ({
    id: n.id,
    title: n.title,
    body: n.body,
    updatedAt: n.updatedAt.toISOString(),
  }));
  return (
    <>
      <PageHeader title={t("page.title")} description={t("page.description")} actions={<NoteEditorDialog />} />
      <NotesBoard notes={notes} />
    </>
  );
}
