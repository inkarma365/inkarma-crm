// The state of the share form (pure: also used by the tests). The form keeps what the user typed,
// including an e-mail address still sitting in the input, and turns it into what the server
// action receives; the server validates everything again.
import type { CustomerOption } from "@/domain/intake";
import { DEFAULT_EXPIRY, resolveExpiry, type ExpiryChoice } from "./expiry";
import type { ShareFormValues } from "./types";
import { tFor } from "@/i18n/translate";
import type { Locale } from "@/i18n/locales";
import filesShareForm from "@/i18n/messages/files-share-form";

export type ShareDraft = {
  title: string;
  message: string;
  expiry: ExpiryChoice;
  password: string;
  recipients: string[];
  /** Text typed in the recipients box and not yet turned into a chip. */
  recipientInput: string;
  customer: CustomerOption | null;
  notifyOnDownload: boolean;
  deleteFilesOnExpiry: boolean;
};

export function newDraft(opts: { title: string; transfer: boolean }): ShareDraft {
  return {
    title: opts.title,
    message: "",
    expiry: { preset: DEFAULT_EXPIRY },
    password: "",
    recipients: [],
    recipientInput: "",
    customer: null,
    notifyOnDownload: true,
    // a transfer is temporary by nature: its files go away with it (DESIGN-FILE §1)
    deleteFilesOnExpiry: opts.transfer,
  };
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;

export function isEmail(s: string): boolean {
  return s.length <= 254 && EMAIL.test(s);
}

/** "a@x.it, b@y.it c@z.it" → ["a@x.it", "b@y.it", "c@z.it"] (separators: comma, semicolon, spaces, new lines). */
export function splitEmails(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** Adds the typed addresses to the list, no duplicates; `invalid` are the pieces that are not an email. */
export function addRecipients(list: string[], text: string): { list: string[]; invalid: string[] } {
  const out = [...list];
  const invalid: string[] = [];
  for (const e of splitEmails(text)) {
    if (!isEmail(e)) invalid.push(e);
    else if (!out.includes(e)) out.push(e);
  }
  return { list: out, invalid };
}

export type DraftErrors = Partial<Record<"title" | "expiry" | "password" | "recipients", string>>;

export const MAX_RECIPIENTS = 20;

export function validateDraft(d: ShareDraft, now: Date, locale: Locale = "it"): DraftErrors {
  const t = tFor(filesShareForm, locale);
  const errors: DraftErrors = {};
  if (!d.title.trim()) errors.title = t("title.required");
  else if (d.title.trim().length > 200) errors.title = t("title.tooLong");
  const expiry = resolveExpiry(d.expiry, now, locale);
  if (!expiry.ok) errors.expiry = expiry.error;
  if (d.password !== "" && d.password.length < 6) errors.password = t("password.tooShort");
  else if (d.password.length > 128) errors.password = t("password.tooLong");
  const { list, invalid } = addRecipients(d.recipients, d.recipientInput);
  if (invalid.length > 0) errors.recipients = t("recipients.invalid", { address: invalid[0] });
  else if (list.length > MAX_RECIPIENTS) errors.recipients = t("recipients.tooMany", { max: MAX_RECIPIENTS });
  return errors;
}

/** The payload of the server action (the pending recipients text is included). */
export function draftToValues(d: ShareDraft): ShareFormValues {
  return {
    title: d.title.trim(),
    message: d.message.trim(),
    expiry: d.expiry,
    password: d.password,
    recipients: addRecipients(d.recipients, d.recipientInput).list,
    customerId: d.customer?.id ?? null,
    notifyOnDownload: d.notifyOnDownload,
    // without an expiry there is nothing to wait for: the files stay until the transfer is deleted
    deleteFilesOnExpiry: d.deleteFilesOnExpiry && d.expiry.preset !== "mai",
  };
}

/** A default title for a share of `names`: the file name without extension, or "N file". */
export function defaultTitle(names: string[], locale: Locale = "it"): string {
  if (names.length === 0) return "";
  if (names.length > 1) return tFor(filesShareForm, locale).plural("defaults.files", names.length);
  const n = names[0];
  const dot = n.lastIndexOf(".");
  return dot > 0 ? n.slice(0, dot) : n;
}
