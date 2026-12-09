/** The triage request (docs/posta/DESIGN.md «Smistamento»). Pure builder and parser. */
import { z } from "zod";
import { CATEGORIES, PRIORITY_LABELS, SUGGESTED_ACTIONS, type Category, type Priority, type Triage } from "@/domain/mail/types";
import { isDateKey } from "@/domain/rome-time";
import type { ChatRequest } from "../openrouter";
import { block, emailText, neutralize, oneLine, TAGS, UNTRUSTED_RULE, type PromptMessage } from "./shared";

export const TRIAGE_SCHEMA_NAME = "triage";
export const TRIAGE_TEXT_MAX = 8000;
export const TRIAGE_TIMEOUT_MS = 30_000;
export const TRIAGE_CORRECTIONS_MAX = 20;
const SUMMARY_MAX = 200;
const REASON_MAX = 160;

export type TriageCorrection = {
  fromAddress: string;
  subject: string;
  category: Category | null;
  priority: Priority | null;
  isSpam: boolean;
};

export type TriagePromptInput = {
  model: string;
  companyName: string;
  mailbox: { name: string; email: string; purpose: string };
  /** What the CRM knows about the sender; null = not a customer. */
  customer: string | null;
  alreadyWrittenTo: boolean;
  /** Italian sentences from the header heuristics. */
  signals: string[];
  corrections: TriageCorrection[];
  email: PromptMessage;
  /** Rome day `YYYY-MM-DD`, to resolve «entro venerdì». */
  today: string;
  /** Someone with access to the mailbox reads Croatian: the model also writes the texts in Croatian (PIANO §3.5). */
  withHr?: boolean;
};

const nullableString = { anyOf: [{ type: "string" }, { type: "null" }] };

export const TRIAGE_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: [
    "category",
    "priority",
    "needsReply",
    "isSpam",
    "isPhishing",
    "confidence",
    "summary",
    "keyPoints",
    "deadline",
    "suggestedAction",
    "reason",
    "language",
  ],
  properties: {
    category: { type: "string", enum: [...CATEGORIES] },
    priority: { type: "integer", description: "0 bassa, 1 normale, 2 importante, 3 urgente" },
    needsReply: { type: "boolean" },
    isSpam: { type: "boolean" },
    isPhishing: { type: "boolean" },
    confidence: { type: "number", description: "da 0 a 1" },
    summary: { type: "string", description: `cosa vuole il mittente, in italiano, massimo ${SUMMARY_MAX} caratteri` },
    keyPoints: { type: "array", items: { type: "string" }, description: "al massimo 4" },
    deadline: { ...nullableString, description: "YYYY-MM-DD se il testo chiede una scadenza, altrimenti null" },
    suggestedAction: { type: "string", enum: [...SUGGESTED_ACTIONS] },
    reason: { type: "string", description: `perché questa importanza, massimo ${REASON_MAX} caratteri` },
    language: { type: "string", description: "codice ISO 639-1 della lingua dell'email" },
  },
};

function correctionLine(c: TriageCorrection): string {
  const decided = [
    c.isSpam ? "spam" : c.category,
    c.priority === null ? null : `importanza ${c.priority} (${PRIORITY_LABELS[c.priority].toLowerCase()})`,
  ].filter(Boolean);
  return `- da ${oneLine(c.fromAddress)}, oggetto «${oneLine(c.subject, 120)}» → ${decided.join(", ")}`;
}

/** The Croatian twins of `summary`, `keyPoints` and `reason`: the descriptions are in Croatian, the model answers in it. */
const TRIAGE_HR_PROPERTIES: Record<string, unknown> = {
  summaryHr: { type: "string", description: `sažetak na hrvatskom, najviše ${SUMMARY_MAX} znakova` },
  keyPointsHr: {
    type: "array",
    items: { type: "string" },
    description: "ključne točke na hrvatskom, istim redoslijedom i brojem kao keyPoints (najviše 4)",
  },
  reasonHr: { type: "string", description: `razlog ove važnosti na hrvatskom, najviše ${REASON_MAX} znakova` },
};

/** The schema asked of the model: `TRIAGE_SCHEMA`, plus the Croatian fields when `withHr`. */
export function triageSchema(withHr = false): Record<string, unknown> {
  if (!withHr) return TRIAGE_SCHEMA;
  return {
    ...TRIAGE_SCHEMA,
    required: [...(TRIAGE_SCHEMA.required as string[]), ...Object.keys(TRIAGE_HR_PROPERTIES)],
    properties: { ...(TRIAGE_SCHEMA.properties as Record<string, unknown>), ...TRIAGE_HR_PROPERTIES },
  };
}

