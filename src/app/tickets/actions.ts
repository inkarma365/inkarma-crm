"use server";

import { headers } from "next/headers";
import { getDb } from "@/db/client";
import { clientIp } from "@/lib/client-ip";
import { userMessage } from "@/server/errors";
import { refreshChallenge, requestRecovery, submitTicket } from "@/server/tickets/public";

/** What the customer typed, sent back so that nothing is lost when the form is refused. */
export type TicketFormValues = {
  name: string;
  email: string;
  phone: string;
  company: string;
  domain: string;
  category: string;
  subject: string;
  description: string;
  blocking: boolean;
  privacy: boolean;
};

export type TicketFormState =
  | { kind: "idle" }
  | { kind: "error"; error?: string; fieldErrors: Record<string, string>; values: TicketFormValues; refresh: boolean }
  | { kind: "ok"; maskedEmail: string; attachmentsDropped: boolean };

export type RecoveryState =
  | { kind: "idle" }
  | { kind: "error"; error?: string; fieldErrors: Record<string, string>; email: string; refresh: boolean }
  | { kind: "ok" };

// only string fields: a File (multipart) or a missing field becomes "" and fails validation
const text = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const checked = (form: FormData, key: string): boolean => form.get(key) === "on";

/**
 * Public action (NO session): the form of `/tickets`. FormData: name, email, phone, company, domain,
 * category, subject, description, blocking, privacy, website (honeypot), challenge, nonce, attachments.
 */
export async function submitTicketAction(_prev: TicketFormState, form: FormData): Promise<TicketFormState> {
  const values: TicketFormValues = {
    name: text(form, "name"),
    email: text(form, "email"),
    phone: text(form, "phone"),
    company: text(form, "company"),
    domain: text(form, "domain"),
    category: text(form, "category"),
    subject: text(form, "subject"),
    description: text(form, "description"),
    blocking: checked(form, "blocking"),
    privacy: checked(form, "privacy"),
  };
  const files = form.getAll("attachments").filter((f): f is File => f instanceof File);
  const raw = { ...values, website: text(form, "website"), challenge: text(form, "challenge"), nonce: text(form, "nonce") };
  try {
    const r = await submitTicket(getDb(), raw, files, { ip: clientIp(await headers()) });
    if (r.ok) return { kind: "ok", maskedEmail: r.maskedEmail, attachmentsDropped: !!r.attachmentsDropped };
    return { kind: "error", error: r.error, fieldErrors: r.fieldErrors ?? {}, values, refresh: !!r.refresh };
  } catch (e) {
    return { kind: "error", error: userMessage(e, "submitTicket"), fieldErrors: {}, values, refresh: true };
  }
}

/** A new antispam challenge (the page was open for long, or the last one was used). 30 every 10 minutes per IP. */
export async function refreshChallengeAction() {
  try {
    return refreshChallenge(getDb(), { ip: clientIp(await headers()) });
  } catch (e) {
    return { ok: false as const, error: userMessage(e, "refreshChallenge") };
  }
}

/** `/tickets/recupera`. FormData: email, website (honeypot), challenge, nonce. The answer never tells whether tickets exist. */
export async function requestRecoveryAction(_prev: RecoveryState, form: FormData): Promise<RecoveryState> {
  const email = text(form, "email");
  const raw = { email, website: text(form, "website"), challenge: text(form, "challenge"), nonce: text(form, "nonce") };
  try {
    const r = await requestRecovery(getDb(), raw, { ip: clientIp(await headers()) });
    if (r.ok) return { kind: "ok" };
    return { kind: "error", error: r.error, fieldErrors: r.fieldErrors ?? {}, email, refresh: !!r.refresh };
  } catch (e) {
    return { kind: "error", error: userMessage(e, "requestRecovery"), fieldErrors: {}, email, refresh: true };
  }
}
