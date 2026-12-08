"use server";

import { getLocale } from "@/i18n/server";
import settingsShared from "@/i18n/messages/settings-shared";
import { vmsg } from "@/lib/zod-it";
import { getDb } from "@/db/client";
import { BODY_MAX, SUBJECT_MAX } from "@/domain/settings-validation";
import { z } from "@/lib/zod-it";
import { requireAdmin } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { previewEmail, sendTestEmail } from "@/server/email/test-send";
import { userMessage } from "@/server/errors";

const draftSchema = z
  .strictObject({
    subject: z.string().max(SUBJECT_MAX, vmsg(settingsShared, "actions.subjectTooLong")).optional(),
    body: z.string().max(BODY_MAX, vmsg(settingsShared, "actions.bodyTooLong")).optional(),
  })
  .optional();

export type EmailPreviewResult =
  | { ok: true; subject: string; html: string; text: string }
  | { ok: false; error: string };

/**
 * HTML + text preview of an email kind with sample data. `draft` is the text the admin is
 * editing and has not saved yet: it replaces the saved subject/body of the editable kinds.
 */
export async function previewEmailAction(kind: string, draft?: unknown): Promise<EmailPreviewResult> {
  await requireAdmin();
  try {
    const mail = previewEmail(getDb(), kind, getDeps().baseUrl, draftSchema.parse(draft));
    return { ok: true, subject: mail.subject, html: mail.html, text: mail.text };
  } catch (e) {
    return { ok: false, error: userMessage(e, "email:preview", await getLocale()) };
  }
}

/** Sends the sample email to the logged-in administrator, subject prefixed `[Prova] `. */
export async function sendTestEmailAction(kind: string, draft?: unknown): Promise<{ ok: true; to: string } | { ok: false; error: string }> {
  const admin = await requireAdmin();
  try {
    const { to } = await sendTestEmail(getDb(), getDeps(), { key: kind, draft: draftSchema.parse(draft), user: admin });
    return { ok: true, to };
  } catch (e) {
    return { ok: false, error: userMessage(e, "email:test", await getLocale()) };
  }
}