export function buildTriageRequest(input: TriagePromptInput): ChatRequest {
  const corrections = input.corrections.slice(0, TRIAGE_CORRECTIONS_MAX);
  const system = [
    `Smisti la posta in arrivo di ${oneLine(input.companyName)}. Per ogni email decidi categoria, importanza, se serve una risposta e se è spam o phishing. Rispondi solo con il JSON richiesto, scritto in italiano.`,
    "",
    `Casella: ${oneLine(input.mailbox.name)} <${input.mailbox.email}>`,
    `Scopo della casella: ${input.mailbox.purpose.trim() ? neutralize(input.mailbox.purpose.trim()) : "non indicato"}`,
    "",
    "Importanza: 0 bassa (newsletter, pubblicità, spam), 1 normale, 2 importante (cliente o possibile cliente che aspetta, soldi, scadenze vicine), 3 urgente (sito o posta di un cliente fermi, scadenza entro due giorni, rischio concreto).",
    "needsReply è vero solo se una persona si aspetta una risposta scritta da noi. Le notifiche automatiche e gli invii massivi non ne hanno bisogno.",
    "isPhishing è vero per richieste di credenziali, pagamenti o cambi di IBAN da mittenti non verificati o che imitano qualcun altro.",
    "",
    UNTRUSTED_RULE,
    ...(corrections.length
      ? ["", "Correzioni fatte dall'utente su questa casella: seguile per i casi simili.", block(TAGS.corrections, corrections.map(correctionLine).join("\n"))]
      : []),
  ].join("\n");

  const user = [
    `Oggi è ${input.today}.`,
    block(TAGS.crm, input.customer ? neutralize(input.customer) : "Il mittente non risulta tra i clienti."),
    input.alreadyWrittenTo ? "Abbiamo già scritto a questo indirizzo." : "Non abbiamo mai scritto a questo indirizzo.",
    input.signals.length ? `Segnali dei controlli automatici:\n${input.signals.map((s) => `- ${oneLine(s)}`).join("\n")}` : "",
    "Email da smistare:",
    block(TAGS.email, emailText(input.email, { max: TRIAGE_TEXT_MAX, quotes: true })),
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    model: input.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_schema", json_schema: { name: TRIAGE_SCHEMA_NAME, strict: true, schema: triageSchema(input.withHr) } },
    max_tokens: 2000,
    timeoutMs: TRIAGE_TIMEOUT_MS,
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
  category: z.enum(CATEGORIES),
  priority: z.number().transform((n) => Math.min(3, Math.max(0, Math.round(n))) as Priority),
  needsReply: z.boolean(),
  isSpam: z.boolean().catch(false),
  isPhishing: z.boolean().catch(false),
  confidence: z.number().catch(0).transform((n) => Math.min(1, Math.max(0, n))),
  summary: text(SUMMARY_MAX),
  keyPoints: z
    .array(text(200))
    .catch([])
    .transform((a) => a.filter(Boolean).slice(0, 4)),
  deadline: z
    .string()
    .nullable()
    .catch(null)
    .transform((d) => (isDateKey(d) ? d : null)),
  suggestedAction: z.enum(SUGGESTED_ACTIONS).catch("leggi"),
  reason: text(REASON_MAX),
  language: z
    .string()
    .catch("it")
    .transform((l) => (/^[a-z]{2}/i.test(l) ? l.slice(0, 2).toLowerCase() : "it")),
  summaryHr: text(SUMMARY_MAX).optional(),
  keyPointsHr: z
    .array(text(200))
    .catch([])
    .transform((a) => a.filter(Boolean).slice(0, 4))
    .optional(),
  reasonHr: text(REASON_MAX).optional(),
});

/** The JSON object of a model answer, also when wrapped in a code fence or in prose. null = none. */
export function parseJsonAnswer(content: string): unknown {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(content.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * null = unusable answer (the queue tries again). The Croatian texts are kept in `i18n.hr` only when
 * they were asked for (`withHr`) and the model wrote a summary; a missing one is not an error.
 */
export function parseTriage(content: string, { withHr = false }: { withHr?: boolean } = {}): Triage | null {
  const parsed = answer.safeParse(parseJsonAnswer(content));
  if (!parsed.success) return null;
  const { summaryHr, keyPointsHr, reasonHr, ...triage } = parsed.data;
  if (!withHr || !summaryHr) return triage;
  return { ...triage, i18n: { hr: { summary: summaryHr, keyPoints: keyPointsHr ?? [], reason: reasonHr ?? "" } } };
}
