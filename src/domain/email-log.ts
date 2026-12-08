import type { EmailLogKind, EmailLogStatus, EmailTransport } from "../db/schema.ts";

export { EMAIL_LOG_KINDS, EMAIL_LOG_STATUSES } from "../db/schema.ts";
export type { EmailLogKind, EmailLogStatus, EmailTransport };

/** Rows older than this are deleted by the monitor worker. */
export const EMAIL_LOG_RETENTION_DAYS = 365;
/** Text and html (they carry personal links) are emptied earlier; the rest of the row stays. */
export const EMAIL_LOG_BODY_RETENTION_DAYS = 90;
/**
 * An `in_invio` row older than this was interrupted: it becomes `sconosciuto`. It must stay far
 * above what a live send can take, bounded by the SMTP timeouts (SMTP_TIMEOUTS, server/mailer.ts).
 */
export const EMAIL_LOG_STUCK_MS = 60 * 60 * 1000;
export const EMAIL_LOG_TEXT_MAX = 50_000;
export const EMAIL_LOG_HTML_MAX = 200_000;
export const EMAIL_LOG_ERROR_MAX = 1_000;

export const EMAIL_LOG_KIND_LABELS: Record<EmailLogKind, string> = {
  stato_progetto: "Stato progetto",
  preventivo: "Preventivo",
  firma: "Link di firma",
  scheda_progetto: "Scheda progetto",
  rinnovo: "Promemoria di rinnovo",
  sollecito: "Sollecito di pagamento",
  condivisione_file: "File condivisi",
  notifica_team: "Notifica al team",
  prova: "Prova",
  reinvio: "Reinvio",
  altro: "Altro",
};

/** What the register shows as outcome: an outbox row «sent» never really left. */
export type EmailOutcome = "inviata" | "errore" | "sconosciuta" | "outbox" | "in_invio";

export const EMAIL_OUTCOME_LABELS: Record<EmailOutcome, string> = {
  inviata: "Inviata",
  errore: "Errore",
  sconosciuta: "Sconosciuta",
  outbox: "Non inviata (outbox)",
  in_invio: "In invio",
};

export function emailOutcome(status: EmailLogStatus, transport: EmailTransport): EmailOutcome {
  if (status === "sconosciuto") return "sconosciuta";
  if (status === "inviata") return transport === "outbox" ? "outbox" : "inviata";
  return status;
}
