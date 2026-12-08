import { getDb } from "@/db/client";
import type { EmailLogKind, EmailTransport } from "@/domain/email-log";
import { withEmailLog } from "./email-log";
import { UserError } from "./errors";
import { getMailer } from "./mailer";
import { notify } from "./notify";
import { placesClient, type PlacesClient } from "./places";
import { sendPush } from "./push";

/** What an email is about and what it is linked to, for the register (server/email-log.ts). */
export type EmailMeta = {
  kind: EmailLogKind;
  customerId?: string | null;
  jobId?: string | null;
  serviceId?: string | null;
  /** e.g. `renewal_reminder:<id>`, `share:<id>`, `status_event:<id>`. */
  ref?: string | null;
  /** null = sent automatically. */
  byUserId?: string | null;
  resendOfId?: string | null;
};

export type MailMessage = {
  to: string;
  bcc?: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: { filename: string; content: Buffer }[];
  /** Mandatory: every sender says what it sends. */
  meta: EmailMeta;
};

export type SendResult = {
  messageId: string | null;
  accepted: string[];
  rejected: string[];
  transport: EmailTransport;
  /** Row of the register, null when not recorded. */
  logId: string | null;
};

export type Mailer = {
  /** What `send` really does, recorded also when it fails. */
  transport?: EmailTransport;
  send(msg: MailMessage): Promise<SendResult>;
};

export type NotifyPayload = {
  userIds: string[];
  title: string;
  body: string;
  /** App path ("/progetti/<id>", see projectHref): push click target and, absolute, the email link. */
  url: string;
  /** Optional app icon badge count for the push (0 clears it). Computed by the caller. */
  badge?: number;
  /** Push notification tag (a newer one with the same tag replaces it); default: the url. */
  tag?: string;
};

export type Deps = {
  now: () => Date;
  mailer: Mailer;
  notify: (p: NotifyPayload) => Promise<void>;
  baseUrl: string;
  /** Google Places (address suggestions), or null without a key: the address stays manual. */
  places: PlacesClient | null;
};

const DEV_BASE_URL = "http://localhost:3000";

export const PUBLIC_BASE_URL_MISSING =
  "Indirizzo pubblico del CRM non configurato (PUBLIC_BASE_URL): impossibile stampare codici QR validi. Avvisa l'amministratore.";

/** `PUBLIC_BASE_URL` without trailing slash (links in emails, QR codes); localhost when unset. */
export function publicBaseUrl(): string {
  return (process.env.PUBLIC_BASE_URL?.trim() || DEV_BASE_URL).replace(/\/+$/, "");
}

/**
 * Base URL for printed documents. QR codes on paper are permanent, so in production a missing
 * `PUBLIC_BASE_URL` is an error (Italian UserError → 422 from the PDF routes) instead of silently
 * printing localhost links. Dev, tests and e2e keep the localhost fallback.
 */
export function requirePublicBaseUrl(env: Record<string, string | undefined> = process.env): string {
  const v = env.PUBLIC_BASE_URL?.trim();
  if (v) return v.replace(/\/+$/, "");
  if (env.NODE_ENV === "production") throw new UserError(PUBLIC_BASE_URL_MISSING);
  return DEV_BASE_URL;
}

/** Real dependencies. `notify` sends web-push + email to the team (never throws, see notify.ts). */
export function getDeps(): Deps {
  // every transactional email of the CRM goes through the register
  const mailer = withEmailLog(getMailer(), getDb, () => new Date());
  const baseUrl = publicBaseUrl();
  return {
    now: () => new Date(),
    mailer,
    notify: (p) => notify(getDb(), p, { sendPush, mailer, baseUrl }),
    baseUrl,
    places: placesClient(),
  };
}
