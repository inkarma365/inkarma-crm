import type { RenewalSettings } from "@/domain/defaults";
import { renderTemplate } from "@/domain/templates";
import emailTeam from "@/i18n/messages/email-team";
import type { Locale } from "@/i18n/locales";
import { tFor } from "@/i18n/translate";
import { formatWhen } from "@/lib/format";
import { formatShareBytes } from "@/server/files/shares-access";
import type { EmailContent } from "./layout";

/**
 * Builders of the content of each kind of email, shared by the senders and by the preview/test in
 * Impostazioni so both always show the same thing. Pure functions.
 */

export type EmailParts = { subject: string; content: EmailContent };

export const BUTTON_FOLLOW = "Segui il progetto";
export const BUTTON_PROPOSAL = "Vedi e approva la proposta";
export const BUTTON_PROPOSAL_QUOTE = "Apri il preventivo";
export const BUTTON_SIGN = "Firma la scheda progetto";
export const BUTTON_OPEN_CRM = emailTeam.it.openCrm;
export const BUTTON_DOWNLOAD = "Scarica i file";
export const TEAM_FOOTER = emailTeam.it.footer;

/** A subject on one line, as mail headers require. */
export function oneLine(s: string): string {
  return s.replace(/[\r\n]+/g, " ").trim();
}

/** Email with a status template (or the proposal template): placeholders replaced, one button. */
export function projectMessageEmail(
  tpl: { subject: string; body: string },
  vars: Record<string, string>,
  buttonLabel: string = BUTTON_FOLLOW,
): EmailParts {
  const preheader = [vars.progetto, vars.codice].filter(Boolean).join(" · ");
  return {
    subject: oneLine(renderTemplate(tpl.subject, vars)),
    content: {
      ...(preheader ? { preheader } : {}),
      body: renderTemplate(tpl.body, vars),
      button: { label: buttonLabel, url: vars.link ?? "" },
    },
  };
}

/** The button of a status email: the proposal states invite to approve, the others to follow. */
export function statusButtonLabel(status: string): string {
  return status === "proposta_inviata" ? BUTTON_PROPOSAL : BUTTON_FOLLOW;
}

export const RECEIPT_BODY =
  "Gentile {{cliente}},\n\n" +
  "in allegato trova la scheda del progetto «{{progetto}}» ({{codice}}) con il riepilogo e le condizioni di servizio.\n\n" +
  "Da questa pagina può seguire l'avanzamento del progetto in qualsiasi momento.\n\n" +
  "Un cordiale saluto,\nIl team di {{azienda}}";

/** Project sheet (PDF attached): subject `Scheda progetto — <progetto> (<codice>)`. */
export function receiptEmail(vars: Record<string, string>): EmailParts {
  return {
    subject: oneLine(`Scheda progetto — ${vars.progetto} (${vars.codice})`),
    content: {
      preheader: `Scheda del progetto ${vars.codice} in allegato`,
      body: renderTemplate(RECEIPT_BODY, vars),
      button: { label: BUTTON_FOLLOW, url: vars.link ?? "" },
    },
  };
}

export const SIGN_BODY =
  "Gentile {{cliente}},\n\n" +
  "per avviare il progetto «{{progetto}}» ({{codice}}) Le chiediamo di leggere le condizioni di servizio e di firmare online la scheda progetto: ci vuole un minuto.\n\n" +
  "Il link è personale e valido fino al {{scadenzaLink}}. In allegato trova la scheda con le condizioni.\n\n" +
  "Un cordiale saluto,\nIl team di {{azienda}}";

/** Sign-link email: `url` is the personal `/firma/<token>` page, `until` the expiry (dd/MM/yyyy). */
export function signLinkEmail(vars: Record<string, string>, url: string, until: string): EmailParts {
  return {
    subject: oneLine(`Firma la scheda progetto — ${vars.progetto} (${vars.codice})`),
    content: {
      preheader: `Serve la Sua firma per avviare ${vars.progetto}`,
      body: renderTemplate(SIGN_BODY, { ...vars, scadenzaLink: until }),
      button: { label: BUTTON_SIGN, url },
    },
  };
}

export type ShareEmailParts = {
  /** Name of the colleague who shared the files. */
  sender: string;
  company: string;
  title: string;
  message: string | null;
  summary: { files: { name: string; size: number | null }[]; count: number; totalBytes: number; truncated: boolean };
  expiresAt: Date | null;
  hasPassword: boolean;
  url: string;
};

/** Files shared through a link. The password is never part of it. */
export function shareEmail(i: ShareEmailParts): EmailParts {
  const n = i.summary.count;
  const lines: string[] = ["Buongiorno,", "", `Le abbiamo condiviso dei file: ${i.title}.`];
  if (i.message) lines.push("", `Messaggio di ${i.sender}:`, i.message);
  lines.push("", `File (${i.summary.truncated ? "più di " : ""}${n}, ${formatShareBytes(i.summary.totalBytes)}):`);
  for (const f of i.summary.files) lines.push(`• ${f.name}${f.size != null ? ` (${formatShareBytes(f.size)})` : ""}`);
  const more = n - i.summary.files.length;
  if (more > 0) lines.push(`… e altri ${more}`);
  lines.push("", i.expiresAt ? `Il link è disponibile fino al ${formatWhen(i.expiresAt)}.` : "Il link non ha una scadenza.");
  if (i.hasPassword) lines.push(`Il link è protetto da password: gliela comunicherà ${i.sender}.`);
  lines.push("", "Un cordiale saluto,", `Il team di ${i.company}`);
  return {
    subject: oneLine(`${i.company}: Le abbiamo condiviso ${n} file`),
    content: {
      preheader: `${i.title} · ${n} file`,
      body: lines.join("\n"),
      button: { label: BUTTON_DOWNLOAD, url: i.url },
    },
  };
}

/** Renewal reminder: no button, the agency contacts are in the footer. */
export function renewalEmail(
  tpl: Pick<RenewalSettings, "subject" | "body">,
  vars: Record<string, string>,
  { overdue = false } = {},
): EmailParts {
  return {
    subject: oneLine(renderTemplate(tpl.subject, vars)),
    content: {
      preheader: overdue ? `Servizi scaduti il ${vars.scadenza}` : `Servizi in scadenza il ${vars.scadenza}`,
      // an empty {{pagamento}} must not leave a hole in the text
      body: renderTemplate(tpl.body, vars).replace(/\n{3,}/g, "\n\n"),
    },
  };
}

/** Team notification: title as subject, body, and a button to the CRM page. */
export function teamNotificationEmail(
  p: { title: string; body: string },
  url: string,
  footerNote?: string,
  locale: Locale = "it",
): EmailParts {
  const t = tFor(emailTeam, locale);
  return {
    subject: oneLine(p.title),
    content: {
      preheader: p.body.split("\n")[0].slice(0, 120),
      body: p.body,
      button: { label: t("openCrm"), url },
      footerNote: footerNote ?? t("footer"),
    },
  };
}
