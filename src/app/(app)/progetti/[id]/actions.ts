"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { projectHref } from "@/domain/paths";
import { STATUSES, type Status } from "@/domain/status";
import { requireUser } from "@/lib/session";
import { saveAttachment } from "@/server/attachments";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { addNote } from "@/server/notes";
import { parseEuro } from "@/domain/money";
import { manualStatusError, recordQuoteResponse, sendQuote, type QuoteChannel, type QuoteDecision } from "@/server/quote";
import { sendReceiptEmail } from "@/server/receipt-email";
import { createSignLink, markPaperSignedWithScan, saveScreenSignature } from "@/server/signature";
import { changeStatus, markWhatsAppClicked, type EmailStatus } from "@/server/status";
import { getLocale, getT } from "@/i18n/server";
import jobsActions from "@/i18n/messages/jobs-actions";
import labels from "@/i18n/messages/labels";

/** Every action re-checks the session (the layout is not a data boundary). */

type Fail = { ok: false; error: string };
export type ActionResult<T extends object = object> = ({ ok: true } & T) | Fail;

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;

/** The generic "invalid request" failure, in the operator's language. */
const invalid = async (): Promise<Fail> => ({ ok: false, error: (await getT(jobsActions))("invalid") });

export async function addNoteAction(jobId: string, body: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!isId(jobId) || typeof body !== "string") return await invalid();
  try {
    addNote(getDb(), { jobId, authorId: user.id, body });
  } catch (e) {
    return { ok: false, error: userMessage(e, "addNote", await getLocale()) };
  }
  revalidatePath(projectHref(jobId));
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
  if (!isId(jobId) || !isStatus(to) || !isStatus(expectedFrom)) return await invalid();
  // "Proposta inviata" only through sendQuoteAction; approvato/rifiutato from it only through
  // recordQuoteResponseAction / the customer link. expectedFrom is enforced by changeStatus.
  const blocked = manualStatusError(to, expectedFrom);
  if (blocked) return { ok: false, error: blocked };
  try {
    const r = await changeStatus(
      getDb(),
      { jobId, to, expectedFrom, byUserId: user.id, sendEmail: sendEmail === true },
      getDeps(),
    );
    revalidatePath(projectHref(jobId));
    return {
      ok: true,
      eventId: r.event.id,
      label: (await getT(labels))(`status.${to}`),
      emailStatus: r.emailStatus,
      whatsappUrl: r.whatsappUrl,
    };
  } catch (e) {
    return { ok: false, error: userMessage(e, "changeStatus", await getLocale()) };
  }
}

export async function markWhatsAppClickedAction(eventId: string): Promise<void> {
  await requireUser();
  if (!isId(eventId)) return;
  try {
    const { jobId } = markWhatsAppClicked(getDb(), eventId);
    revalidatePath(projectHref(jobId));
  } catch (e) {
    userMessage(e, "markWhatsAppClicked", await getLocale());
  }
}

/** FormData: `file` (Blob). Photos are resized in the browser before upload; images only (no PDF). */
export async function uploadPhotoAction(jobId: string, form: FormData): Promise<ActionResult<{ id: string }>> {
  const user = await requireUser();
  const file = form.get("file");
  const thumb = form.get("thumb"); // optional small copy for the grid (made in the browser)
  if (!isId(jobId) || !(file instanceof Blob)) return await invalid();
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
    revalidatePath(projectHref(jobId));
    return { ok: true, id: a.id };
  } catch (e) {
    return { ok: false, error: userMessage(e, "uploadPhoto", await getLocale()) };
  }
}

/**
 * Sends or revises the quote (amount typed in euros, Italian comma; stored in cents). The
 * status becomes / stays "Proposta inviata" and the quote email goes out with the link.
 */
