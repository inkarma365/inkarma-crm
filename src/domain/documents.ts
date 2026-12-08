import { vmsg } from "../i18n/zod.ts";
import domainMsg from "../i18n/messages/server-domain.ts";

/** Pure helpers shared by the project sheet PDF (route `/api/jobs/<id>/receipt`), its emails and the project page. */

export const RECEIPT_COPIES = ["entrambe", "cliente", "laboratorio"] as const;
export type ReceiptCopies = (typeof RECEIPT_COPIES)[number];

export const COPIES_LABELS: Record<ReceiptCopies, string> = {
  entrambe: "Entrambe",
  cliente: "Cliente",
  laboratorio: "Azienda",
};

/** `?copie=` value; anything unknown or missing → "entrambe". */
export function parseCopies(v: string | null | undefined): ReceiptCopies {
  return (RECEIPT_COPIES as readonly string[]).includes(v ?? "") ? (v as ReceiptCopies) : "entrambe";
}

/** Printed above the signatures on the project sheet and shown on the remote signing page. */
// i18n: customer-facing (printed on the sheet and the remote signing page)
export const DECLARATION = "Dichiaro di aver letto e accettato le condizioni e l'informativa privacy";

/** Why "Invia link per firmare" is refused / disabled on a closed project (chiuso / annullato). */
export const SIGN_LINK_CLOSED = vmsg(domainMsg, "documents.signLinkClosed");

/** Why "Invia scheda via email" is disabled / refused. */
export const NO_EMAIL = vmsg(domainMsg, "documents.noEmail");

export const receiptFilename = (code: string) => `${code}-scheda-progetto.pdf`;

export const receiptPath = (jobId: string, copies: ReceiptCopies = "entrambe") =>
  `/api/jobs/${encodeURIComponent(jobId)}/receipt${copies === "entrambe" ? "" : `?copie=${copies}`}`;

const PARTICLES = new Set(["de", "del", "della", "dei", "degli", "di", "da", "dal", "dalla", "d'", "lo", "la", "le", "van", "von", "mc"]);
export const LABEL_NAME_MAX = 28;

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Short customer name (no phone, no email), e.g. on the home list: "Mario R." for people (first name +
 * surname initial, "Maria D." for "Maria De Luca"), the company name for companies, truncated.
 */
export function labelCustomerName(c: { kind: string; name: string; companyName: string | null }): string {
  if (c.kind === "azienda" && c.companyName?.trim()) return truncate(c.companyName.trim().replace(/\s+/g, " "), LABEL_NAME_MAX);
  const parts = c.name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return truncate(parts[0] ?? "", LABEL_NAME_MAX);
  let s = parts.length - 1;
  while (s - 1 > 0 && PARTICLES.has(parts[s - 1].toLowerCase())) s--;
  return truncate(`${parts[0]} ${parts[s][0].toUpperCase()}.`, LABEL_NAME_MAX);
}

/**
 * Characters that must never reach a printed document: C0/C1 controls (except newline), soft hyphen,
 * zero-width and directional marks (U+200B–200F), bidi embeddings/overrides/isolates
 * (U+202A–202E, U+2066–2069), invisible operators, variation selectors and BOM.
 */
const INVISIBLE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFE00-\uFE0F\uFEFF]/gu;

/**
 * Normalizes text typed or pasted by staff (WhatsApp, email…) before printing: NFC, tabs → spaces,
 * invisible/control/bidi characters removed, whitespace collapsed. `multiline` keeps deliberate
 * line breaks (at most one blank line); otherwise everything is one line. Empty → null.
 */
export function cleanText(s: string | null | undefined, multiline = false): string | null {
  if (s == null) return null;
  const t = s
    .normalize("NFC")
    .replace(/\r\n?|[\u2028\u2029\u0085]/gu, "\n")
    .replace(/\t/gu, " ")
    .replace(INVISIBLE, "");
  const out = multiline
    ? t
        .split("\n")
        .map((l) => l.replace(/\s+/gu, " ").trim())
        .join("\n")
        .replace(/\n{3,}/gu, "\n\n")
        .trim()
    : t.replace(/\s+/gu, " ").trim();
  return out || null;
}
