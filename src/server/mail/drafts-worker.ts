/**
 * Sends the approved drafts (docs/posta/DESIGN.md «Invio»). A send happens at most once: the row is
 * claimed with `UPDATE … WHERE status='programmata'`, and anything interrupted after the claim is
 * left for a person to check, never retried by itself.
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { Readable } from "node:stream";
import { and, asc, eq, inArray, isNotNull, lt, lte, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailDraft, mailFolder, mailMessage, setting, user as userTable } from "@/db/schema";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { UserError, userError } from "@/server/errors";
import { canAccessAccount } from "./access";
import { getAccountCredentials, type AccountCredentials } from "./accounts";
import { attachmentsLimitBytes, draftMetaKey, draftSourceAccountIds, type DraftRow } from "./drafts";
import { publishMailEvent } from "./events";
import { withImap, type MailDeps } from "./imap/pool";
import { IMAP_FLAGS, type ImapPort } from "./imap/types";
import { composeDraft, newMessageId, type ComposeAttachment } from "./send/compose";
import { deleteDraftUploads, listUploadFolders, uploadPath } from "./send/files";
import { getSmtpPort, type SmtpPort } from "./send/smtp";

export const SEND_TICK_MS = 5_000;
const STALE_SENDING_MS = 10 * 60_000;
const KEEP_FINISHED_MS = 7 * 86_400_000;
const BATCH = 10;

// i18n: data (stored in `mail_draft.error`, PIANO §7.3)
export const INTERRUPTED = "Invio interrotto: controlla in Inviata prima di riprovare";
// i18n: data (stored in `mail_draft.error`, PIANO §7.3)
export const NO_SENT_FOLDER = "Inviata, ma non salvata nella posta inviata: la casella non ha una cartella Inviata";
// i18n: data (stored in `mail_draft.error`, PIANO §7.3)
export const APPEND_FAILED = "Inviata, ma non è stato possibile salvarla nella cartella Inviata";
// i18n: data (stored in `mail_draft.error`, PIANO §7.3)
const REVOKED = "Chi aveva approvato non ha più accesso alla casella: rileggi e approva di nuovo";

export type SendDeps = {
  now?: () => Date;
  smtp?: SmtpPort;
  openImap?: (account: AccountCredentials) => Promise<ImapPort>;
  secretsKey?: string;
  env?: Record<string, string | undefined>;
};

type MessageRow = typeof mailMessage.$inferSelect;

const announce = (accountId: string, id: string) => publishMailEvent({ type: "draft:update", accountId, ids: [id] });
const describe = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : "errore sconosciuto");

function fail(db: Db, row: DraftRow, message: string, now: Date, extra: Partial<typeof mailDraft.$inferInsert> = {}): void {
  db.update(mailDraft)
    .set({ ...extra, status: "errore", error: message, version: row.version + 1, updatedAt: now })
    .where(and(eq(mailDraft.id, row.id), eq(mailDraft.status, "in_invio")))
    .run();
  announce(row.accountId, row.id);
}

/** Sends left `in_invio` by a crash or a restart: the message may or may not have gone. */
export function failInterruptedSends(db: Db, now: Date): number {
  const stale = db
    .select()
    .from(mailDraft)
    .where(and(eq(mailDraft.status, "in_invio"), lt(mailDraft.updatedAt, new Date(now.getTime() - STALE_SENDING_MS))))
    .all();
  for (const row of stale) fail(db, row, INTERRUPTED, now);
  return stale.length;
}

/** Takes a due draft; null when it is not due any more or another process has it. */
function claim(db: Db, id: string, now: Date): DraftRow | null {
  const row = db.select().from(mailDraft).where(eq(mailDraft.id, id)).get();
  if (!row) return null;
  const email = db.select({ email: mailAccount.email }).from(mailAccount).where(eq(mailAccount.id, row.accountId)).get();
  const changed = db
    .update(mailDraft)
    .set({
      status: "in_invio",
      attempts: row.attempts + 1,
      // kept across retries, so a copy that did leave can be recognised in Sent
      sentMessageId: row.sentMessageId ?? newMessageId(email?.email ?? ""),
      version: row.version + 1,
      updatedAt: now,
    })
    .where(
      and(
        eq(mailDraft.id, id),
        eq(mailDraft.version, row.version),
        eq(mailDraft.status, "programmata"),
        isNotNull(mailDraft.approvedById),
        isNotNull(mailDraft.approvedAt),
        lte(mailDraft.sendAt, now),
      ),
    )
    .run().changes;
  if (Number(changed) !== 1) return null;
  announce(row.accountId, id);
  return db.select().from(mailDraft).where(eq(mailDraft.id, id)).get()!;
}

