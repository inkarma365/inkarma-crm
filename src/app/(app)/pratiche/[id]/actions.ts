"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { STATUS_LABELS, STATUSES, type Status } from "@/domain/status";
import { requireUser } from "@/lib/session";
import { saveAttachment } from "@/server/attachments";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { addNote } from "@/server/notes";
import { parseEuro } from "@/domain/money";
import { manualStatusError, recordQuoteResponse, sendQuote, type QuoteChannel, type QuoteDecision } from "@/server/quote";
import { sendReceiptEmail } from "@/server/receipt-email";
import { revealSecret } from "@/server/secrets";
import { createSignLink, markPaperSignedWithScan, saveScreenSignature } from "@/server/signature";
import { changeStatus, markWhatsAppClicked, type EmailStatus } from "@/server/status";

/** Every action re-checks the session (the layout is not a data boundary). */

type Fail = { ok: false; error: string };
export type ActionResult<T extends object = object> = ({ ok: true } & T) | Fail;

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;

export async function addNoteAction(jobId: string, body: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!isId(jobId) || typeof body !== "string") return { ok: false, error: "Richiesta non valida" };
  try {
    addNote(getDb(), { jobId, authorId: user.id, body });
  } catch (e) {
    return { ok: false, error: userMessage(e, "addNote") };
  }
  revalidatePath(`/pratiche/${jobId}`);
  return { ok: true };
}

export type StatusChangeOk = {
  eventId: string;
  label: string;
  emailStatus: EmailStatus;
  whatsappUrl: string | null;
};

const isStatus = (v: unknown): v is Status => STATUSES.some((s) => s.key === v);

/**
 * `expectedFrom` is the status the page showed: a change made meanwhile by someone else is
 * rejected (no email). The status is committed before the email; SMTP waits are bounded
 * (mailer timeouts), the result says whether the email went out.
 */
export async function changeStatusAction(
  jobId: string,
  to: string,
  sendEmail: boolean,
  expectedFrom: string,
): Promise<ActionResult<StatusChangeOk>> {
  const user = await requireUser();
  if (!isId(jobId) || !isStatus(to) || !isStatus(expectedFrom)) return { ok: false, error: "Richiesta non valida" };
  // "Preventivo inviato" only through sendQuoteAction; approvato/rifiutato from it only through
  // recordQuoteResponseAction / the customer link. expectedFrom is enforced by changeStatus.
  const blocked = manualStatusError(to, expectedFrom);
  if (blocked) return { ok: false, error: blocked };
  try {
    const r = await changeStatus(
      getDb(),
      { jobId, to, expectedFrom, byUserId: user.id, sendEmail: sendEmail === true },
      getDeps(),
    );
    revalidatePath(`/pratiche/${jobId}`);
    return {
      ok: true,
      eventId: r.event.id,
      label: STATUS_LABELS[to],
      emailStatus: r.emailStatus,
      whatsappUrl: r.whatsappUrl,
    };
  } catch (e) {
    return { ok: false, error: userMessage(e, "changeStatus") };
  }
}

export async function markWhatsAppClickedAction(eventId: string): Promise<void> {
  await requireUser();
  if (!isId(eventId)) return;
  try {
    const { jobId } = markWhatsAppClicked(getDb(), eventId);
    revalidatePath(`/pratiche/${jobId}`);
  } catch (e) {
    userMessage(e, "markWhatsAppClicked");
  }
}

/** FormData: `file` (Blob). Photos are resized in the browser before upload; images only (no PDF). */
export async function uploadPhotoAction(jobId: string, form: FormData): Promise<ActionResult<{ id: string }>> {
  const user = await requireUser();
  const file = form.get("file");
  const thumb = form.get("thumb"); // optional small copy for the grid (made in the browser)
  if (!isId(jobId) || !(file instanceof Blob)) return { ok: false, error: "Richiesta non valida" };
  try {
    const a = saveAttachment(
      getDb(),
      {
        jobId,
        kind: "foto",
        file: { buffer: Buffer.from(await file.arrayBuffer()), mime: file.type },
        thumb: thumb instanceof Blob ? { buffer: Buffer.from(await thumb.arrayBuffer()), mime: thumb.type } : null,
      },
      user.id,
    );
    revalidatePath(`/pratiche/${jobId}`);
    return { ok: true, id: a.id };
  } catch (e) {
    return { ok: false, error: userMessage(e, "uploadPhoto") };
  }
}

/** The only path by which the RD secret reaches the browser; every call is logged in secret_reveal. */
export async function revealSecretAction(jobId: string): Promise<ActionResult<{ secret: string | null }>> {
  const user = await requireUser();
  if (!isId(jobId)) return { ok: false, error: "Richiesta non valida" };
  try {
    return { ok: true, secret: revealSecret(getDb(), jobId, user.id) };
  } catch (e) {
    return { ok: false, error: userMessage(e, "revealSecret") };
  }
}

const AMOUNT_INVALID = "Inserisci un importo valido, ad esempio 250,00";

/**
 * Sends or revises the quote (amount typed in euros, Italian comma; stored in cents). The
 * status becomes / stays "Preventivo inviato" and the quote email goes out with the link.
 */
