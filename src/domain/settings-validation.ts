import { z } from "zod";

/** Placeholders available in status/quote messages (filled by `jobMessageContext` in server/status.ts). */
export const MESSAGE_VARS = [
  { key: "cliente", label: "Nome del cliente (o ragione sociale)" },
  { key: "codice", label: "Codice pratica" },
  { key: "dispositivo", label: "Dispositivo in breve" },
  { key: "link", label: "Link alla pagina di stato" },
  { key: "azienda", label: "Nome dell'azienda" },
  { key: "importo", label: "Importo del preventivo" },
  { key: "stato", label: "Stato della pratica" },
  { key: "preventivo", label: "Descrizione del preventivo" },
] as const;

/** Placeholders available in the conditions printed on the receipt. */
export const CONDITION_VARS = [
  { key: "custodyDays", label: "Giorni di custodia" },
  { key: "workCopyDays", label: "Giorni della copia di lavoro" },
] as const;

export const MESSAGE_KEYS: string[] = MESSAGE_VARS.map((v) => v.key);
export const CONDITION_KEYS: string[] = CONDITION_VARS.map((v) => v.key);

export const CONDITIONS_MAX = 20_000;
export const SUBJECT_MAX = 200;
export const BODY_MAX = 5_000;
export const WHATSAPP_MAX = 1_000;
export const DAYS_LIMITS = {
  custodyDays: { min: 1, max: 3650 },
  workCopyDays: { min: 1, max: 3650 },
  staleDays: { min: 1, max: 365 },
} as const;

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Names of the `{{placeholders}}` in `text` that are not in `allowed`, each once, in order. */
export function unknownPlaceholders(text: string, allowed: readonly string[]): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) {
    const name = m[1];
    if (!allowed.includes(name) && !out.includes(name)) out.push(name);
  }
  return out;
}

/** Italian message for unknown placeholders, or null when all are known. */
export function placeholderError(text: string, allowed: readonly string[]): string | null {
  const bad = unknownPlaceholders(text, allowed);
  if (bad.length === 0) return null;
  const list = bad.map((b) => `{{${b}}}`).join(", ");
  return bad.length === 1 ? `Variabile sconosciuta: ${list}` : `Variabili sconosciute: ${list}`;
}

/** A string field that may only use the given placeholders. */
export function templateText(allowed: readonly string[], max: number) {
  return z
    .string()
    .max(max, `Testo troppo lungo (massimo ${max} caratteri)`)
    .superRefine((v, ctx) => {
      const msg = placeholderError(v, allowed);
      if (msg) ctx.addIssue({ code: "custom", message: msg });
    });
}

const trimmed = (max = 200) => z.string().trim().max(max, `Massimo ${max} caratteri`);
const optionalEmail = (msg: string) =>
  trimmed().refine((v) => v === "" || z.email().safeParse(v).success, msg);

/** Company fields: light validation, shared by the form (client) and `updateSettings` (server). */
export const companyFields = {
  name: trimmed(120).min(1, "Inserisci il nome dell'azienda"),
  legalName: trimmed(200),
  vat: trimmed().refine((v) => /^\d{11}$/.test(v), "La partita IVA deve avere 11 cifre"),
  rea: trimmed(60),
  address: trimmed(300),
  phone: trimmed(60),
  email: optionalEmail("Email non valida"),
  pec: optionalEmail("PEC non valida"),
  website: trimmed().refine((v) => {
    if (v === "") return true;
    try {
      const u = new URL(v);
      return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.includes(".");
    } catch {
      return false;
    }
  }, "Indirizzo web non valido (es. https://data-flow.pro)"),
};

export const companySchema = z.object(companyFields);

export const COMPANY_LABELS: Record<keyof typeof companyFields, string> = {
  name: "Nome commerciale",
  legalName: "Ragione sociale",
  vat: "Partita IVA",
  rea: "REA",
  address: "Sede",
  phone: "Telefono",
  email: "Email",
  pec: "PEC",
  website: "Sito web",
};

export const daysField = (k: keyof typeof DAYS_LIMITS) =>
  z
    .number({ error: "Inserisci un numero di giorni" })
    .int("Inserisci un numero intero di giorni")
    .min(DAYS_LIMITS[k].min, `Almeno ${DAYS_LIMITS[k].min} giorno`)
    .max(DAYS_LIMITS[k].max, `Al massimo ${DAYS_LIMITS[k].max} giorni`);
