/**
 * The body of a message for the reader: HTML fetched from the server when opened, cleaned and kept
 * in a small in-memory cache; the text is already in the database.
 */
import { eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailFolder, mailMessage, mailSenderPref } from "@/db/schema";
import { normalizeEmail } from "@/domain/mail/addresses";
import { makeSnippet } from "@/domain/mail/text";
import type { MailUser } from "./access";
import { withImap, type MailDeps } from "./imap/pool";
import type { ImapBodySummary } from "./imap/types";
import { requireMessage } from "./message-access";
import { plainTextDocument, sanitizeEmailHtml, type SanitizedEmail } from "./sanitize";
import { readBody } from "./sync";

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const CACHE_BYTES = 30 * 1024 * 1024;
const STRUCTURES = 2_000;

type Caches = {
  documents: Map<string, SanitizedEmail>;
  bytes: number;
  structures: Map<string, ImapBodySummary>;
};
const g = globalThis as { __crmMailBodies?: Caches };
const caches = (): Caches => (g.__crmMailBodies ??= { documents: new Map(), bytes: 0, structures: new Map() });

const sizeOf = (d: SanitizedEmail) => d.html.length * 2;

function remember(key: string, document: SanitizedEmail): void {
  const c = caches();
  if (sizeOf(document) > CACHE_BYTES / 4) return;
  const old = c.documents.get(key);
  if (old) c.bytes -= sizeOf(old);
  c.documents.delete(key);
  c.documents.set(key, document);
  c.bytes += sizeOf(document);
  for (const [k, v] of c.documents) {
    if (c.bytes <= CACHE_BYTES) break;
    c.documents.delete(k);
    c.bytes -= sizeOf(v);
  }
}

/** Tests only. */
export function clearBodyCaches(): void {
  delete g.__crmMailBodies;
}

type Located = { id: string; accountId: string; folderId: string; uid: number };

/**
 * MIME structure (which parts are text, HTML, attachments) of messages, asked to the server once.
 * A mailbox that is failing is not contacted: the reader then shows the stored text.
 */
export async function loadStructures(db: Db, messages: Located[], deps: Partial<MailDeps> = {}): Promise<Map<string, ImapBodySummary>> {
  const known = caches().structures;
  const missing = messages.filter((m) => m.uid > 0 && !known.has(m.id));
  for (const accountId of new Set(missing.map((m) => m.accountId))) {
    const state = db.select({ s: mailAccount.syncState }).from(mailAccount).where(eq(mailAccount.id, accountId)).get();
    if (state?.s.status === "errore") continue;
    const mine = missing.filter((m) => m.accountId === accountId);
    const folders = db
      .select({ id: mailFolder.id, path: mailFolder.path })
      .from(mailFolder)
      .where(inArray(mailFolder.id, [...new Set(mine.map((m) => m.folderId))]))
      .all();
    try {
      await withImap(
        db,
        accountId,
        async (port) => {
          for (const folder of folders) {
            const here = mine.filter((m) => m.folderId === folder.id);
            for (const header of await port.fetchHeaders(folder.path, { uids: here.map((m) => m.uid) })) {
              const message = here.find((m) => m.uid === header.uid);
              if (message) known.set(message.id, header.body);
            }
          }
        },
        deps,
      );
    } catch {
      // server unreachable: the stored text is shown
    }
  }
  const result = new Map<string, ImapBodySummary>();
  for (const m of messages) {
    const s = known.get(m.id);
    if (s) result.set(m.id, s);
  }
  for (const key of known.keys()) {
    if (known.size <= STRUCTURES) break;
    known.delete(key);
  }
  return result;
}

/** Downloads the text of a message stored without it (spam, trash, a failed download). */
export async function ensureBodyText(db: Db, messageId: string, deps: Partial<MailDeps> = {}): Promise<string | null> {
  const row = db
    .select({ message: mailMessage, path: mailFolder.path })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .where(eq(mailMessage.id, messageId))
    .get();
  if (!row) return null;
  const { message, path } = row;
  if (message.bodyState !== "nessuno" || message.uid <= 0) return message.bodyText;
  const structure = (await loadStructures(db, [message], deps)).get(messageId);
  if (!structure) return null;
  const body = await withImap(db, message.accountId, (port) => readBody(port, path, { uid: message.uid, body: structure }), deps).catch(
    () => null,
  );
  if (!body) return null;
  db.update(mailMessage)
    .set({ bodyText: body.text, bodyState: body.truncated ? "troncato" : "testo", snippet: makeSnippet(body.text) })
    .where(eq(mailMessage.id, messageId))
    .run();
  return body.text;
}

/** Whether the user chose «Mostra sempre le immagini» for this sender. */
export function showImagesFor(db: Db, address: string): boolean {
  const row = db
    .select({ show: mailSenderPref.showImages })
    .from(mailSenderPref)
    .where(eq(mailSenderPref.address, normalizeEmail(address)))
    .get();
  return row?.show ?? false;
}

export function setSenderImages(db: Db, address: string, showImages: boolean): void {
  const key = normalizeEmail(address);
  if (!key) return;
  db.insert(mailSenderPref)
    .values({ address: key, showImages })
    .onConflictDoUpdate({ target: mailSenderPref.address, set: { showImages } })
    .run();
}

export const cidUrlFor = (messageId: string, partId: string) =>
  `/api/posta/allegati/${encodeURIComponent(messageId)}/${encodeURIComponent(partId)}?inline=1`;

/**
 * The document for the reader's iframe. `images` omitted = the sender's preference. A message
 * without HTML (or an unreachable server) gives its text as a document.
 */
export async function getMessageBody(
  db: Db,
  user: MailUser,
  messageId: string,
  opts: { images?: boolean } = {},
  deps: Partial<MailDeps> = {},
): Promise<SanitizedEmail & { images: boolean }> {
  const { message, folder } = requireMessage(db, user, messageId);
  // a suspicious message never loads anything from outside, whoever asks (reader, print, a typed URL)
  const suspicious = !!message.triage?.isPhishing || folder.specialUse === "junk";
  const images = !suspicious && (opts.images ?? showImagesFor(db, message.fromAddress));
  const key = `${messageId}|${images ? 1 : 0}`;
  const cached = caches().documents.get(key);
  if (cached) return { ...cached, images };

  const structure = (await loadStructures(db, [message], deps)).get(messageId);
  const part = structure?.html;
  if (structure && part) {
    const content = await withImap(
      db,
      message.accountId,
      (port) => port.fetchBodyParts(folder.path, message.uid, [part.partId], { maxBytes: MAX_HTML_BYTES }),
      deps,
    ).catch((e: unknown) => {
      if (message.bodyText === null) throw e;
      return null;
    });
    const html = content?.[part.partId]?.text;
    if (html !== undefined) {
      const document = sanitizeEmailHtml(html, {
        allowRemoteImages: images,
        cidUrl: (cid) => {
          const found = message.attachments.find((a) => a.cid === cid && a.mime.startsWith("image/"));
          return found ? cidUrlFor(messageId, found.partId) : null;
        },
      });
      remember(key, document);
      return { ...document, images };
    }
  }
  const text = (await ensureBodyText(db, messageId, deps)) ?? "";
  return { html: plainTextDocument(text), blockedImages: 0, images };
}
