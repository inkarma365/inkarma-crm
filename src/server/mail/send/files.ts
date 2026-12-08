/**
 * Where the files uploaded to a draft live: `${DATA_DIR}/mail-uploads/<draftId>/<attachmentId>`.
 * The name on disk is the attachment id, never the user's file name.
 */
import { rm, readdir, stat } from "node:fs/promises";
import path from "node:path";

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function mailUploadsDir(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? "./data", "mail-uploads");
}

/** Folder of a draft; throws on anything that is not a plain id (no separators, no `..`). */
export function draftUploadsDir(draftId: string): string {
  if (!SAFE_ID.test(draftId)) throw new Error("invalid draft id");
  return path.join(/*turbopackIgnore: true*/ mailUploadsDir(), draftId);
}

export function uploadPath(draftId: string, attachmentId: string): string {
  if (!SAFE_ID.test(attachmentId)) throw new Error("invalid attachment id");
  return path.join(/*turbopackIgnore: true*/ draftUploadsDir(draftId), attachmentId);
}

export async function deleteUploadFile(draftId: string, attachmentId: string): Promise<void> {
  await rm(/*turbopackIgnore: true*/ uploadPath(draftId, attachmentId), { force: true });
}

export async function deleteDraftUploads(draftId: string): Promise<void> {
  await rm(/*turbopackIgnore: true*/ draftUploadsDir(draftId), { recursive: true, force: true });
}

/** Draft folders older than `before` (candidates for the daily cleanup). */
export async function listUploadFolders(before: Date): Promise<string[]> {
  const root = mailUploadsDir();
  let names: string[];
  try {
    names = await readdir(/*turbopackIgnore: true*/ root);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    if (!SAFE_ID.test(name)) continue;
    try {
      const s = await stat(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ root, name));
      if (s.isDirectory() && s.mtime < before) out.push(name);
    } catch {}
  }
  return out;
}
