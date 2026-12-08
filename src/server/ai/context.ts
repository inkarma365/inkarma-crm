/** From database rows to the plain pieces of a prompt. */
import type { Db } from "@/db/client";
import { mailAccount, type mailMessage } from "@/db/schema";
import { domainOf, formatMailAddressList, normalizeEmail } from "@/domain/mail/addresses";
import { SPAM_CERTAIN_SCORE } from "@/domain/mail/heuristics";
import { romeDateKey, romeTime } from "@/domain/rome-time";
import { getCustomerContext } from "@/server/mail/customer-context";
import type { PromptMessage } from "./prompts/shared";

export type MessageRow = typeof mailMessage.$inferSelect;

export function ownAddresses(db: Db): Set<string> {
  return new Set(db.select({ email: mailAccount.email }).from(mailAccount).all().map((a) => normalizeEmail(a.email)));
}

export function promptMessage(m: MessageRow, own: Set<string>): PromptMessage {
  return {
    fromName: m.fromName,
    fromAddress: m.fromAddress,
    to: formatMailAddressList(m.to),
    cc: formatMailAddressList(m.cc),
    subject: m.subject,
    date: `${romeDateKey(m.receivedAt)} ${romeTime(m.receivedAt)}`,
    text: m.bodyText ?? m.snippet,
    ours: own.has(normalizeEmail(m.fromAddress)),
    attachments: m.attachments.filter((a) => !a.inline).map((a) => a.filename),
  };
}

/** The customer behind an address, as a few lines; null = not a customer. */
export function customerSummary(db: Db, address: string, now: Date): string | null {
  const found = getCustomerContext(db, address, now);
  if (!found) return null;
  const { customer, projects, renewals, match } = found;
  return [
    `Cliente: ${customer.name}${customer.companyName ? ` (${customer.companyName})` : ""}` +
      (match === "dominio" ? " — riconosciuto dal dominio dell'indirizzo" : ""),
    projects.length
      ? `Progetti aperti:\n${projects.map((p) => `- ${p.code} ${p.title}: ${p.statusLabel}`).join("\n")}`
      : "Nessun progetto aperto.",
    renewals.length
      ? `Rinnovi vicini:\n${renewals.map((r) => `- ${r.kind} ${r.name}: ${r.days < 0 ? "scaduto il" : "scade il"} ${r.date}`).join("\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function authFailed(m: Pick<MessageRow, "auth">): boolean {
  const auth = m.auth;
  if (!auth) return false;
  return (
    auth.dmarc === "fail" ||
    (auth.dmarc !== "pass" && (auth.spf === "fail" || auth.spf === "softfail") && auth.dkim === "fail")
  );
}

const lookalikeKey = (label: string) => label.replace(/-/g, "").replace(/0/g, "o").replace(/1/g, "l").replace(/rn/g, "m");

/** The sender uses, or imitates, the domain of one of our mailboxes. */
function imitatesUs(address: string, own: Set<string>): boolean {
  const domain = domainOf(address);
  if (!domain) return false;
  const label = lookalikeKey(domain);
  return [...own].some((mine) => {
    const ours = domainOf(mine);
    const name = ours.split(".").at(-2) ?? "";
    return domain === ours || (name.length >= 5 && label.includes(lookalikeKey(name)));
  });
}

/** Italian sentences for the triage model, from what the sync stored about the headers. */
export function triageSignals(m: MessageRow, own: Set<string>): string[] {
  const notes: string[] = [];
  if (m.isBulk) notes.push("Invio massivo (lista o newsletter)");
  if (m.spamScore !== null) {
    notes.push(`Punteggio antispam del server: ${m.spamScore.toLocaleString("it-IT")} (da ${SPAM_CERTAIN_SCORE} è spam certo)`);
  }
  if (authFailed(m)) {
    notes.push("Mittente non verificato (SPF, DKIM o DMARC falliti)");
    if (imitatesUs(m.fromAddress, own)) notes.push("Imita il dominio dell'azienda: sospetto phishing");
  }
  return notes;
}
