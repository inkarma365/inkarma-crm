import { createHash, randomBytes } from "node:crypto";
import { unlinkSync } from "node:fs";
import path from "node:path";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { attachment, customer, job, jobAssignee, note, user, type JobSignature, type SignatureMode } from "@/db/schema";
import { categoriesText } from "@/domain/categories";
import { receiptFilename, SIGN_LINK_CLOSED } from "@/domain/documents";
import { projectHref } from "@/domain/paths";
import { cleanPersonName, NAME_ERROR, NAME_MAX, personNameError } from "@/domain/person-name";
import { buildWhatsAppUrl } from "@/domain/phone";
import { isTerminal } from "@/domain/status";
import { formatDate, formatWhen } from "@/lib/format";
import { renderReceipt } from "@/pdf/receipt";
import { saveAttachment, uploadsDir, type Attachment } from "@/server/attachments";
import { loadJobCatalog } from "@/server/categories";
import { currentConditions, snapshotConditions } from "@/server/conditions";
import { requirePublicBaseUrl, type Deps } from "@/server/deps";
import { brandWithLogo } from "@/server/email/brand";
import { signLinkEmail } from "@/server/email/content";
import { sendCustomerEmail } from "@/server/email/send";
import type { Locale } from "@/i18n/locales";
import domainMessages from "@/i18n/messages/server-domain";
import notifyErrors from "@/i18n/messages/notify-errors";
import notifyText from "@/i18n/messages/notify-text";
import { tFor } from "@/i18n/translate";
import { userError } from "@/server/errors";
import { fireNotify, type Job } from "@/server/jobs";
import { SMTP_MISSING } from "@/server/mailer";
import { addNote } from "@/server/notes";
import { inspectPng, pngDimensions } from "@/server/png";
import { isPublicToken } from "@/server/public-job";
import { getSettings, type Settings } from "@/server/settings";
import { jobMessageContext } from "@/server/status";

/** Largest accepted signature image, decoded. */
export const SIGNATURE_MAX_BYTES = 300 * 1024;
/** A remote sign link is valid for 14 days from its creation. */
export const SIGN_LINK_DAYS = 14;
/** Random bytes in a sign token (base64url: 43 characters). */
export const SIGN_TOKEN_BYTES = 32;
/**
 * Actor id recorded when the customer acts through the link (attachment.createdById, note.authorId
 * of the archive note). The job page shows it as "Cliente".
 */
export const CUSTOMER_ACTOR = "cliente";

export const SIGNATURE_NOT_PNG = notifyErrors.it.signature.notPng;
export const SIGNATURE_TOO_LARGE = notifyErrors.it.signature.tooLarge;
export const ALREADY_SIGNED = notifyErrors.it.signature.alreadySigned;
export const SIGN_LINK_EMAIL_FAILED = notifyErrors.it.signature.emailFailed;
export { SIGN_LINK_CLOSED };

const DAY_MS = 86_400_000;
const PNG_PREFIX = "data:image/png;base64,";
/**
 * Largest accepted image size in pixels. The pad exports at most 900×300 (EXPORT_MAX): this bounds
 * the inflated pixel data to ~5 MB whatever the client sends.
 */
export const SIGNATURE_MAX_SIDE = { w: 1600, h: 800 } as const;
/** Longest acceptable data URL (prefix + base64 of 300 KB): anything longer is refused unread. */
export const SIGNATURE_DATA_URL_MAX = PNG_PREFIX.length + Math.ceil(SIGNATURE_MAX_BYTES / 3) * 4;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** "sullo schermo" / "online" / "su carta", for sentences ("Firmata sullo schermo da …"). */
export const SIGNATURE_MODE_TEXT: Record<SignatureMode, string> = {
  schermo: "sullo schermo",
  link: "online",
  carta: "su carta",
};

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

