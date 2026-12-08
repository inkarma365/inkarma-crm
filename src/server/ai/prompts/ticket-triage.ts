/**
 * The triage request of a support ticket (docs/assistenza/DESIGN.md «Smistamento del ticket»). Pure
 * builder and parser. The customer's text only ever appears inside the `email_ricevuta` block, as data.
 */
import { z } from "zod";
import {
  TICKET_CATEGORIES,
  TICKET_CATEGORY_LABELS_CUSTOMER,
  TICKET_SENTIMENTS,
  type TicketCategory,
  type TicketPriority,
  type TicketTriage,
} from "@/domain/tickets/types";
import type { ChatRequest } from "../openrouter";
import { block, clip, neutralize, oneLine, TAGS, UNTRUSTED_RULE } from "./shared";

export const TICKET_TRIAGE_SCHEMA_NAME = "ticket_triage";
export const TICKET_TRIAGE_TEXT_MAX = 8000;
export const TICKET_TRIAGE_TIMEOUT_MS = 30_000;
const SUMMARY_MAX = 200;
const REASON_MAX = 160;
const MISSING_MAX = 4;
const TAGS_MAX = 4;

export type TicketTriagePromptInput = {
  model: string;
  withHr?: boolean;
  companyName: string;
  mailbox: { name: string; email: string; purpose: string };
  /** The category the customer picked on the web form (a hint only); null for email tickets. */
  customerCategory: TicketCategory | null;
  /** The customer ticked «il problema blocca il mio lavoro». */
  blocking: boolean;
  /** What the CRM knows about the requester (projects, domains); null = not a customer. */
  customer: string | null;
  /** Earlier tickets of the same requester. */
  previousTickets: number;
  subject: string;
  /** First message of the customer. */
  body: string;
  /** Rome day `YYYY-MM-DD`. */
  today: string;
};

/** What each category means, for the model. */
const CATEGORY_HELP: Record<TicketCategory, string> = {
  sito: "il sito non funziona, è lento, mostra errori o contenuti sbagliati",
  email: "caselle di posta, invio o ricezione email, password della posta",
  dominio_hosting: "dominio, DNS, hosting, certificato SSL, rinnovi",
  modifiche: "richiesta di cambiare testi, immagini, pagine o funzioni",
  amministrazione: "fatture, pagamenti, contratti, dati di fatturazione",
  commerciale: "nuovo progetto, preventivo, informazioni sui servizi",
  altro: "tutto il resto",
};

export const TICKET_TRIAGE_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["category", "priority", "summary", "language", "sentiment", "isSpam", "spamConfidence", "missingInfo", "tags", "reason"],
  properties: {
    category: { type: "string", enum: [...TICKET_CATEGORIES] },
    priority: { type: "integer", enum: [0, 1, 2, 3], description: "0 bassa, 1 normale, 2 alta, 3 urgente" },
    summary: { type: "string", description: `cosa chiede il cliente, in italiano, massimo ${SUMMARY_MAX} caratteri` },
    language: { type: "string", description: "codice ISO 639-1 della lingua del cliente" },
    sentiment: { type: "string", enum: [...TICKET_SENTIMENTS] },
    isSpam: { type: "boolean" },
    spamConfidence: { type: "number", description: "da 0 a 1" },
    missingInfo: { type: "array", items: { type: "string" }, description: `al massimo ${MISSING_MAX} domande da fare al cliente per poter risolvere` },
    tags: { type: "array", items: { type: "string" }, description: `al massimo ${TAGS_MAX} etichette brevi in minuscolo` },
    reason: { type: "string", description: `perché questa priorità, massimo ${REASON_MAX} caratteri` },
  },
};

const HR_PROPERTIES = {
  summaryHr: { type: "string", description: "sažetak na hrvatskom, najviše 200 znakova" },
  missingInfoHr: { type: "array", items: { type: "string" }, description: "pitanja na hrvatskom, istim redoslijedom kao missingInfo" },
  reasonHr: { type: "string", description: "razlog prioriteta na hrvatskom, najviše 160 znakova" },
};

export function ticketTriageSchema(withHr = false): Record<string, unknown> {
  if (!withHr) return TICKET_TRIAGE_SCHEMA;
  return {
    ...TICKET_TRIAGE_SCHEMA,
    required: [...(TICKET_TRIAGE_SCHEMA.required as string[]), ...Object.keys(HR_PROPERTIES)],
    properties: { ...(TICKET_TRIAGE_SCHEMA.properties as Record<string, unknown>), ...HR_PROPERTIES },
  };
}