/**
 * The message being answered or forwarded. If its row is gone (the folder was resynchronized), a
 * reply falls back to the latest message of the thread written by one of the recipients.
 */
function originalOf(db: Db, row: DraftRow): MessageRow | null {
  if (row.kind === "nuova") return null;
  if (row.replyToMessageId) {
    const m = db.select().from(mailMessage).where(eq(mailMessage.id, row.replyToMessageId)).get();
    if (m) return m;
  }
  if (!row.threadId || row.kind === "inoltro") return null;
  const recipients = new Set(row.to.map((a) => a.address));
  const thread = db
    .select()
    .from(mailMessage)
    .where(and(eq(mailMessage.accountId, row.accountId), eq(mailMessage.threadId, row.threadId)))
    .orderBy(asc(mailMessage.receivedAt))
    .all();
  return thread.filter((m) => recipients.has(m.fromAddress)).at(-1) ?? null;
}

function locate(db: Db, message: MessageRow): { path: string; uid: number } | null {
  const folder = db.select().from(mailFolder).where(eq(mailFolder.id, message.folderId)).get();
  if (!folder || (folder.uidValidity !== null && folder.uidValidity !== message.uidValidity)) return null;
  return { path: folder.path, uid: message.uid };
}

async function readAll(stream: Readable, limit: number, tooBig: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk as Buffer);
    size += buffer.length;
    if (size > limit) {
      stream.destroy();
      throw new UserError(tooBig);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

/** The mailbox's «operations» connection (one sequence at a time), with the injected dependencies. */
function imapRunner(db: Db, deps: SendDeps) {
  const overrides: Partial<MailDeps> = {
    ...(deps.openImap ? { openImap: deps.openImap } : {}),
    ...(deps.secretsKey ? { secretsKey: deps.secretsKey } : {}),
  };
  return <T>(accountId: string, fn: (port: ImapPort) => Promise<T>) => withImap(db, accountId, fn, overrides);
}
type ImapRunner = ReturnType<typeof imapRunner>;

async function loadAttachments(db: Db, row: DraftRow, imap: ImapRunner): Promise<ComposeAttachment[]> {
  const limit = attachmentsLimitBytes(db);
  // i18n: data (stored in `mail_draft.error`, PIANO §7.3)
  const tooBig = "Gli allegati superano il limite consentito: toglierne qualcuno";
  const out: ComposeAttachment[] = [];
  let total = 0;
  for (const a of row.attachments) {
    let content: Buffer;
    if (a.source === "upload") {
      const file = uploadPath(row.id, a.id);
      let size: number;
      try {
        size = (await stat(/*turbopackIgnore: true*/ file)).size;
      } catch {
        // i18n: data (stored in `mail_draft.error`, PIANO §7.3)
        throw new UserError(`L'allegato «${a.filename}» non c'è più: caricalo di nuovo`);
      }
      if (total + size > limit) throw new UserError(tooBig);
      content = await readAll(createReadStream(/*turbopackIgnore: true*/ file), limit - total, tooBig);
    } else {
      const message = a.messageId ? db.select().from(mailMessage).where(eq(mailMessage.id, a.messageId)).get() : undefined;
      const at = message && locate(db, message);
      // i18n: data (stored in `mail_draft.error`, PIANO §7.3)
      const gone = `L'allegato «${a.filename}» dell'email originale non è più disponibile: toglilo`;
      if (!message || !at || !a.partId) throw new UserError(gone);
      const partId = a.partId;
      const room = limit - total;
      try {
        content = await imap(message.accountId, async (port) =>
          readAll((await port.downloadPart(at.path, at.uid, partId)).stream, room, tooBig),
        );
      } catch (e) {
        if (e instanceof UserError) throw e;
        console.error(`[mail:send] draft ${row.id}: attachment download failed (${describe(e)})`);
        // i18n: data (stored in `mail_draft.error`, PIANO §7.3)
        throw new UserError(`Non riesco a scaricare l'allegato «${a.filename}» dal server di posta: riprova`);
      }
    }
    total += content.length;
    out.push({ filename: a.filename, mime: a.mime || "application/octet-stream", size: content.length, content });
  }
  return out;
}

/** Copy in Sent and `\Answered` on the original. Failures only produce a warning: the mail has left. */
async function afterSend(db: Db, row: DraftRow, raw: Buffer, original: MessageRow | null, imap: ImapRunner): Promise<string[]> {
  const warnings: string[] = [];
  try {
    const known = db
      .select({ path: mailFolder.path })
      .from(mailFolder)
      .where(and(eq(mailFolder.accountId, row.accountId), eq(mailFolder.specialUse, "sent")))
      .get();
    const saved = await imap(row.accountId, async (port) => {
      // not synchronized yet: ask the server
      const sent = known ?? (await port.listFolders()).find((f) => f.specialUse === "sent" && f.selectable);
      if (sent) await port.append(sent.path, raw, [IMAP_FLAGS.seen]);
      return !!sent;
    });
    if (!saved) warnings.push(NO_SENT_FOLDER);
  } catch (e) {
    console.error(`[mail:send] draft ${row.id}: APPEND failed (${describe(e)})`);
    warnings.push(APPEND_FAILED);
  }

  if (original && (row.kind === "risposta" || row.kind === "risposta_tutti")) {
    db.update(mailMessage).set({ answered: true }).where(eq(mailMessage.id, original.id)).run();
    publishMailEvent({ type: "message:update", accountId: original.accountId, ids: [original.id] });
    const at = locate(db, original);
    if (at) {
      try {
        await imap(original.accountId, (port) => port.addFlags(at.path, [at.uid], [IMAP_FLAGS.answered]));
      } catch (e) {
        console.error(`[mail:send] draft ${row.id}: \\Answered failed (${describe(e)})`);
      }
    }
  }
  return warnings;
}

/** Sends one claimed draft. */
async function sendClaimed(db: Db, row: DraftRow, deps: SendDeps): Promise<void> {
  const now = deps.now ?? (() => new Date());
  const imap = imapRunner(db, deps);
  let mail: Awaited<ReturnType<typeof composeDraft>>;
  let original: MessageRow | null;
  let rejected: string[];
  try {
    const account = db.select().from(mailAccount).where(eq(mailAccount.id, row.accountId)).get()!;
    // i18n: data (stored in `mail_draft.error`, PIANO §7.3)
    if (!account.enabled) throw new UserError("La casella è disattivata: riattivala e riprova");
    const approver = db
      .select({ id: userTable.id, role: userTable.role, banned: userTable.banned })
      .from(userTable)
      .where(eq(userTable.id, row.approvedById!))
      .get();
    const person =
      approver && !approver.banned
        ? { id: approver.id, role: approver.role === "admin" ? ("admin" as const) : ("user" as const) }
        : null;
    if (!person || !draftSourceAccountIds(db, row).every((id) => canAccessAccount(db, person, id))) {
      fail(db, row, REVOKED, now(), { approvedById: null, approvedAt: null, sentMessageId: null });
      return;
    }
    const credentials = getAccountCredentials(db, row.accountId, { secretsKey: deps.secretsKey });
    original = originalOf(db, row);
    // a forward without the forwarded email would send only the note: the person approved both
    if (row.kind === "inoltro" && !original) {
      throw userError(mailErrors, "drafts.forwardGone");
    }
    mail = await composeDraft({
      account: { email: account.email, displayName: account.displayName, signature: account.signature },
      draft: row,
      original,
      attachments: await loadAttachments(db, row, imap),
      messageId: row.sentMessageId!,
      date: now(),
    });
    const result = await (deps.smtp ?? getSmtpPort()).send(credentials, mail);
    rejected = result.rejected;
  } catch (e) {
    if (!(e instanceof UserError)) console.error(`[mail:send] draft ${row.id}: ${describe(e)}`);
    // i18n: data (stored in `mail_draft.error`, PIANO §7.3)
    fail(db, row, e instanceof UserError ? e.message : "Invio non riuscito. Riprova tra poco.", now());
    return;
  }

  // recorded before touching IMAP: from here on nothing may make it look unsent
  const warnings = rejected.length ? [`Non consegnata a: ${rejected.join(", ")}`] : [];
  db.update(mailDraft)
    .set({ status: "inviata", sentAt: now(), error: warnings.join(". ") || null, version: row.version + 1, updatedAt: now() })
    // `errore` too: a send declared interrupted that did get through is still sent
    .where(and(eq(mailDraft.id, row.id), inArray(mailDraft.status, ["in_invio", "errore"])))
    .run();
  announce(row.accountId, row.id);

  const after = await afterSend(db, row, mail.raw, original, imap);
  if (after.length) {
    db.update(mailDraft)
      .set({ error: [...warnings, ...after].join(". ") })
      .where(eq(mailDraft.id, row.id))
      .run();
    announce(row.accountId, row.id);
  }
  await deleteDraftUploads(row.id).catch((e) => console.error(`[mail:send] draft ${row.id}: ${describe(e)}`));
}

/** One worker round: every approved draft whose time has come. `MAIL_SYNC=off` disables it. */
export async function runSendTick(db: Db, deps: SendDeps = {}): Promise<{ claimed: number }> {
  if ((deps.env ?? process.env).MAIL_SYNC === "off") return { claimed: 0 };
  const now = deps.now ?? (() => new Date());
  failInterruptedSends(db, now());
  const due = db
    .select({ id: mailDraft.id })
    .from(mailDraft)
    .where(
      and(
        eq(mailDraft.status, "programmata"),
        isNotNull(mailDraft.approvedById),
        isNotNull(mailDraft.approvedAt),
        lte(mailDraft.sendAt, now()),
      ),
    )
    .orderBy(asc(mailDraft.sendAt))
    .limit(BATCH)
    .all();
  let claimed = 0;
  for (const { id } of due) {
    const row = claim(db, id, now());
    if (!row) continue;
    claimed++;
    try {
      await sendClaimed(db, row, deps);
    } catch (e) {
      console.error(`[mail:send] draft ${id}: ${describe(e)}`); // left `in_invio`: reported as interrupted later
    }
  }
  return { claimed };
}

/**
 * Daily: drafts sent or discarded more than 7 days ago, new emails left completely empty for a day (a
 * composer opened and abandoned when the page closed), with their files, and orphaned folders.
 */
export async function purgeOldDrafts(db: Db, now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - KEEP_FINISHED_MS);
  const abandoned = new Date(now.getTime() - 86_400_000);
  const old = db
    .select({ id: mailDraft.id })
    .from(mailDraft)
    .where(
      or(
        and(eq(mailDraft.status, "scartata"), lt(mailDraft.updatedAt, before)),
        and(eq(mailDraft.status, "inviata"), lt(mailDraft.sentAt, before)),
        and(
          eq(mailDraft.status, "bozza"),
          eq(mailDraft.kind, "nuova"),
          lt(mailDraft.updatedAt, abandoned),
          sql`trim(${mailDraft.subject}) = '' and trim(${mailDraft.body}) = ''
            and ${mailDraft.to} = '[]' and ${mailDraft.cc} = '[]' and ${mailDraft.bcc} = '[]'
            and ${mailDraft.attachments} = '[]'`,
        ),
      ),
    )
    .all();
  for (const { id } of old) {
    db.delete(mailDraft)
      .where(and(eq(mailDraft.id, id), ne(mailDraft.status, "programmata")))
      .run();
    db.delete(setting)
      .where(eq(setting.key, draftMetaKey(id)))
      .run();
    await deleteDraftUploads(id);
  }
  // folders left behind by a deleted mailbox or an upload that never reached its row
  for (const folder of await listUploadFolders(new Date(now.getTime() - 86_400_000))) {
    if (!db.select({ id: mailDraft.id }).from(mailDraft).where(eq(mailDraft.id, folder)).get()) await deleteDraftUploads(folder);
  }
  return old.length;
}