/**
 * Accepts only `data:image/png;base64,…` whose decoded bytes are at most 300 KB and form a
 * well-formed PNG of at most 1600×800 (inspectPng: magic bytes, chunk CRCs, pixel data). Cheapest
 * checks first: prefix, string length (arithmetic), alphabet, then the dimensions from the header
 * alone (44 base64 characters), and only then the full decode and inflate. Returns the bytes.
 */
export function decodeSignaturePng(dataUrl: unknown): Buffer {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith(PNG_PREFIX)) throw userError(notifyErrors, "signature.notPng");
  // checked before decoding, so an oversized string is never decoded
  if (dataUrl.length > SIGNATURE_DATA_URL_MAX) throw userError(notifyErrors, "signature.tooLarge");
  const b64 = dataUrl.slice(PNG_PREFIX.length);
  if (b64.length % 4 !== 0 || !BASE64.test(b64)) throw userError(notifyErrors, "signature.notPng");
  const dims = pngDimensions(Buffer.from(b64.slice(0, 32), "base64")); // 24 header bytes
  if (!dims || !dims.width || !dims.height || dims.width > SIGNATURE_MAX_SIDE.w || dims.height > SIGNATURE_MAX_SIDE.h) {
    throw userError(notifyErrors, "signature.notPng");
  }
  const buf = Buffer.from(b64, "base64");
  if (buf.length > SIGNATURE_MAX_BYTES) throw userError(notifyErrors, "signature.tooLarge");
  if (!inspectPng(buf, SIGNATURE_MAX_SIDE)) throw userError(notifyErrors, "signature.notPng");
  return buf;
}

/** The signer's name, cleaned (person-name rules: at least 2 letters, Italian errors). */
function signerNameOf(raw: unknown): string {
  const err = typeof raw === "string" ? personNameError(raw) : NAME_ERROR;
  if (err) throw err === NAME_ERROR
    ? userError(domainMessages, "person.error")
    : userError(domainMessages, "person.tooLong", { max: NAME_MAX });
  return cleanPersonName(raw as string);
}