export function buildTicketTriageRequest(input: TicketTriagePromptInput): ChatRequest {
  const system = [
    `Smisti le richieste di assistenza dei clienti di ${oneLine(input.companyName)}. Per ogni richiesta decidi categoria, priorità, sentimento e se è spam. Rispondi solo con il JSON richiesto, scritto in italiano.`,
    "",
    `Casella di assistenza: ${oneLine(input.mailbox.name)} <${input.mailbox.email}>`,
    `Scopo della casella: ${input.mailbox.purpose.trim() ? neutralize(input.mailbox.purpose.trim()) : "non indicato"}`,
    "",
    "Categorie:",
    ...TICKET_CATEGORIES.map((c) => `- ${c}: ${CATEGORY_HELP[c]}`),
    "",
    "Priorità: 0 bassa (nessuna fretta), 1 normale, 2 alta (il cliente è bloccato o rischia un danno, scadenza vicina), 3 urgente (sito o posta di un cliente fermi, rischio concreto e immediato).",
    "missingInfo: le domande che servono davvero per risolvere (indirizzo della pagina, messaggio di errore, casella interessata…); nessuna se la richiesta è già chiara.",
    "isSpam è vero per pubblicità, truffe, richieste senza senso o che non riguardano l'assistenza; spamConfidence dice quanto ne sei sicuro.",
    "",
    UNTRUSTED_RULE,
  ].join("\n");

  const hint = input.customerCategory ? `Categoria scelta dal cliente nel modulo (solo un indizio): ${input.customerCategory} — ${TICKET_CATEGORY_LABELS_CUSTOMER[input.customerCategory]}.` : "";
  const user = [
    `Oggi è ${input.today}.`,
    block(TAGS.crm, input.customer ? neutralize(input.customer) : "Il richiedente non risulta tra i clienti."),
    input.previousTickets > 0 ? `Il richiedente ha già aperto ${input.previousTickets} richieste.` : "È la prima richiesta di questo richiedente.",
    hint,
    input.blocking ? "Il cliente ha indicato che il problema blocca il suo lavoro o che il sito è fermo." : "",
    "Richiesta da smistare:",
    block(TAGS.email, `Oggetto: ${oneLine(input.subject, 1000)}\n\n${neutralize(clip(input.body.trim(), TICKET_TRIAGE_TEXT_MAX)) || "(nessun testo)"}`),
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    model: input.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_schema", json_schema: { name: TICKET_TRIAGE_SCHEMA_NAME, strict: true, schema: ticketTriageSchema(input.withHr) } },
    max_tokens: 2000,
    timeoutMs: TICKET_TRIAGE_TIMEOUT_MS,
  };
}

const text = (max: number) =>
  z
    .string()
    .catch("")
    .transform((s) => {
      const flat = s.replace(/\s+/g, " ").trim();
      return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
    });

const answer = z.object({
  category: z.enum(TICKET_CATEGORIES).catch("altro"),
  priority: z
    .number()
    .catch(1)
    .transform((n) => Math.min(3, Math.max(0, Math.round(n))) as TicketPriority),
  summary: text(SUMMARY_MAX).pipe(z.string().min(1)),
  language: z
    .string()
    .catch("it")
    .transform((l) => (/^[a-z]{2}/i.test(l) ? l.slice(0, 2).toLowerCase() : "it")),
  sentiment: z.enum(TICKET_SENTIMENTS).catch("neutro"),
  isSpam: z.boolean().catch(false),
  spamConfidence: z
    .number()
    .catch(0)
    .transform((n) => Math.min(1, Math.max(0, n))),
  missingInfo: z
    .array(text(200))
    .catch([])
    .transform((a) => a.filter(Boolean).slice(0, MISSING_MAX)),
  tags: z
    .array(z.string().catch(""))
    .catch([])
    .transform((a) => [...new Set(a.map((t) => t.toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, " ").trim().slice(0, 30)).filter(Boolean))].slice(0, TAGS_MAX)),
  reason: text(REASON_MAX),
  summaryHr: text(SUMMARY_MAX).optional(),
  // a bad translation must not discard the whole triage
  missingInfoHr: z.array(text(200)).optional().catch(undefined),
  reasonHr: text(REASON_MAX).optional(),
});

/** The JSON object of a model answer, also inside a code fence or prose. */
function jsonOf(content: string): unknown {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(content.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** null = unusable answer (the queue tries again). */
export function parseTicketTriage(content: string, withHr = false): TicketTriage | null {
  const parsed = answer.safeParse(jsonOf(content));
  if (!parsed.success) return null;
  const { summaryHr, missingInfoHr, reasonHr, ...triage } = parsed.data;
  if (!withHr || !summaryHr) return triage;
  return { ...triage, i18n: { hr: { summary: summaryHr, missingInfo: (missingInfoHr ?? []).filter(Boolean).slice(0, MISSING_MAX), reason: reasonHr ?? "" } } };
}
