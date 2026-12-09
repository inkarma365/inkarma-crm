import type { Db } from "@/db/client";
import { NO_EMAIL, receiptFilename } from "@/domain/documents";
import { renderReceipt } from "@/pdf/receipt";
import { requirePublicBaseUrl, type Deps } from "@/server/deps";
import coreMessages from "@/i18n/messages/server-core";
import domainMsg from "@/i18n/messages/server-domain";
import fileMessages from "@/i18n/messages/server-files";
import { ref } from "@/i18n/ref";
import { UserError, userError } from "@/server/errors";
import { SMTP_MISSING } from "@/server/mailer";
import { brandWithLogo } from "@/server/email/brand";
import { receiptEmail } from "@/server/email/content";
import { sendCustomerEmail } from "@/server/email/send";
import { addNote } from "@/server/notes";
import { getSettings } from "@/server/settings";
import { jobMessageContext } from "@/server/status";

export { NO_EMAIL };
export const RECEIPT_SEND_FAILED = "Invio della scheda progetto non riuscito: riprova tra poco o consegnala stampata";

/**
 * Emails the project sheet (`<code>-scheda-progetto.pdf`) and records an internal note
 * "Scheda progetto inviata via email a <email>". Nothing is recorded when the send fails.
 */
export async function sendReceiptEmail(
  db: Db,
  input: { jobId: string; byUserId: string },
  deps: Deps,
): Promise<{ email: string }> {
  const ctx = jobMessageContext(db, input.jobId, deps.baseUrl);
  if (!ctx) throw userError(coreMessages, "notFound.project");
  const email = ctx.customer.email?.trim();
  if (!email) throw userError(domainMsg, "documents.noEmail");
  const { vars } = ctx;
  requirePublicBaseUrl(); // production without PUBLIC_BASE_URL: refuse to send a QR to localhost

  const pdf = await renderReceipt(db, input.jobId, { copies: "cliente", baseUrl: deps.baseUrl });
  try {
    await sendCustomerEmail(deps, {
      to: email,
      ...receiptEmail(vars),
      brand: brandWithLogo(db, getSettings(db)),
      attachments: [{ filename: receiptFilename(vars.codice), content: pdf }],
      meta: { kind: "scheda_progetto", customerId: ctx.customer.id, jobId: input.jobId, byUserId: input.byUserId },
    });
  } catch (e) {
    console.error("[sendReceiptEmail]", e);
    throw e instanceof Error && e.message === SMTP_MISSING
      ? userError(fileMessages, "smtpMissing")
      : new UserError(RECEIPT_SEND_FAILED, ref(coreMessages, "documents.receiptFailed"));
  }
  addNote(db, { jobId: input.jobId, authorId: input.byUserId, body: `Scheda progetto inviata via email a ${email}` }, deps.now());
  return { email };
}