/** Never stored: only its hash, so a used link can answer "already signed". */
export function signLinkHash(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

// ---------------------------------------------------------------------------------------------
// Writing a signature
// ---------------------------------------------------------------------------------------------

/** Internal note text archiving a signature before it is replaced (who, how, when). */
export function archivedSignatureText(sig: JobSignature, recordedBy: string | null): string {
  const details = [
    `firmata ${SIGNATURE_MODE_TEXT[sig.mode] ?? sig.mode}${sig.name ? ` da ${sig.name}` : ""} il ${formatWhen(new Date(sig.signedAt))}`,
    sig.ip ? `IP ${sig.ip}` : null,
    recordedBy ? `registrata da ${recordedBy}` : null,
    sig.scanAttachmentId ? "con scansione allegata" : null,
  ].filter(Boolean);
  // i18n: data (timeline note stored in Italian)
  return `Firma precedente sostituita: ${details.join(", ")}. L'immagine resta tra gli allegati del progetto.`;
}

/** Timeline note recorded with every signature: "Scheda progetto firmata su schermo / online da <nome>", "… su carta". */
export function signedNoteText(sig: JobSignature): string {
  // i18n: data (timeline note stored in Italian)
  if (sig.mode === "carta") return `Scheda progetto firmata su carta${sig.scanAttachmentId ? " (scansione allegata)" : ""}`;
  // i18n: data (timeline note stored in Italian)
  return `Scheda progetto firmata ${sig.mode === "link" ? "online" : "su schermo"}${sig.name ? ` da ${sig.name}` : ""}`;
}

type Tx = Db;

/**
 * Inside a transaction: refuses to overwrite an existing signature unless `replace`, archives
 * the previous one as a note (same transaction), closes any open sign link (its hash is kept on
 * the new signature so the link answers "already signed"), writes `job.signature` and records the
 * timeline note "Scheda progetto firmata …".
 * Task 12b: the signature also stores `conditionsSnapshot`, the conditions text current at
 * signing time (the receipt prints it from then on), and the customer's privacy consent is
 * recorded (`privacyAcceptedAt`, only when still empty): the signed declaration includes the
 * privacy notice (DECLARATION).
 */
function writeSignature(tx: Tx, current: Job, sig: JobSignature, o: { replace: boolean; actorId: string; now: Date }) {
  const previous = current.signature;
  if (previous && !o.replace) throw userError(notifyErrors, "signature.alreadySigned");
  if (previous) {
    const recordedBy = previous.byUserId
      ? (tx.select({ name: user.name }).from(user).where(eq(user.id, previous.byUserId)).get()?.name ?? "utente rimosso")
      : null;
    tx.insert(note)
      .values({
        id: crypto.randomUUID(),
        jobId: current.id,
        authorId: o.actorId,
        body: archivedSignatureText(previous, recordedBy),
        createdAt: o.now,
      })
      .run();
  }
  if (current.signToken) sig.linkHash = signLinkHash(current.signToken);
  sig.conditionsSnapshot = snapshotConditions(getSettings(tx), o.now);
  tx.update(customer)
    .set({ privacyAcceptedAt: new Date(sig.signedAt) })
    .where(and(eq(customer.id, current.customerId), isNull(customer.privacyAcceptedAt)))
    .run();
  tx.insert(note)
    .values({ id: crypto.randomUUID(), jobId: current.id, authorId: o.actorId, body: signedNoteText(sig), createdAt: o.now })
    .run();
  tx.update(job)
    .set({ signature: sig, signToken: null, signTokenExpiresAt: null, updatedAt: o.now })
    .where(eq(job.id, current.id))
    .run();
}

/**
 * Runs `fn` in one synchronous transaction. A file written by saveAttachment inside it is removed
 * again when the transaction fails (the row is rolled back, the file would be orphaned).
 */
function inTransaction<T>(db: Db, fn: (tx: Tx, track: (a: Attachment) => Attachment) => T): T {
  const written: Attachment[] = [];
  try {
    // `fn` is synchronous (node:sqlite driver); the cast only satisfies drizzle's async guard type
    return db.transaction((tx) => fn(tx as unknown as Tx, (a) => (written.push(a), a)) as never) as T;
  } catch (e) {
    for (const a of written) {
      try {
        unlinkSync(/*turbopackIgnore: true*/ path.join(uploadsDir(), ...a.path.split("/")));
      } catch {}
    }
    throw e;
  }
}

const getJob = (db: Db, id: string): Job | undefined => db.select().from(job).where(eq(job.id, id)).get();

export type ScreenSignatureInput = {
  jobId: string;
  pngDataUrl: string;
  signerName: string;
  /** The operator confirmed that the existing signature is replaced. */
  replace?: boolean;
};

/**
 * Signature drawn on screen at the counter: attachment "firma" (PNG) and
 * `job.signature = {mode: "schermo", name, dataUrl, attachmentId, signedAt, byUserId}`.
 */
export function saveScreenSignature(
  db: Db,
  input: ScreenSignatureInput,
  byUserId: string | null,
  now: Date = new Date(),
): JobSignature {
  const png = decodeSignaturePng(input.pngDataUrl);
  const name = signerNameOf(input.signerName);
  return inTransaction(db, (tx, track) => {
    const current = getJob(tx, input.jobId);
    if (!current) throw userError(notifyErrors, "job.notFound");
    if (current.signature && !input.replace) throw userError(notifyErrors, "signature.alreadySigned");
    const a = track(saveAttachment(tx, { jobId: current.id, kind: "firma", file: { buffer: png, mime: "image/png" } }, byUserId ?? CUSTOMER_ACTOR, now));
    const sig: JobSignature = {
      mode: "schermo",
      name,
      dataUrl: input.pngDataUrl,
      attachmentId: a.id,
      signedAt: now.getTime(),
      byUserId,
    };
    writeSignature(tx, current, sig, { replace: !!input.replace, actorId: byUserId ?? CUSTOMER_ACTOR, now });
    return sig;
  });
}

export type PaperSignatureInput = {
  jobId: string;
  /** An attachment "scansione_firma" of this job. */
  scanAttachmentId?: string;
  replace?: boolean;
};

/** The customer signed the printed project sheet: `job.signature = {mode: "carta", scanAttachmentId?, signedAt, byUserId}`. */
export function markPaperSigned(db: Db, input: PaperSignatureInput, byUserId: string, now: Date = new Date()): JobSignature {
  return inTransaction(db, (tx) => writePaper(tx, input, byUserId, now));
}

function writePaper(tx: Tx, input: PaperSignatureInput, byUserId: string, now: Date): JobSignature {
  const current = getJob(tx, input.jobId);
  if (!current) throw userError(notifyErrors, "job.notFound");
  if (input.scanAttachmentId) {
    const scan = tx.select().from(attachment).where(eq(attachment.id, input.scanAttachmentId)).get();
    if (!scan || scan.jobId !== current.id || scan.kind !== "scansione_firma") {
      throw userError(notifyErrors, "signature.scanMissing");
    }
  }
  const sig: JobSignature = {
    mode: "carta",
    ...(input.scanAttachmentId ? { scanAttachmentId: input.scanAttachmentId } : {}),
    signedAt: now.getTime(),
    byUserId,
  };
  writeSignature(tx, current, sig, { replace: !!input.replace, actorId: byUserId, now });
  return sig;
}

/**
 * Paper signature with an optional scan file (image or PDF), stored and recorded in one transaction:
 * if the signature cannot be written (e.g. already signed), the scan is not kept either.
 */
export function markPaperSignedWithScan(
  db: Db,
  input: { jobId: string; scan?: { buffer: Buffer; mime: string } | null; replace?: boolean },
  byUserId: string,
  now: Date = new Date(),
): JobSignature {
  return inTransaction(db, (tx, track) => {
    const current = getJob(tx, input.jobId);
    if (!current) throw userError(notifyErrors, "job.notFound");
    // checked before the file is written
    if (current.signature && !input.replace) throw userError(notifyErrors, "signature.alreadySigned");
    const scan = input.scan
      ? track(saveAttachment(tx, { jobId: input.jobId, kind: "scansione_firma", file: input.scan }, byUserId, now))
      : null;
    return writePaper(tx, { jobId: input.jobId, scanAttachmentId: scan?.id, replace: input.replace }, byUserId, now);
  });
}

// ---------------------------------------------------------------------------------------------
// Remote link
// ---------------------------------------------------------------------------------------------

export type SignLinkResult = {
  token: string;
  /** `${baseUrl}/firma/<token>` */
  url: string;
  expiresAt: Date;
  /** The address the email went to; null when the customer has no email or the send failed. */
  emailedTo: string | null;
  /** Italian reason when the customer has an email but it could not be sent. */
  emailError: string | null;
  /** wa.me link with a short Italian text and the URL; null when the phone is missing/invalid. */
  whatsappUrl: string | null;
};

/**
 * Creates (or replaces) the remote sign link: a 32-byte `signToken` valid 14 days, then emails it
 * to the customer with the project sheet attached. With no email (or a failed send)
 * the link still exists: the operator copies it or sends it on WhatsApp. A timeline note records it.
 * An already signed job needs `replace` (the old signature is archived when the new one arrives).
 * Closed projects (chiuso / annullato) get no link: SIGN_LINK_CLOSED. The attached sheet is
 * always rendered unsigned (on a re-sign it must not show the signature being replaced).
 */
export async function createSignLink(
  db: Db,
  jobId: string,
  deps: Deps,
  opts: {
    byUserId: string;
    replace?: boolean;
    /**
     * `job.updatedAt` (epoch ms) the operator's page showed. Checked and written in one synchronous
     * transaction: when another operator created a link (or changed the job) meanwhile, STALE_STATUS
     * and nothing is written, instead of silently replacing the link already emailed.
     */
    expectedUpdatedAt?: number;
    /** Language of the operator, for the `emailError` text shown to them (default Italian). */
    locale?: Locale;
  },
): Promise<SignLinkResult> {
  const ctx = jobMessageContext(db, jobId, deps.baseUrl);
  if (!ctx) throw userError(notifyErrors, "job.notFound");
  if (isTerminal(ctx.job.status)) throw userError(notifyErrors, "signature.linkClosed");
  if (ctx.job.signature && !opts.replace) throw userError(notifyErrors, "signature.alreadySigned");
  requirePublicBaseUrl(); // production without PUBLIC_BASE_URL: never send a localhost link

  const now = deps.now();
  const token = randomBytes(SIGN_TOKEN_BYTES).toString("base64url");
  const expiresAt = new Date(now.getTime() + SIGN_LINK_DAYS * DAY_MS);
  const writtenAt = db.transaction((tx) => {
    const cur = tx.select({ status: job.status, signature: job.signature, updatedAt: job.updatedAt }).from(job).where(eq(job.id, jobId)).get();
    if (!cur) throw userError(notifyErrors, "job.notFound");
    if (opts.expectedUpdatedAt !== undefined && cur.updatedAt.getTime() !== opts.expectedUpdatedAt) throw userError(notifyErrors, "job.stale");
    if (isTerminal(cur.status)) throw userError(notifyErrors, "signature.linkClosed");
    if (cur.signature && !opts.replace) throw userError(notifyErrors, "signature.alreadySigned");
    // strictly increasing, so a second page holding the old value is always stale
    const updatedAt = new Date(Math.max(now.getTime(), cur.updatedAt.getTime() + 1));
    tx.update(job).set({ signToken: token, signTokenExpiresAt: expiresAt, updatedAt }).where(eq(job.id, jobId)).run();
    return updatedAt;
  });

  const { vars } = ctx;
  const url = `${deps.baseUrl.replace(/\/+$/, "")}/firma/${token}`;
  const until = formatDate(expiresAt);
  const email = ctx.customer.email?.trim() || null;
  let emailedTo: string | null = null;
  let emailError: string | null = null;
  if (email) {
    try {
      const pdf = await renderReceipt(db, jobId, { copies: "cliente", baseUrl: deps.baseUrl, now, unsigned: true });
      await sendCustomerEmail(deps, {
        to: email,
        ...signLinkEmail(vars, url, until),
        brand: brandWithLogo(db, getSettings(db)),
        attachments: [{ filename: receiptFilename(vars.codice), content: pdf }],
        meta: { kind: "firma", customerId: ctx.customer.id, jobId, byUserId: opts.byUserId },
      });
      emailedTo = email;
    } catch (e) {
      console.error("[createSignLink]", e);
      emailError = tFor(notifyErrors, opts.locale ?? "it")(
        e instanceof Error && e.message === SMTP_MISSING ? "email.smtpMissing" : "signature.emailFailed",
      );
    }
  }
  const whatsappUrl = buildWhatsAppUrl(
    ctx.customer.phone,
    `Buongiorno ${vars.cliente}, per avviare il progetto «${vars.progetto}» (${vars.codice}) ` +
      `la invitiamo a firmare la scheda progetto qui: ${url} (link valido fino al ${until}). ${vars.azienda}`,
  );
  addNote(
    db,
    {
      jobId,
      authorId: opts.byUserId,
      body: emailedTo
        ? `Link per la firma inviato a ${emailedTo} (valido fino al ${until})`
        : `Link per la firma creato (valido fino al ${until}): ${email ? "invio dell'email non riuscito" : "il cliente non ha un'email"}`,
    },
    // addNote also sets job.updatedAt: never earlier than the value just written
    new Date(Math.max(deps.now().getTime(), writtenAt.getTime())),
  );
  return { token, url, expiresAt, emailedTo, emailError, whatsappUrl };
}

export type SignByTokenInput = {
  token: string;
  pngDataUrl: string;
  signerName: string;
  ip: string | null;
  userAgent?: string | null;
  /**
   * sha256 of the conditions the page showed (SignPage.conditionsHash, a hidden field of the form).
   * When given, it must match the current conditions, or CONDITIONS_CHANGED is thrown and nothing
   * is written. The sign action always passes it ("" when missing).
   */
  conditionsHash?: string;
};
export type SignByTokenResult = "ok" | "expired" | "used" | "not_found";

/**
 * Job whose current signature was recorded while the link `token` was open. Uses the expression
 * index `job_signature_linkHash_idx` (same expression as in the schema), not a table scan.
 */
function jobSignedWithLink(db: Db, token: string): Job | undefined {
  return db.select().from(job).where(linkHashCondition(token)).get();
}

/** WHERE condition matching the indexed expression of `job_signature_linkHash_idx` exactly. */
export function linkHashCondition(token: string) {
  return sql`json_extract(${job.signature}, '$.linkHash') = ${signLinkHash(token)}`;
}

type TokenState =
  | { kind: "active"; job: Job }
  | { kind: "expired"; job: Job; expiredAt: Date }
  | { kind: "used"; job: Job; signedAt: Date }
  | { kind: "not_found" };

/**
 * What a sign token currently means, from indexed lookups only (signToken, then the link hash).
 * A link on a project that has since been closed (chiuso / annullato) counts as expired, from
 * the moment it was closed.
 */
function resolveToken(db: Db, token: string, now: Date): TokenState {
  if (typeof token !== "string" || !isPublicToken(token)) return { kind: "not_found" };
  const j = db.select().from(job).where(eq(job.signToken, token)).get();
  if (!j) {
    const signed = jobSignedWithLink(db, token);
    return signed?.signature ? { kind: "used", job: signed, signedAt: new Date(signed.signature.signedAt) } : { kind: "not_found" };
  }
  const exp = j.signTokenExpiresAt;
  if (isTerminal(j.status)) {
    return { kind: "expired", job: j, expiredAt: exp && exp < j.statusChangedAt ? exp : j.statusChangedAt };
  }
  if (!exp || exp.getTime() < now.getTime()) return { kind: "expired", job: j, expiredAt: exp ?? now };
  return { kind: "active", job: j };
}

/**
 * The customer signs from `/firma/<token>` (no session: the token is the authorisation).
 * Order matters (unauthenticated endpoint): the token is resolved first, with indexed lookups, and
 * only an active link leads to decoding the image (bounded: 300 KB, 1600×800). `ok` stores the
 * attachment "firma" and `job.signature = {mode: "link", name, dataUrl, attachmentId, signedAt,
 * ip, userAgent, byUserId: null}`, clears the token, records the timeline note and notifies the
 * assignees. The check is repeated and the write done in one synchronous transaction, so a double
 * submit gets `used` and writes nothing. Invalid name or image → UserError (nothing written, the
 * link stays valid).
 */
export function signByToken(db: Db, input: SignByTokenInput, deps: Deps): SignByTokenResult {
  const now = deps.now();
  const early = resolveToken(db, input.token, now);
  if (early.kind !== "active") return early.kind;
  const png = decodeSignaturePng(input.pngDataUrl);
  const name = signerNameOf(input.signerName);

  const out = inTransaction(db, (tx, track): { kind: SignByTokenResult; job?: Job } => {
    const state = resolveToken(tx, input.token, now);
    if (state.kind !== "active") return { kind: state.kind };
    const current = state.job;
    // the customer signs exactly the text the page showed (snapshotted by writeSignature)
    if (input.conditionsHash !== undefined && input.conditionsHash !== currentConditions(getSettings(tx)).hash) {
      throw userError(notifyErrors, "signature.conditionsChanged");
    }
    const a = track(
      saveAttachment(tx, { jobId: current.id, kind: "firma", file: { buffer: png, mime: "image/png" } }, CUSTOMER_ACTOR, now),
    );
    const sig: JobSignature = {
      mode: "link",
      name,
      dataUrl: input.pngDataUrl,
      attachmentId: a.id,
      signedAt: now.getTime(),
      byUserId: null,
    };
    if (input.ip) sig.ip = input.ip.slice(0, 64);
    if (input.userAgent) sig.userAgent = input.userAgent.slice(0, 300);
    // the operator confirmed the replacement when creating this link
    writeSignature(tx, current, sig, { replace: true, actorId: CUSTOMER_ACTOR, now });
    return { kind: "ok", job: current };
  });

  if (out.kind === "ok" && out.job) {
    const userIds = db
      .select({ userId: jobAssignee.userId })
      .from(jobAssignee)
      .where(eq(jobAssignee.jobId, out.job.id))
      .all()
      .map((r) => r.userId);
    fireNotify(deps, {
      userIds,
      text: (locale) => {
        const t = tFor(notifyText, locale);
        return {
          title: t("signature.title", { code: out.job!.code }),
          body: t("signature.body", { name, title: out.job!.title }),
        };
      },
      url: projectHref(out.job.id),
    });
  }
  return out.kind;
}

// ---------------------------------------------------------------------------------------------
// Public page data
// ---------------------------------------------------------------------------------------------

type SignPageCompany = Pick<Settings["company"], "name" | "legalName" | "vat" | "address" | "phone" | "email" | "website">;
type SignPageBase = { code: string; categoriesLabel: string; company: SignPageCompany };
/**
 * What `/firma/<token>` may show (global constraint for public pages): code, categories, project
 * title and services, dates, the conditions and the company data. Never notes, the brief,
 * customer contacts or operator names.
 */
export type SignPage =
  | { state: "not_found"; company: SignPageCompany }
  | (SignPageBase & { state: "used"; signedAt: Date })
  | (SignPageBase & { state: "expired"; expiredAt: Date })
  | (SignPageBase & {
      state: "active";
      createdAt: Date;
      expiresAt: Date;
      /** Project name. */
      title: string;
      /** Service labels, comma separated ("E-commerce"), "" when none. */
      servicesLabel: string;
      /** The conditions with {{ragioneSociale}} filled in. */
      conditions: string;
      /** sha256 of `conditions`: sent back by the form, so the customer signs exactly this text. */
      conditionsHash: string;
    });

export function loadSignPage(db: Db, token: string, now: Date = new Date()): SignPage {
  const settings = getSettings(db);
  const c = settings.company;
  const company: SignPageCompany = {
    name: c.name,
    legalName: c.legalName,
    vat: c.vat,
    address: c.address,
    phone: c.phone,
    email: c.email,
    website: c.website,
  };
  const base = (j: Job): SignPageBase => ({ code: j.code, categoriesLabel: categoriesText(loadJobCatalog(db, j.id).categories), company });

  const t = resolveToken(db, token, now);
  if (t.kind === "not_found") return { state: "not_found", company };
  if (t.kind === "used") return { ...base(t.job), state: "used", signedAt: t.signedAt };
  if (t.kind === "expired") return { ...base(t.job), state: "expired", expiredAt: t.expiredAt };
  const j = t.job;
  const cond = currentConditions(settings);
  return {
    ...base(j),
    state: "active",
    createdAt: j.createdAt,
    expiresAt: j.signTokenExpiresAt!,
    title: j.title,
    servicesLabel: categoriesText(loadJobCatalog(db, j.id).services),
    conditions: cond.text,
    conditionsHash: cond.hash,
  };
}

/** Attachment of this job and kind, or null (job page links to /api/files/<id>). */
export function signatureAttachment(db: Db, jobId: string, id: string | undefined, kind: "firma" | "scansione_firma") {
  if (!id) return null;
  return db
    .select({ id: attachment.id, mime: attachment.mime })
    .from(attachment)
    .where(and(eq(attachment.id, id), eq(attachment.jobId, jobId), eq(attachment.kind, kind)))
    .get() ?? null;
}
