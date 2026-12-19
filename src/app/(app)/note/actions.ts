"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { getLocale, getT } from "@/i18n/server";
import notesMsg from "@/i18n/messages/notes";
import { requireUser } from "@/lib/session";
import { userMessage } from "@/server/errors";
import { createUserNote, deleteUserNote, updateUserNote, type UserNoteInput } from "@/server/user-notes";

/**
 * "Note" actions. Every action re-checks the session; the service only ever touches the caller's
 * own notes, so an id of someone else's note answers "not found".
 */

type Fail = { ok: false; error: string };
export type NoteActionResult = { ok: true; id: string } | Fail;

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;
const isInput = (v: unknown): v is UserNoteInput =>
  !!v && typeof v === "object" && typeof (v as UserNoteInput).title === "string" && typeof (v as UserNoteInput).body === "string";

async function badRequest(): Promise<Fail> {
  return { ok: false, error: (await getT(notesMsg))("errors.badRequest") };
}

async function fail(e: unknown, context: string): Promise<Fail> {
  return { ok: false, error: userMessage(e, context, await getLocale()) };
}

/** Creates a note (no `id`) or changes one of the caller's notes. */
export async function saveNoteAction(id: string | null, input: UserNoteInput): Promise<NoteActionResult> {
  const user = await requireUser();
  if ((id !== null && !isId(id)) || !isInput(input)) return badRequest();
  try {
    const row = id ? updateUserNote(getDb(), user.id, id, input) : createUserNote(getDb(), user.id, input);
    revalidatePath("/note");
    return { ok: true, id: row.id };
  } catch (e) {
    return fail(e, "saveNote");
  }
}

export async function deleteNoteAction(id: string): Promise<NoteActionResult> {
  const user = await requireUser();
  if (!isId(id)) return badRequest();
  try {
    deleteUserNote(getDb(), user.id, id);
    revalidatePath("/note");
    return { ok: true, id };
  } catch (e) {
    return fail(e, "deleteNote");
  }
}
