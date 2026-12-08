"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { customer, fileShare, STORAGE_IDS, type StorageId } from "@/db/schema";
import { resolveExpiry } from "@/components/files/expiry";
import type { ActionResult, ShareFormValues } from "@/components/files/types";
import { z } from "@/lib/zod-it";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { UserError, userMessage } from "@/server/errors";
import { deleteEntries, makeDir, moveEntries, renameEntry } from "@/server/files/drive";
import { addRecipients, createShare, deleteShare, extendShare, prepareTransferFolder, resendShareEmail, revealShareLink, revokeShare } from "@/server/files/shares";
import { normalizeDrivePath } from "@/server/files/storage";

// Every action: the session first (requireUser redirects by throwing, so it stays outside the
// try), then the untrusted input is validated, then the F1/F2 module does the work. Failures come
// back as `{ok:false, error}` (an Italian sentence for a toast), never as exceptions.

const MAX_ITEMS = 200;
const TRANSFER_PREFIX = "Trasferimenti/";

const storageSchema = z.enum(STORAGE_IDS, { error: "Archivio non valido" });
const nameSchema = z.string().trim().min(1, "Scrivi un nome").max(255, "Il nome è troppo lungo");
const idSchema = z.string().min(1).max(100);

/** Normalized, non-root paths (nothing in the UI may act on the root itself). */
function itemPaths(raw: unknown): string[] {
  const list = z.array(z.string().max(1024)).min(1, "Seleziona almeno un elemento").max(MAX_ITEMS, `Massimo ${MAX_ITEMS} elementi alla volta`).parse(raw);
  const paths = list.map((p) => normalizeDrivePath(p));
  if (paths.some((p) => p === "")) throw new UserError("La cartella principale non si può modificare");
  return [...new Set(paths)];
}

async function run<T extends object>(context: string, fn: () => Promise<T> | T): Promise<ActionResult<T>> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    return { ok: false, error: userMessage(e, context) };
  }
}

function touch(shareId?: string) {
  revalidatePath("/file");
  revalidatePath("/file/condivisioni");
  if (shareId) revalidatePath(`/file/condivisioni/${shareId}`);
}

// ---------------------------------------------------------------------------
// Folders and items
// ---------------------------------------------------------------------------

export async function createFolderAction(input: { storage: StorageId; parent: string; name: string }): Promise<ActionResult> {
  await requireUser();
  return run("createFolder", async () => {
    const i = z.object({ storage: storageSchema, parent: z.string().max(1024), name: nameSchema }).parse(input);
    await makeDir(i.storage, normalizeDrivePath(i.parent), i.name);
    touch();
    return {};
  });
}

export async function renameEntryAction(input: { storage: StorageId; path: string; newName: string }): Promise<ActionResult> {
  await requireUser();
  return run("renameEntry", async () => {
    const i = z.object({ storage: storageSchema, path: z.string().max(1024), newName: nameSchema }).parse(input);
    const [path] = itemPaths([i.path]);
    await renameEntry(i.storage, path, i.newName);
    touch();
    return {};
  });
}

export async function moveEntriesAction(input: { storage: StorageId; paths: string[]; destDir: string }): Promise<ActionResult> {
  await requireUser();
  return run("moveEntries", async () => {
    const i = z.object({ storage: storageSchema, paths: z.array(z.string()), destDir: z.string().max(1024) }).parse(input);
    await moveEntries(i.storage, itemPaths(i.paths), normalizeDrivePath(i.destDir));
    touch();
    return {};
  });
}

export async function deleteEntriesAction(input: { storage: StorageId; paths: string[] }): Promise<ActionResult> {
  await requireUser();
  return run("deleteEntries", async () => {
    const i = z.object({ storage: storageSchema, paths: z.array(z.string()) }).parse(input);
    await deleteEntries(i.storage, itemPaths(i.paths));
    touch();
    return {};
  });
}

// ---------------------------------------------------------------------------
// Shares and transfers
// ---------------------------------------------------------------------------

const shareSchema = z.object({
  title: z.string().trim().min(1, "Scrivi un titolo").max(200, "Il titolo è troppo lungo (massimo 200 caratteri)"),
  message: z.string().trim().max(2000, "Il messaggio è troppo lungo (massimo 2000 caratteri)"),
  expiry: z.unknown(),
  password: z.string().max(128, "La password può avere al massimo 128 caratteri"),
  recipients: z.array(z.string().max(320)).max(20, "Puoi inviare a massimo 20 destinatari"),
  customerId: z.string().max(100).nullable(),
  notifyOnDownload: z.boolean(),
  deleteFilesOnExpiry: z.boolean(),
});

const emailSchema = z.email();

/** Trimmed, lower-cased, de-duplicated; the first invalid address is named in the error. */
function parseEmails(list: string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const email = raw.trim().toLowerCase();
    if (!email) continue;
    if (!emailSchema.safeParse(email).success) throw new UserError(`«${raw.trim().slice(0, 80)}» non è un indirizzo email valido`);
    if (!out.includes(email)) out.push(email);
  }
  if (out.length > 20) throw new UserError("Puoi inviare a massimo 20 destinatari");
  return out;
}