export async function sendQuoteAction(
  jobId: string,
  amount: string,
  description: string,
  expectedFrom: string,
  /** Quote version the dialog showed (0 = first quote): a double submit of a revision is refused. */
  expectedVersion?: number,
  /** Attach the quote PDF to the email (default: no). */
  attachPdf?: boolean,
): Promise<ActionResult<StatusChangeOk & { version: number }>> {
  const user = await requireUser();
  if (!isId(jobId) || !isStatus(expectedFrom) || typeof amount !== "string" || typeof description !== "string") {
    return await invalid();
  }
  if (expectedVersion !== undefined && !(Number.isInteger(expectedVersion) && expectedVersion >= 0)) {
    return await invalid();
  }
  const cents = parseEuro(amount);
  if (cents === null) return { ok: false, error: (await getT(jobsActions))("amountInvalid") };
  try {
    const r = await sendQuote(
      getDb(),
      { jobId, amountCents: cents, description, byUserId: user.id, expectedFrom, expectedVersion, attachPdf: attachPdf === true },
      getDeps(),
    );
    revalidatePath(projectHref(jobId));
    return {
      ok: true,
      eventId: r.event.id,
      label: (await getT(labels))("status.proposta_inviata"),
      emailStatus: r.emailStatus,
      whatsappUrl: r.whatsappUrl,
      version: r.version,
    };
  } catch (e) {
    return { ok: false, error: userMessage(e, "sendQuote", await getLocale()) };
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
    return await invalid();
  }
  try {
    const r = await recordQuoteResponse(
      getDb(),
      { jobId, decision, channel, version, byUserId: user.id, sendEmail: sendEmail === true },
      getDeps(),
    );
    revalidatePath(projectHref(jobId));
    return {
      ok: true,
      eventId: r.event.id,
      label: (await getT(labels))(`status.${decision === "approve" ? "approvato" : "rifiutato"}`),
      emailStatus: r.emailStatus,
      whatsappUrl: r.whatsappUrl,
    };
  } catch (e) {
    return { ok: false, error: userMessage(e, "recordQuoteResponse", await getLocale()) };
  }
}

/** Emails the project sheet as a PDF attachment and notes it in the timeline. */
export async function sendReceiptEmailAction(jobId: string): Promise<ActionResult<{ email: string }>> {
  const user = await requireUser();
  if (!isId(jobId)) return await invalid();
  try {
    const r = await sendReceiptEmail(getDb(), { jobId, byUserId: user.id }, getDeps());
    revalidatePath(projectHref(jobId));
    return { ok: true, email: r.email };
  } catch (e) {
    return { ok: false, error: userMessage(e, "sendReceiptEmail", await getLocale()) };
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
    return await invalid();
  }
  try {
    const sig = saveScreenSignature(getDb(), { jobId, pngDataUrl, signerName, replace: replace === true }, user.id);
    revalidatePath(projectHref(jobId));
    return { ok: true, name: sig.name ?? "" };
  } catch (e) {
    return { ok: false, error: userMessage(e, "saveScreenSignature", await getLocale()) };
  }
}

export type SignLinkOk = {
  url: string;
  expiresAt: Date;
  emailedTo: string | null;
  emailError: string | null;
  whatsappUrl: string | null;
};

/** Creates (or replaces) the remote sign link and emails it with the project sheet when the customer has an email. */
export async function createSignLinkAction(
  jobId: string,
  replace: boolean,
  /** job.updatedAt (epoch ms) the page showed: concurrent link creation → "ricarica" instead of overwriting. */
  expectedUpdatedAt?: number,
): Promise<ActionResult<SignLinkOk>> {
  const user = await requireUser();
  if (!isId(jobId)) return await invalid();
  if (expectedUpdatedAt !== undefined && !Number.isSafeInteger(expectedUpdatedAt)) return await invalid();
  try {
    const r = await createSignLink(getDb(), jobId, getDeps(), { byUserId: user.id, replace: replace === true, expectedUpdatedAt });
    revalidatePath(projectHref(jobId));
    return { ok: true, url: r.url, expiresAt: r.expiresAt, emailedTo: r.emailedTo, emailError: r.emailError, whatsappUrl: r.whatsappUrl };
  } catch (e) {
    return { ok: false, error: userMessage(e, "createSignLink", await getLocale()) };
  }
}

/**
 * Signed on the printed project sheet. FormData: `file` (optional scan: image resized in the browser, or
 * PDF) and `replace` ("1" = the operator confirmed replacing the current signature).
 */
export async function markPaperSignedAction(jobId: string, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const file = form.get("file");
  if (!isId(jobId) || (file !== null && !(file instanceof Blob))) return await invalid();
  try {
    const scan = file && file.size > 0 ? { buffer: Buffer.from(await file.arrayBuffer()), mime: file.type } : null;
    markPaperSignedWithScan(getDb(), { jobId, scan, replace: form.get("replace") === "1" }, user.id);
    revalidatePath(projectHref(jobId));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "markPaperSigned", await getLocale()) };
  }
}