export async function sendQuoteAction(
  jobId: string,
  amount: string,
  description: string,
  expectedFrom: string,
  /** Quote version the dialog showed (0 = first quote): a double submit of a revision is refused. */
  expectedVersion?: number,
): Promise<ActionResult<StatusChangeOk & { version: number }>> {
  const user = await requireUser();
  if (!isId(jobId) || !isStatus(expectedFrom) || typeof amount !== "string" || typeof description !== "string") {
    return { ok: false, error: "Richiesta non valida" };
  }
  if (expectedVersion !== undefined && !(Number.isInteger(expectedVersion) && expectedVersion >= 0)) {
    return { ok: false, error: "Richiesta non valida" };
  }
  const cents = parseEuro(amount);
  if (cents === null) return { ok: false, error: AMOUNT_INVALID };
  try {
    const r = await sendQuote(
      getDb(),
      { jobId, amountCents: cents, description, byUserId: user.id, expectedFrom, expectedVersion },
      getDeps(),
    );
    revalidatePath(`/pratiche/${jobId}`);
    return {
      ok: true,
      eventId: r.event.id,
      label: STATUS_LABELS.preventivo_inviato,
      emailStatus: r.emailStatus,
      whatsappUrl: r.whatsappUrl,
      version: r.version,
    };
  } catch (e) {
    return { ok: false, error: userMessage(e, "sendQuote") };
  }
}

const isDecision = (v: unknown): v is QuoteDecision => v === "approve" || v === "reject";
const isChannel = (v: unknown): v is QuoteChannel => v === "telefono" || v === "email" || v === "di_persona";

/** The customer answered by phone, email or in person; `version` is the quote the operator saw. */
export async function recordQuoteResponseAction(
  jobId: string,
  decision: string,
  channel: string,
  version: number,
  sendEmail: boolean,
): Promise<ActionResult<StatusChangeOk>> {
  const user = await requireUser();
  if (!isId(jobId) || !isDecision(decision) || !isChannel(channel) || !Number.isInteger(version)) {
    return { ok: false, error: "Richiesta non valida" };
  }
  try {
    const r = await recordQuoteResponse(
      getDb(),
      { jobId, decision, channel, version, byUserId: user.id, sendEmail: sendEmail === true },
      getDeps(),
    );
    revalidatePath(`/pratiche/${jobId}`);
    return {
      ok: true,
      eventId: r.event.id,
      label: STATUS_LABELS[decision === "approve" ? "approvato" : "rifiutato"],
      emailStatus: r.emailStatus,
      whatsappUrl: r.whatsappUrl,
    };
  } catch (e) {
    return { ok: false, error: userMessage(e, "recordQuoteResponse") };
  }
}

/** Emails the customer copy of the receipt as a PDF attachment and notes it in the timeline. */
export async function sendReceiptEmailAction(jobId: string): Promise<ActionResult<{ email: string }>> {
  const user = await requireUser();
  if (!isId(jobId)) return { ok: false, error: "Richiesta non valida" };
  try {
    const r = await sendReceiptEmail(getDb(), { jobId, byUserId: user.id }, getDeps());
    revalidatePath(`/pratiche/${jobId}`);
    return { ok: true, email: r.email };
  } catch (e) {
    return { ok: false, error: userMessage(e, "sendReceiptEmail") };
  }
}

/** Signature drawn at the counter (PNG data URL); `replace` = the operator confirmed replacing the current one. */
export async function saveScreenSignatureAction(
  jobId: string,
  pngDataUrl: string,
  signerName: string,
  replace: boolean,
): Promise<ActionResult<{ name: string }>> {
  const user = await requireUser();
  if (!isId(jobId) || typeof pngDataUrl !== "string" || typeof signerName !== "string") {
    return { ok: false, error: "Richiesta non valida" };
  }
  try {
    const sig = saveScreenSignature(getDb(), { jobId, pngDataUrl, signerName, replace: replace === true }, user.id);
    revalidatePath(`/pratiche/${jobId}`);
    return { ok: true, name: sig.name ?? "" };
  } catch (e) {
    return { ok: false, error: userMessage(e, "saveScreenSignature") };
  }
}

export type SignLinkOk = {
  url: string;
  expiresAt: Date;
  emailedTo: string | null;
  emailError: string | null;
  whatsappUrl: string | null;
};

/** Creates (or replaces) the remote sign link and emails it with the receipt when the customer has an email. */
export async function createSignLinkAction(
  jobId: string,
  replace: boolean,
  /** job.updatedAt (epoch ms) the page showed: concurrent link creation → "ricarica" instead of overwriting. */
  expectedUpdatedAt?: number,
): Promise<ActionResult<SignLinkOk>> {
  const user = await requireUser();
  if (!isId(jobId)) return { ok: false, error: "Richiesta non valida" };
  if (expectedUpdatedAt !== undefined && !Number.isSafeInteger(expectedUpdatedAt)) return { ok: false, error: "Richiesta non valida" };
  try {
    const r = await createSignLink(getDb(), jobId, getDeps(), { byUserId: user.id, replace: replace === true, expectedUpdatedAt });
    revalidatePath(`/pratiche/${jobId}`);
    return { ok: true, url: r.url, expiresAt: r.expiresAt, emailedTo: r.emailedTo, emailError: r.emailError, whatsappUrl: r.whatsappUrl };
  } catch (e) {
    return { ok: false, error: userMessage(e, "createSignLink") };
  }
}

/**
 * Signed on the printed receipt. FormData: `file` (optional scan: image resized in the browser, or
 * PDF) and `replace` ("1" = the operator confirmed replacing the current signature).
 */
export async function markPaperSignedAction(jobId: string, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const file = form.get("file");
  if (!isId(jobId) || (file !== null && !(file instanceof Blob))) return { ok: false, error: "Richiesta non valida" };
  try {
    const scan = file && file.size > 0 ? { buffer: Buffer.from(await file.arrayBuffer()), mime: file.type } : null;
    markPaperSignedWithScan(getDb(), { jobId, scan, replace: form.get("replace") === "1" }, user.id);
    revalidatePath(`/pratiche/${jobId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "markPaperSigned") };
  }
}