type WorkerGlobal = typeof globalThis & { __crmMailSendWorker?: () => void };

/** Process-wide timers: sends every 5 s, cleanup once a day. Returns the function that stops them. */
export function startDraftsWorker(getDb: () => Db): () => void {
  const g = globalThis as WorkerGlobal;
  if (g.__crmMailSendWorker) return g.__crmMailSendWorker;
  if (process.env.MAIL_SYNC === "off") return () => {};
  const step = (name: string, run: () => Promise<unknown>) => {
    let running = false;
    return async () => {
      if (running) return;
      running = true;
      try {
        await run();
      } catch (e) {
        console.error(`[mail:${name}] ${describe(e)}`);
      } finally {
        running = false;
      }
    };
  };
  const send = step("send", () => runSendTick(getDb()));
  const cleanup = step("cleanup", () => purgeOldDrafts(getDb()));
  const timers = [setInterval(send, SEND_TICK_MS), setInterval(cleanup, 86_400_000)];
  // the first cleanup soon after the start: a daily timer alone never fires with frequent restarts
  const first = setTimeout(cleanup, 60_000);
  for (const t of [...timers, first]) t.unref();
  const stop = () => {
    clearTimeout(first);
    for (const t of timers) clearInterval(t);
    delete g.__crmMailSendWorker;
  };
  g.__crmMailSendWorker = stop;
  return stop;
}
