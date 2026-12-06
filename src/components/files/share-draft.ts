// The state of the share form (pure: also used by the tests). The form keeps what the user typed,
// including an e-mail address still sitting in the input, and turns it into what the server
// action receives; the server validates everything again.
import type { CustomerOption } from "@/domain/intake";
import { DEFAULT_EXPIRY, resolveExpiry, type ExpiryChoice } from "./expiry";
import type { ShareFormValues } from "./types";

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

export function validateDraft(d: ShareDraft, now: Date): DraftErrors {
  const errors: DraftErrors = {};
  if (!d.title.trim()) errors.title = "Scrivi un titolo";
  else if (d.title.trim().length > 200) errors.title = "Il titolo è troppo lungo (massimo 200 caratteri)";
  const expiry = resolveExpiry(d.expiry, now);
  if (!expiry.ok) errors.expiry = expiry.error;
  if (d.password !== "" && d.password.length < 6) errors.password = "La password deve avere almeno 6 caratteri";
  else if (d.password.length > 128) errors.password = "La password può avere al massimo 128 caratteri";
  const { list, invalid } = addRecipients(d.recipients, d.recipientInput);
  if (invalid.length > 0) errors.recipients = `«${invalid[0]}» non è un indirizzo email valido`;
  else if (list.length > MAX_RECIPIENTS) errors.recipients = `Puoi inviare a massimo ${MAX_RECIPIENTS} destinatari`;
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
export function defaultTitle(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length > 1) return `${names.length} file`;
  const n = names[0];
  const dot = n.lastIndexOf(".");
  return dot > 0 ? n.slice(0, dot) : n;
}
