import type { Locale } from "@/i18n/locales";
import { getDb } from "@/db/client";
import { userError } from "./errors";
import type { EmailLogKind, EmailTransport } from "@/domain/email-log";
import { withEmailLog } from "./email-log";
import { getMailer } from "./mailer";
import { notify } from "./notify";
import { placesClient, type PlacesClient } from "./places";
import { sendPush } from "./push";
import msg from "@/i18n/messages/server-core";
import { ref, renderRef } from "@/i18n/ref";

/** `cid` + `contentDisposition: "inline"` make an image part of the HTML body (`<img src="cid:...">`). */
export type MailAttachment = {
  filename: string;
  content: Buffer;
  cid?: string;
  contentType?: string;
  contentDisposition?: "inline" | "attachment";
};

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
  attachments?: MailAttachment[];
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

/** Fields shared by both shapes of NotifyPayload. */
type NotifyCommon = {
  userIds: string[];
  /** App path ("/progetti/<id>", see projectHref): push click target and, absolute, the email link. */
  url: string;
  /** Optional app icon badge count for the push (0 clears it). Computed by the caller. */
  badge?: number;
  /** Push notification tag (a newer one with the same tag replaces it); default: the url. */
  tag?: string;
  /** Which channels to use; default both (push to users with notifyPush, email to users with notifyEmail). */
  channels?: { push?: boolean; email?: boolean };
};

/**
 * Either the legacy fixed text (Italian for everybody) or `text(locale)`, called once per language
 * among the recipients so each colleague is notified in their own language.
 */
export type NotifyPayload = NotifyCommon &
  (
    | { title: string; body: string; text?: undefined }
    | { text: (locale: Locale) => { title: string; body: string }; title?: undefined; body?: undefined }
  );

export type Deps = {
  now: () => Date;
  mailer: Mailer;
  notify: (p: NotifyPayload) => Promise<void>;
  baseUrl: string;
  /** Google Places (address suggestions), or null without a key: the address stays manual. */
  places: PlacesClient | null;
  /**
   * Called after the CRM changed the appointments of these users (before + after assignees):
   * starts their Google Calendar sync. Optional, so tests and other callers can leave it out.
   */
  calendarChanged?: (userIds: string[]) => void;
};

const DEV_BASE_URL = "http://localhost:3000";

export const PUBLIC_BASE_URL_MISSING =
  renderRef(ref(msg, "deps.publicBaseUrlMissing"), "it");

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
  if (env.NODE_ENV === "production") throw userError(msg, "deps.publicBaseUrlMissing");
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
    // dynamic import: the sync module needs these types and getDeps() itself (no static cycle)
    calendarChanged: (userIds) => {
      void import("./google-calendar/sync")
        .then((m) => m.kickGoogleCalendarSync(userIds))
        .catch((e) => console.error("[google-calendar] kick failed", e instanceof Error ? e.message : e));
    },
  };
}