/** The fields shared by "Condividi" and "Nuovo trasferimento", validated and turned into F2's input. */
function shareFields(raw: ShareFormValues, now: Date) {
  const v = shareSchema.parse(raw);
  const expiry = resolveExpiry(v.expiry, now);
  if (!expiry.ok) throw new UserError(expiry.error);
  const password = v.password === "" ? null : v.password;
  if (password !== null && password.length < 6) throw new UserError("La password deve avere almeno 6 caratteri");
  if (v.customerId && !getDb().select({ id: customer.id }).from(customer).where(eq(customer.id, v.customerId)).get()) {
    throw new UserError("Cliente non trovato");
  }
  return {
    title: v.title,
    message: v.message === "" ? null : v.message,
    expiresAt: expiry.expiresAt,
    password,
    recipients: parseEmails(v.recipients),
    customerId: v.customerId,
    notifyOnDownload: v.notifyOnDownload,
    deleteFilesOnExpiry: v.deleteFilesOnExpiry,
  };
}

/** "Condividi": a public link to existing items (files or folders) of an archive. */
export async function createLinkShareAction(input: { storage: StorageId; paths: string[]; form: ShareFormValues }): Promise<ActionResult<{ shareId: string; url: string }>> {
  const user = await requireUser();
  return run("createLinkShare", async () => {
    const storage = storageSchema.parse(input?.storage);
    const paths = itemPaths(input?.paths);
    const f = shareFields(input.form, new Date());
    const { share, url } = await createShare(
      getDb(),
      { kind: "link", storage, paths, ...f, deleteFilesOnExpiry: false },
      user.id,
      getDeps(),
    );
    touch(share.id);
    return { shareId: share.id, url };
  });
}

/** Transfer step 1 (at send time): the folder the files are uploaded into. */
export async function prepareTransferAction(input: { storage: StorageId; title: string }): Promise<ActionResult<{ dir: string }>> {
  await requireUser();
  return run("prepareTransfer", async () => {
    const i = z.object({ storage: storageSchema, title: z.string().trim().min(1, "Scrivi un titolo").max(200, "Il titolo è troppo lungo (massimo 200 caratteri)") }).parse(input);
    const dir = await prepareTransferFolder(i.storage, i.title, new Date());
    return { dir };
  });
}

/** Transfer step 3: the files are in `dir`, now the share (and the emails). */
export async function createTransferAction(input: { storage: StorageId; dir: string; form: ShareFormValues }): Promise<ActionResult<{ shareId: string; url: string }>> {
  const user = await requireUser();
  return run("createTransfer", async () => {
    const storage = storageSchema.parse(input?.storage);
    const dir = normalizeDrivePath(z.string().max(1024).parse(input?.dir));
    if (!dir.startsWith(TRANSFER_PREFIX)) throw new UserError("Cartella del trasferimento non valida");
    const f = shareFields(input.form, new Date());
    // the whole folder is shared: what it holds is exactly what the sender uploaded for this transfer
    const { share, url } = await createShare(getDb(), { kind: "trasferimento", storage, paths: [dir], ...f }, user.id, getDeps());
    touch(share.id);
    return { shareId: share.id, url };
  });
}

/** The sender gave up (or the upload failed): drop the transfer folder unless a share already uses it. */
export async function discardTransferAction(input: { storage: StorageId; dir: string }): Promise<ActionResult> {
  await requireUser();
  return run("discardTransfer", async () => {
    const storage = storageSchema.parse(input?.storage);
    const dir = normalizeDrivePath(z.string().max(1024).parse(input?.dir));
    if (!dir.startsWith(TRANSFER_PREFIX)) throw new UserError("Cartella del trasferimento non valida");
    const used = getDb()
      .select({ paths: fileShare.paths })
      .from(fileShare)
      .where(eq(fileShare.storage, storage))
      .all()
      .some((s) => s.paths.includes(dir));
    if (used) return {};
    await deleteEntries(storage, [dir]);
    return {};
  });
}

export async function revealShareLinkAction(shareId: string): Promise<ActionResult<{ url: string }>> {
  await requireUser();
  return run("revealShareLink", async () => ({ url: await revealShareLink(getDb(), idSchema.parse(shareId)) }));
}

export async function revokeShareAction(shareId: string): Promise<ActionResult> {
  await requireUser();
  return run("revokeShare", async () => {
    const id = idSchema.parse(shareId);
    await revokeShare(getDb(), id);
    touch(id);
    return {};
  });
}

export async function extendShareAction(shareId: string, expiry: unknown): Promise<ActionResult> {
  await requireUser();
  return run("extendShare", async () => {
    const id = idSchema.parse(shareId);
    const r = resolveExpiry(expiry, new Date());
    if (!r.ok) throw new UserError(r.error);
    await extendShare(getDb(), id, r.expiresAt);
    touch(id);
    return {};
  });
}

export async function resendShareEmailAction(shareId: string, recipientId: string): Promise<ActionResult> {
  const user = await requireUser();
  return run("resendShareEmail", async () => {
    await resendShareEmail(getDb(), idSchema.parse(recipientId), getDeps(), user.id);
    touch(idSchema.parse(shareId));
    return {};
  });
}

/** `emails`: what the user typed (comma, space or line separated). */
export async function addRecipientsAction(shareId: string, emails: string): Promise<ActionResult> {
  const user = await requireUser();
  return run("addRecipients", async () => {
    const id = idSchema.parse(shareId);
    const list = parseEmails(z.string().max(5000).parse(emails).split(/[\s,;]+/));
    if (list.length === 0) throw new UserError("Scrivi almeno un indirizzo email");
    await addRecipients(getDb(), id, list, getDeps(), user.id);
    touch(id);
    return {};
  });
}

export async function deleteShareAction(shareId: string): Promise<ActionResult> {
  await requireUser();
  return run("deleteShare", async () => {
    const id = idSchema.parse(shareId);
    await deleteShare(getDb(), id);
    touch(id);
    return {};
  });
}
