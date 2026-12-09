import type { Db } from "@/db/client";
import type { Deps } from "@/server/deps";
import type { Locale } from "@/i18n/locales";
import notifyEmail from "@/i18n/messages/notify-email";
import notifyErrors from "@/i18n/messages/notify-errors";
import { tFor } from "@/i18n/translate";
import { userError } from "@/server/errors";
import { SMTP_MISSING } from "@/server/mailer";
import { getBrandLogo, logoUrl } from "@/server/brand-logo";
import { getSettings } from "@/server/settings";
import { brandWithLogo } from "./brand";
import { findEmailKind, type EmailDraft } from "./catalog";
import { logoAttachments, type ComposedEmail } from "./send";

/** Preview and test send of an email kind with sample data (Impostazioni › Messaggi / Rinnovi). */

export const TEST_SEND_LIMIT = 10;
export const TEST_SEND_WINDOW_MS = 10 * 60 * 1000;
export const TEST_PREFIX = notifyEmail.it.testPrefix;
export const TEST_RATE_LIMITED = notifyErrors.it.email.rateLimited;
export const TEST_NO_EMAIL = notifyErrors.it.email.noAddress;

const g = globalThis as { __crmTestEmailSends?: Map<string, number[]> };

/** Counts one test send of `userId`; throws when the user already sent 10 in the last 10 minutes. */
export function takeTestSendSlot(userId: string, now: Date = new Date()): void {
  const store = (g.__crmTestEmailSends ??= new Map<string, number[]>());
  const t = now.getTime();
  const recent = (store.get(userId) ?? []).filter((at: number) => at > t - TEST_SEND_WINDOW_MS);
  if (recent.length >= TEST_SEND_LIMIT) {
    store.set(userId, recent);
    throw userError(notifyErrors, "email.rateLimited");
  }
  recent.push(t);
  store.set(userId, recent);
}

/** Forgets the counters (tests). */
export function resetTestSendLimits(): void {
  g.__crmTestEmailSends?.clear();
}

export function previewEmail(
  db: Db,
  key: string,
  baseUrl: string,
  draft?: EmailDraft,
  logoSrc: "url" | "cid" = "url",
  /** Language of the operator: the team email sample follows it (default Italian). */
  locale: Locale = "it",
): ComposedEmail {
  const kind = findEmailKind(key);
  if (!kind) throw userError(notifyErrors, "email.notFound");
  const settings = getSettings(db);
  const image = brandWithLogo(db, settings).logo;
  // the preview shows the logo from its public URL; the test send attaches it inline like a real email
  const logo = image ? { image, url: logoSrc === "cid" ? "cid" : logoUrl(baseUrl, getBrandLogo(db)!) } : undefined;
  return kind.build(settings, { baseUrl, draft, logo, locale });
}

/**
 * Sends the sample email of `key` to the logged-in user (subject `[Prova] …`), rendering the
 * unsaved `draft` text when given. Rate limited per user.
 */
export async function sendTestEmail(
  db: Db,
  deps: Pick<Deps, "mailer" | "baseUrl" | "now">,
  input: { key: string; draft?: EmailDraft; user: { id: string; email: string | null | undefined }; locale?: Locale },
): Promise<{ to: string }> {
  const to = input.user.email?.trim();
  if (!to) throw userError(notifyErrors, "email.noAddress");
  const locale = input.locale ?? "it";
  const mail = previewEmail(db, input.key, deps.baseUrl, input.draft, "cid", locale);
  const attachments = logoAttachments(brandWithLogo(db, getSettings(db)));
  takeTestSendSlot(input.user.id, deps.now());
  try {
    await deps.mailer.send({ to, subject: `${tFor(notifyEmail, locale)("testPrefix")}${mail.subject}`, text: mail.text, html: mail.html, meta: { kind: "prova", byUserId: input.user.id }, ...(attachments.length ? { attachments } : {}) });
  } catch (e) {
    console.error("[email-test]", e instanceof Error ? e.message : e);
    throw userError(notifyErrors, e instanceof Error && e.message === SMTP_MISSING ? "email.smtpMissing" : "email.testFailed");
  }
  return { to };
}
