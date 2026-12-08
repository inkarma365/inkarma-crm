// Shares and transfers (docs/domini-servizi/DESIGN-FILE.md §5): public links to files of the CRM
// storages, with optional expiry and password, personal links emailed to recipients, deletion of
// a transfer's files at expiry. Public access rules live in shares-access.ts, downloads in
// shares-download.ts.
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  customer,
  fileShare,
  fileShareDownload,
  fileShareRecipient,
  STORAGE_IDS,
  user,
  type StorageId,
} from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/domain/crypto";
import { romeDateKey } from "@/domain/rome-time";
import { z } from "@/lib/zod-it";
import { publicBaseUrl, requirePublicBaseUrl, type Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { brandFromSettings, brandWithLogo, type Brand } from "@/server/email/brand";
import { shareEmail, type ShareEmailParts } from "@/server/email/content";
import { composeEmail, logoAttachments, type ComposedEmail } from "@/server/email/send";
import { SMTP_MISSING } from "@/server/mailer";
import { isPublicToken } from "@/server/public-job";
import { getSecretsKey } from "@/server/secrets";
import { getSettings } from "@/server/settings";
import {
  hashSharePassword,
  hashShareToken,
  isCleanPath,
  isInsideTransferRoot,
  newShareToken,
  pathsOverlap,
  PASSWORD_MAX,
  PASSWORD_MIN,
  TRANSFER_ROOT,
} from "./shares-access";
import { getDriver, normalizeDrivePath } from "./storage";
import type { StorageDriver } from "./types";

export type FileShare = typeof fileShare.$inferSelect;
export type FileShareRecipient = typeof fileShareRecipient.$inferSelect;
export type FileShareDownload = typeof fileShareDownload.$inferSelect;

export type CreateShareInput = {
  kind: "link" | "trasferimento";
  storage: StorageId;
  paths: string[];
  title: string;
  message?: string | null;
  /** null = never. */
  expiresAt: Date | null;
  password?: string | null;
  deleteFilesOnExpiry?: boolean;
  notifyOnDownload?: boolean;
  customerId?: string | null;
  recipients?: string[];
  /** The approved `api_action` this share comes from (an agent's proposal); marks the share "proposta dall'agente". */
  proposedByActionId?: string | null;
};

export const MAX_RECIPIENTS = 20;
/** Files listed in an email before "e altri N". */
const EMAIL_FILE_LINES = 20;
/** Entries read from the storage to describe a share in an email (a huge folder is not walked in full). */
const SUMMARY_MAX_ENTRIES = 5000;
/** Shares processed per maintenance run. */
const MAINTENANCE_BATCH = 50;

// Shares whose files are being deleted right now. The claim is taken synchronously, together with
// the checks that allow the deletion, before the first await: while it holds, the share cannot be
// extended or deleted again and no new share may cover those files (one process runs the CRM).
const gShares = globalThis as { __shareFilesDeleting?: Map<string, FileShare>; __shareCleanupTries?: Map<string, number> };
const deletingFiles = (): Map<string, FileShare> => (gShares.__shareFilesDeleting ??= new Map());
/** When each pending file cleanup was last tried, so blocked ones do not starve the others. */
const cleanupTries = (): Map<string, number> => (gShares.__shareCleanupTries ??= new Map());

function assertFilesNotBeingDeleted(storage: string, paths: readonly string[]): void {
  for (const d of deletingFiles().values()) {
    if (d.storage === storage && d.paths.some((dp) => paths.some((p) => pathsOverlap(dp, p)))) {
      throw new UserError("Alcuni di questi file sono in fase di eliminazione: riprova tra qualche minuto");
    }
  }
}

function assertShareNotBeingDeleted(id: string): void {
  if (deletingFiles().has(id)) throw new UserError("I file di questa condivisione sono in fase di eliminazione: riprova tra qualche minuto");
}

export type ShareStatus = "attivo" | "scaduto" | "revocato";

/** Revoked wins over expired; "expired" also covers a share the maintenance already processed. */
export function shareStatus(s: Pick<FileShare, "revokedAt" | "expiresAt" | "expiredAt">, now: Date): ShareStatus {
  if (s.revokedAt) return "revocato";
  if (s.expiredAt || (s.expiresAt && s.expiresAt.getTime() <= now.getTime())) return "scaduto";
  return "attivo";
}

/** `<base>/t/<token>`; `baseUrl` defaults to PUBLIC_BASE_URL (emails pass `deps.baseUrl`). */
export function shareUrl(token: string, baseUrl: string = publicBaseUrl()): string {
  return `${baseUrl.replace(/\/+$/, "")}/t/${token}`;
}

const tokenAad = (kind: "share" | "recipient", id: string) => `${kind}:${id}`;

// ---------------------------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------------------------

const inputSchema = z.object({
  kind: z.enum(["link", "trasferimento"], { error: "Tipo di condivisione non valido" }),
  storage: z.enum(STORAGE_IDS, { error: "Archivio non valido" }),
  title: z
    .string({ error: "Scrivi un titolo" })
    .trim()
    .min(1, "Scrivi un titolo")
    .max(200, "Il titolo è troppo lungo (massimo 200 caratteri)"),
  message: z
    .string()
    .trim()
    .max(2000, "Il messaggio è troppo lungo (massimo 2000 caratteri)")
    .nullish()
    .transform((v) => v || null),
  paths: z.array(z.string({ error: "Percorso non valido" }), { error: "Scegli almeno un file o una cartella" }).min(1, "Scegli almeno un file o una cartella").max(200, "Troppi elementi: massimo 200"),
});

/** Normalized, de-duplicated, lowercase email addresses (max 20); UserError on a bad one. */
export function parseRecipientEmails(raw: readonly string[] | undefined | null, max = MAX_RECIPIENTS): string[] {
  const out: string[] = [];
  for (const r of raw ?? []) {
    const email = String(r).trim().toLowerCase();
    if (!email) continue;
    if (!z.email().safeParse(email).success) throw new UserError(`Email non valida: ${email.slice(0, 80)}`);
    if (!out.includes(email)) out.push(email);
  }
  if (out.length > max) throw new UserError(`Troppi destinatari: massimo ${max}`);
  return out;
}

/** Password rules: empty = none, otherwise 6–128 characters. */
function parsePassword(raw: string | null | undefined): string | null {
  if (raw == null || raw === "") return null;
  if (raw.length < PASSWORD_MIN || raw.length > PASSWORD_MAX) {
    throw new UserError(`La password deve avere da ${PASSWORD_MIN} a ${PASSWORD_MAX} caratteri`);
  }
  return raw;
}

// ---------------------------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------------------------

type FileLine = { name: string; size: number | null };
type FileSummary = { files: FileLine[]; count: number; totalBytes: number; truncated: boolean };

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/**
 * What the share contains, for the emails: file names relative to the shared item's parent, the
 * count and the total size. Reads at most SUMMARY_MAX_ENTRIES entries; a storage error falls back
 * to the shared names (an email must not fail because a listing did).
 */
async function summarizeFiles(driver: StorageDriver, paths: string[]): Promise<FileSummary> {
  const files: FileLine[] = [];
  let count = 0;
  let totalBytes = 0;
  let truncated = false;
  try {
    outer: for (const p of paths) {
      const parent = p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "";
      for await (const e of driver.walk(p)) {
        if (e.type !== "file") continue;
        if (count >= SUMMARY_MAX_ENTRIES) {
          truncated = true;
          break outer;
        }
        count += 1;
        totalBytes += e.size ?? 0;
        if (files.length < EMAIL_FILE_LINES) files.push({ name: e.path.startsWith(parent) ? e.path.slice(parent.length) : baseName(e.path), size: e.size });
      }
    }
  } catch (e) {
    console.error("[shares] elenco file per l'email non riuscito", e);
    return { files: paths.slice(0, EMAIL_FILE_LINES).map((p) => ({ name: baseName(p), size: null })), count: paths.length, totalBytes: 0, truncated: false };
  }
  return { files, count, totalBytes, truncated };
}

export type ShareEmailInput = ShareEmailParts & {
  /** Branded layout of the agency; omitted → built from the company name only. */
  brand?: Brand;
};

/** Email to a recipient: branded HTML + plain text. The password is never in it. */
export function buildShareEmail(i: ShareEmailInput): ComposedEmail {
  const { subject, content } = shareEmail(i);
  return composeEmail(subject, content, i.brand ?? brandFromSettings({ company: { name: i.company } }));
}

function senderNameOf(db: Db, userId: string, fallback: string): string {
  const u = db.select({ name: user.name }).from(user).where(eq(user.id, userId)).get();
  return u?.name?.trim() || fallback;
}

/** Sends one recipient's email and records the outcome (`inviata` / `errore`); never throws. */
async function deliverToRecipient(
  db: Db,
  deps: Deps,
  share: FileShare,
  recipient: FileShareRecipient,
  token: string,
  mail: { sender: string; company: string; brand: Brand; summary: FileSummary },
): Promise<FileShareRecipient> {
  try {
    const { subject, text, html } = buildShareEmail({
      ...mail,
      title: share.title,
      message: share.message,
      expiresAt: share.expiresAt,
      hasPassword: !!share.passwordHash,
      url: shareUrl(token, deps.baseUrl),
    });
    const attachments = logoAttachments(mail.brand);
    await deps.mailer.send({ to: recipient.email, subject, text, html, ...(attachments.length ? { attachments } : {}) });
    db.update(fileShareRecipient)
      .set({ emailStatus: "inviata", emailError: null, sentAt: deps.now() })
      .where(eq(fileShareRecipient.id, recipient.id))
      .run();
  } catch (e) {
    console.error("[shares] invio email non riuscito", e instanceof Error ? e.message : e);
    const error = e instanceof Error && e.message === SMTP_MISSING ? SMTP_MISSING : "Invio dell'email non riuscito: copia il link e mandalo tu";
    db.update(fileShareRecipient).set({ emailStatus: "errore", emailError: error }).where(eq(fileShareRecipient.id, recipient.id)).run();
  }
  return db.select().from(fileShareRecipient).where(eq(fileShareRecipient.id, recipient.id)).get()!;
}

function newRecipientRow(shareId: string, email: string, key: string) {
  const token = newShareToken();
  const id = crypto.randomUUID();
  return {
    token,
    row: {
      id,
      shareId,
      email,
      tokenHash: hashShareToken(token),
      tokenEnc: encryptSecret(token, key, tokenAad("recipient", id)),
      emailStatus: "in_invio" as const,
      emailError: null,
      sentAt: null,
      firstDownloadAt: null,
      downloadCount: 0,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------------------------

/** Creates the share, emails the recipients (personal links), returns it with the generic link URL. */
export async function createShare(
  db: Db,
  input: CreateShareInput,
  byUserId: string,
  deps: Deps,
): Promise<{ share: FileShare; url: string; recipients: FileShareRecipient[] }> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new UserError(parsed.error.issues[0]?.message ?? "Dati non validi");
  const { kind, storage, title, message } = parsed.data;
  const now = deps.now();

  const recipients = parseRecipientEmails(input.recipients);
  const password = parsePassword(input.password);
  const expiresAt = input.expiresAt;
  if (expiresAt !== null && (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime())) {
    throw new UserError("La scadenza deve essere nel futuro");
  }
  const deleteFilesOnExpiry = input.deleteFilesOnExpiry ?? kind === "trasferimento";
  if (deleteFilesOnExpiry && kind !== "trasferimento") {
    throw new UserError("Solo i trasferimenti possono eliminare i file alla scadenza");
  }

  const paths = [...new Set(parsed.data.paths.map((p) => normalizeDrivePath(p)))];
  for (const p of paths) {
    if (p === "") throw new UserError("Non puoi condividere l'intero archivio: scegli file o cartelle");
    if (!isCleanPath(p)) throw new UserError("Percorso non valido");
    if (deleteFilesOnExpiry && !isInsideTransferRoot(p)) {
      throw new UserError(`I file da eliminare alla scadenza devono stare nella cartella ${TRANSFER_ROOT}`);
    }
  }

  const customerId = input.customerId || null;
  if (customerId && !db.select({ id: customer.id }).from(customer).where(eq(customer.id, customerId)).get()) {
    throw new UserError("Cliente non trovato");
  }

  const driver = getDriver(storage);
  for (const p of paths) {
    if (!(await driver.stat(p))) throw new UserError(`«${baseName(p)}» non esiste più nell'archivio`);
  }

  requirePublicBaseUrl(); // production without PUBLIC_BASE_URL: never hand out a localhost link
  const key = getSecretsKey();
  const passwordHash = password ? await hashSharePassword(password) : null;

  const id = crypto.randomUUID();
  const token = newShareToken();
  const rows = recipients.map((email) => newRecipientRow(id, email, key));
  const share = db.transaction((tx) => {
    assertFilesNotBeingDeleted(storage, paths); // checked again here: the awaits above leave a window
    tx.insert(fileShare)
      .values({
        id,
        kind,
        storage,
        title,
        message,
        paths,
        tokenHash: hashShareToken(token),
        tokenEnc: encryptSecret(token, key, tokenAad("share", id)),
        passwordHash,
        expiresAt,
        deleteFilesOnExpiry,
        notifyOnDownload: input.notifyOnDownload ?? true,
        customerId,
        downloadCount: 0,
        lastDownloadAt: null,
        lastNotifiedAt: null,
        revokedAt: null,
        expiredAt: null,
        filesDeletedAt: null,
        createdById: byUserId,
        createdAt: now,
        proposedByActionId: input.proposedByActionId ?? null,
      })
      .run();
    for (const r of rows) tx.insert(fileShareRecipient).values(r.row).run();
    return tx.select().from(fileShare).where(eq(fileShare.id, id)).get()!;
  });

  const sent: FileShareRecipient[] = [];
  if (rows.length > 0) {
    const settings = getSettings(db);
    const company = settings.company.name;
    const mail = {
      sender: senderNameOf(db, byUserId, company),
      company,
      brand: brandWithLogo(db, settings),
      summary: await summarizeFiles(driver, paths),
    };
    for (const r of rows) {
      sent.push(await deliverToRecipient(db, deps, share, r.row as FileShareRecipient, r.token, mail));
    }
  }
  return { share, url: shareUrl(token, deps.baseUrl), recipients: sent };
}

/** Folder for a new transfer's uploads: `Trasferimenti/<YYYY-MM-DD>-<slug>-<6 chars>` (created). */
export async function prepareTransferFolder(storage: StorageId, title: string, now: Date): Promise<string> {
  const slug =
    title
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "trasferimento";
  const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 6);
  const folder = normalizeDrivePath(`${TRANSFER_ROOT}/${romeDateKey(now)}-${slug}-${suffix}`);
  await getDriver(storage).mkdir(folder);
  return folder;
}

// ---------------------------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------------------------

export type ShareResolution =
  | { ok: true; share: FileShare; recipient: FileShareRecipient | null }
  | { ok: false; reason: "non_trovato" | "scaduto" | "revocato" | "file_eliminati" };

/**
 * Finds the share behind a public token (the generic one or a recipient's personal one) and says
 * whether it can be used now. Unknown or malformed tokens are "non_trovato".
 */
export function resolveShareToken(db: Db, token: string, now: Date = new Date()): ShareResolution {
  if (!isPublicToken(token)) return { ok: false, reason: "non_trovato" };
  const hash = hashShareToken(token);
  let share = db.select().from(fileShare).where(eq(fileShare.tokenHash, hash)).get();
  let recipient: FileShareRecipient | null = null;
  if (!share) {
    recipient = db.select().from(fileShareRecipient).where(eq(fileShareRecipient.tokenHash, hash)).get() ?? null;
    if (recipient) share = db.select().from(fileShare).where(eq(fileShare.id, recipient.shareId)).get();
  }
  if (!share) return { ok: false, reason: "non_trovato" };
  const status = shareStatus(share, now);
  if (status === "revocato") return { ok: false, reason: "revocato" };
  if (status === "scaduto") return { ok: false, reason: "scaduto" };
  if (share.filesDeletedAt) return { ok: false, reason: "file_eliminati" };
  return { ok: true, share, recipient };
}

export type ShareListFilter = {
  /** attivi = still usable; scaduti = expired or revoked; default tutti. */
  status?: "attivi" | "scaduti" | "tutti";
  createdById?: string;
  customerId?: string;
  now?: Date;
  limit?: number;
};

export type ShareListItem = FileShare & {
  status: ShareStatus;
  recipientCount: number;
  createdByName: string | null;
  customerName: string | null;
};

export function listShares(db: Db, filter: ShareListFilter = {}): ShareListItem[] {
  const now = filter.now ?? new Date();
  const conds = [];
  if (filter.createdById) conds.push(eq(fileShare.createdById, filter.createdById));
  if (filter.customerId) conds.push(eq(fileShare.customerId, filter.customerId));
  const rows = db
    .select()
    .from(fileShare)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(fileShare.createdAt))
    .all();
  const wantActive = filter.status === "attivi";
  const wantEnded = filter.status === "scaduti";
  const picked = rows
    .map((s) => ({ s, status: shareStatus(s, now) }))
    .filter(({ status }) => (wantActive ? status === "attivo" : wantEnded ? status !== "attivo" : true))
    .slice(0, filter.limit ?? 500);
  if (picked.length === 0) return [];
  const ids = picked.map((p) => p.s.id);
  const counts = new Map<string, number>();
  for (const r of db.select({ shareId: fileShareRecipient.shareId }).from(fileShareRecipient).where(inArray(fileShareRecipient.shareId, ids)).all()) {
    counts.set(r.shareId, (counts.get(r.shareId) ?? 0) + 1);
  }
  const users = new Map(db.select({ id: user.id, name: user.name }).from(user).all().map((u) => [u.id, u.name]));
  const customerIds = [...new Set(picked.map((p) => p.s.customerId).filter((c): c is string => !!c))];
  const customers = new Map(
    customerIds.length
      ? db.select({ id: customer.id, name: customer.name }).from(customer).where(inArray(customer.id, customerIds)).all().map((c) => [c.id, c.name])
      : [],
  );
  return picked.map(({ s, status }) => ({
    ...s,
    status,
    recipientCount: counts.get(s.id) ?? 0,
    createdByName: users.get(s.createdById) ?? null,
    customerName: s.customerId ? (customers.get(s.customerId) ?? null) : null,
  }));
}

export type ShareDetail = {
  share: FileShare;
  status: ShareStatus;
  recipients: FileShareRecipient[];
  /** Newest first, at most 100. */
  downloads: (FileShareDownload & { recipientEmail: string | null })[];
  createdByName: string | null;
  customer: { id: string; name: string } | null;
};

export function getShareDetail(db: Db, id: string, now: Date = new Date()): ShareDetail | null {
  const share = db.select().from(fileShare).where(eq(fileShare.id, id)).get();
  if (!share) return null;
  const recipients = db.select().from(fileShareRecipient).where(eq(fileShareRecipient.shareId, id)).orderBy(asc(fileShareRecipient.email)).all();
  const emails = new Map(recipients.map((r) => [r.id, r.email]));
  const downloads = db
    .select()
    .from(fileShareDownload)
    .where(eq(fileShareDownload.shareId, id))
    .orderBy(desc(fileShareDownload.at))
    .limit(100)
    .all()
    .map((d) => ({ ...d, recipientEmail: d.recipientId ? (emails.get(d.recipientId) ?? null) : null }));
  const cust = share.customerId
    ? (db.select({ id: customer.id, name: customer.name }).from(customer).where(eq(customer.id, share.customerId)).get() ?? null)
    : null;
  return {
    share,
    status: shareStatus(share, now),
    recipients,
    downloads,
    createdByName: db.select({ name: user.name }).from(user).where(eq(user.id, share.createdById)).get()?.name ?? null,
    customer: cust,
  };
}

/** The generic link again (decrypts the stored token). */
export function revealShareLink(db: Db, id: string, baseUrl: string = publicBaseUrl()): string {
  const s = db.select().from(fileShare).where(eq(fileShare.id, id)).get();
  if (!s) throw new UserError("Condivisione non trovata");
  return shareUrl(decryptSecret(s.tokenEnc, getSecretsKey(), tokenAad("share", s.id)), baseUrl);
}

/** A recipient's personal link again. */
export function revealRecipientLink(db: Db, recipientId: string, baseUrl: string = publicBaseUrl()): string {
  const r = db.select().from(fileShareRecipient).where(eq(fileShareRecipient.id, recipientId)).get();
  if (!r) throw new UserError("Destinatario non trovato");
  return shareUrl(decryptSecret(r.tokenEnc, getSecretsKey(), tokenAad("recipient", r.id)), baseUrl);
}

// ---------------------------------------------------------------------------------------------
// Change
// ---------------------------------------------------------------------------------------------

function mustGet(db: Db, id: string): FileShare {
  const s = db.select().from(fileShare).where(eq(fileShare.id, id)).get();
  if (!s) throw new UserError("Condivisione non trovata");
  return s;
}

/** Turns the link off at once (idempotent: the first revocation time is kept). */
export function revokeShare(db: Db, id: string, now: Date = new Date()): FileShare {
  const s = mustGet(db, id);
  if (!s.revokedAt) db.update(fileShare).set({ revokedAt: now }).where(eq(fileShare.id, id)).run();
  return mustGet(db, id);
}

/** New expiry (null = never). Not possible once the files were deleted. A revoked link stays revoked. */
export function extendShare(db: Db, id: string, expiresAt: Date | null, now: Date = new Date()): FileShare {
  const s = mustGet(db, id);
  assertShareNotBeingDeleted(id);
  if (s.filesDeletedAt) throw new UserError("I file sono già stati eliminati: crea una nuova condivisione");
  if (expiresAt !== null && (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime())) {
    throw new UserError("La scadenza deve essere nel futuro");
  }
  db.update(fileShare).set({ expiresAt, expiredAt: null }).where(eq(fileShare.id, id)).run();
  return mustGet(db, id);
}

/** Sends a recipient's email again (same personal link). Only while the share is usable. */
export async function resendShareEmail(db: Db, recipientId: string, deps: Deps): Promise<FileShareRecipient> {
  const recipient = db.select().from(fileShareRecipient).where(eq(fileShareRecipient.id, recipientId)).get();
  if (!recipient) throw new UserError("Destinatario non trovato");
  const share = mustGet(db, recipient.shareId);
  assertUsable(share, deps.now());
  requirePublicBaseUrl();
  const token = decryptSecret(recipient.tokenEnc, getSecretsKey(), tokenAad("recipient", recipient.id));
  db.update(fileShareRecipient).set({ emailStatus: "in_invio", emailError: null }).where(eq(fileShareRecipient.id, recipient.id)).run();
  return deliverToRecipient(db, deps, share, recipient, token, await mailContext(db, share));
}

/** Adds recipients (emails already in the list are skipped) and emails them. */
export async function addRecipients(db: Db, shareId: string, emails: string[], deps: Deps): Promise<FileShareRecipient[]> {
  const share = mustGet(db, shareId);
  assertUsable(share, deps.now());
  const existing = db.select().from(fileShareRecipient).where(eq(fileShareRecipient.shareId, shareId)).all();
  const known = new Set(existing.map((r) => r.email.toLowerCase()));
  const fresh = parseRecipientEmails(emails).filter((e) => !known.has(e));
  if (fresh.length === 0) throw new UserError("Questi destinatari sono già nell'elenco");
  if (existing.length + fresh.length > MAX_RECIPIENTS) throw new UserError(`Troppi destinatari: massimo ${MAX_RECIPIENTS}`);
  requirePublicBaseUrl();
  const key = getSecretsKey();
  const rows = fresh.map((email) => newRecipientRow(shareId, email, key));
  db.transaction((tx) => {
    for (const r of rows) tx.insert(fileShareRecipient).values(r.row).run();
  });
  const mail = await mailContext(db, share);
  const out: FileShareRecipient[] = [];
  for (const r of rows) out.push(await deliverToRecipient(db, deps, share, r.row as FileShareRecipient, r.token, mail));
  return out;
}

function assertUsable(share: FileShare, now: Date): void {
  const status = shareStatus(share, now);
  if (status === "revocato") throw new UserError("La condivisione è stata revocata");
  if (status === "scaduto") throw new UserError("La condivisione è scaduta: prolunga la scadenza prima di inviare");
  if (share.filesDeletedAt) throw new UserError("I file sono già stati eliminati");
}

async function mailContext(db: Db, share: FileShare) {
  const settings = getSettings(db);
  const company = settings.company.name;
  let summary: FileSummary;
  try {
    summary = await summarizeFiles(getDriver(share.storage), share.paths);
  } catch {
    summary = { files: share.paths.slice(0, EMAIL_FILE_LINES).map((p) => ({ name: baseName(p), size: null })), count: share.paths.length, totalBytes: 0, truncated: false };
  }
  return { sender: senderNameOf(db, share.createdById, company), company, brand: brandWithLogo(db, settings), summary };
}

// ---------------------------------------------------------------------------------------------
// Delete (and expiry cleanup)
// ---------------------------------------------------------------------------------------------

/**
 * Another share that is still usable and covers any of these paths on the same storage: the files
 * must stay until it ends too (a link made on a file inside a transfer folder, for example).
 */
function overlappingActiveShare(db: Db, share: FileShare, now: Date): boolean {
  const others = db
    .select()
    .from(fileShare)
    .where(and(eq(fileShare.storage, share.storage), isNull(fileShare.revokedAt), isNull(fileShare.filesDeletedAt)))
    .all();
  return others.some(
    (o) => o.id !== share.id && shareStatus(o, now) === "attivo" && o.paths.some((op) => share.paths.some((p) => pathsOverlap(op, p))),
  );
}

/**
 * Deletes the files of a transfer. Defence in depth: every path must be strictly inside
 * `Trasferimenti/` (UserError otherwise, nothing is deleted). Returns "busy" without deleting when
 * another active share still covers the files. Empty transfer folders are removed too.
 */
async function removeTransferFiles(db: Db, share: FileShare, now: Date): Promise<"deleted" | "busy"> {
  const paths = share.paths.map((p) => normalizeDrivePath(p));
  if (paths.length === 0 || !paths.every(isInsideTransferRoot)) {
    throw new UserError(`Rifiuto di eliminare file fuori dalla cartella ${TRANSFER_ROOT}`);
  }
  assertShareNotBeingDeleted(share.id);
  if (overlappingActiveShare(db, share, now)) return "busy";
  const driver = getDriver(share.storage);
  // no await between the checks above and this claim (see deletingFiles)
  deletingFiles().set(share.id, share);
  try {
    for (const p of paths) await driver.remove(p);
    // the folder made by prepareTransferFolder, once it holds nothing
    for (const folder of new Set(paths.map((p) => p.split("/").slice(0, 2).join("/")))) {
      if (!paths.includes(folder) && (await driver.stat(folder)) && (await driver.list(folder)).length === 0) await driver.remove(folder);
    }
    return "deleted";
  } finally {
    deletingFiles().delete(share.id);
  }
}

/**
 * Removes the share, its recipients and its download history. A transfer set to delete its files
 * at expiry loses them now (unless another active share still uses them); if that fails the share
 * stays, so no files are left behind without a record.
 */
export async function deleteShare(db: Db, id: string, now: Date = new Date()): Promise<{ filesDeleted: boolean }> {
  const share = mustGet(db, id);
  assertShareNotBeingDeleted(id);
  let filesDeleted = false;
  if (share.kind === "trasferimento" && share.deleteFilesOnExpiry && !share.filesDeletedAt) {
    try {
      filesDeleted = (await removeTransferFiles(db, share, now)) === "deleted";
    } catch (e) {
      console.error("[shares] eliminazione file del trasferimento non riuscita", e instanceof Error ? e.message : e);
      throw new UserError("Non sono riuscito a eliminare i file del trasferimento: riprova tra poco");
    }
  }
  db.delete(fileShare).where(eq(fileShare.id, id)).run();
  return { filesDeleted };
}

/**
 * Worker step (every 15 minutes): marks expired shares (`expiredAt`) and, for transfers set to
 * delete their files, deletes them (`filesDeletedAt`). At most 50 shares per run; an error on one
 * does not stop the others and is retried on later runs (the share is already marked expired, so
 * the link is closed either way). Idempotent. Then the temporary uploads of F1 are cleaned.
 */
export async function runShareMaintenance(db: Db, deps: Deps): Promise<{ expired: number; deleted: number }> {
  const now = deps.now();
  let expired = 0;
  let deleted = 0;

  const fresh = db
    .select()
    .from(fileShare)
    .where(and(isNotNull(fileShare.expiresAt), lte(fileShare.expiresAt, now), isNull(fileShare.expiredAt)))
    .orderBy(asc(fileShare.expiresAt))
    .limit(MAINTENANCE_BATCH)
    .all();
  // Pending file deletions (expired, blocked by another link or by a storage error): the least
  // recently tried first, so a few blocked ones cannot hold back the others forever.
  const tries = cleanupTries();
  const retry =
    fresh.length >= MAINTENANCE_BATCH
      ? []
      : db
          .select()
          .from(fileShare)
          .where(and(isNotNull(fileShare.expiredAt), eq(fileShare.deleteFilesOnExpiry, true), isNull(fileShare.filesDeletedAt)))
          .orderBy(asc(fileShare.expiredAt))
          .all()
          .sort((a, b) => (tries.get(a.id) ?? 0) - (tries.get(b.id) ?? 0))
          .slice(0, MAINTENANCE_BATCH - fresh.length);

  for (const candidate of [...fresh, ...retry]) {
    try {
      // Read again: the awaits of the previous rounds leave time to extend, revoke or delete it.
      // From here to the claim in removeTransferFiles nothing awaits.
      const share = db.select().from(fileShare).where(eq(fileShare.id, candidate.id)).get();
      if (!share || share.filesDeletedAt || deletingFiles().has(share.id)) continue;
      if (!share.expiresAt || share.expiresAt.getTime() > now.getTime()) continue; // extended meanwhile
      if (!share.expiredAt) {
        // close the link first; the files follow
        db.update(fileShare).set({ expiredAt: now }).where(eq(fileShare.id, share.id)).run();
        expired += 1;
      }
      if (!share.deleteFilesOnExpiry) continue;
      tries.set(share.id, now.getTime());
      if ((await removeTransferFiles(db, share, now)) === "deleted") {
        db.update(fileShare).set({ filesDeletedAt: now }).where(eq(fileShare.id, share.id)).run();
        tries.delete(share.id);
        deleted += 1;
      }
    } catch (e) {
      console.error(`[shares] scadenza ${candidate.id}: file non eliminati`, e instanceof Error ? e.message : e);
    }
  }

  try {
    // F1's temporary uploads; imported lazily so the share modules do not load the upload code
    await (await import("./uploads")).cleanupTempUploads(now);
  } catch (e) {
    console.error("[shares] pulizia caricamenti temporanei non riuscita", e instanceof Error ? e.message : e);
  }
  return { expired, deleted };
}
