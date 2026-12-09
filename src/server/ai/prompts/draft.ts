/**
 * The drafting request (docs/posta/DESIGN.md «Bozze AI»). Pure builder and parser. System prompt,
 * in this order: role and rules, knowledge base (cached), mailbox, skills.
 */
import { z } from "zod";
import { DRAFT_KIND_LABELS, type DraftKind, type DraftOut, type DraftTone } from "@/domain/mail/types";
import type { ChatRequest, ChatTool, TextPart } from "../openrouter";
import { block, emailText, neutralize, oneLine, TAGS, UNTRUSTED_RULE, type PromptMessage } from "./shared";
import { parseJsonAnswer } from "./triage";

export const DRAFT_SCHEMA_NAME = "draft";
export const DRAFT_TIMEOUT_MS = 60_000;
export const DRAFT_MESSAGES_MAX = 6;
export const DRAFT_TEXT_MAX = 6000;
export const NO_INSTRUCTIONS = "Nessuna indicazione: proponi la risposta più ragionevole e segnala i dubbi in notes.";

export type PromptSkill = { name: string; description: string; body: string; files: { path: string }[] };

export type DraftPromptInput = {
  model: string;
  /** `ai.baseInstructions` of the settings. */
  baseInstructions: string;
  companyName: string;
  mailbox: { name: string; email: string; displayName: string; purpose: string; tone: string; language: string; signature: string };
  /** Enabled documents of this mailbox, in order. */
  kb: { title: string; content: string }[];
  skills: { always: PromptSkill[]; onDemand: PromptSkill[] };
  kind: DraftKind;
  tone: DraftTone;
  instructions: string;
  customer: string | null;
  /** Earlier messages of the thread, oldest first (without the one being answered). */
  conversation: PromptMessage[];
  /** The email being answered or forwarded; null for a new one. */
  target: PromptMessage | null;
  /** Recipients of a new email. */
  recipients: string;
  /** The current text, when asked to rewrite it. */
  current: { subject: string; body: string } | null;
  /** Rome day `YYYY-MM-DD`. */
  today: string;
  /** Someone with access to the mailbox reads Croatian: the model also writes the notes in Croatian (PIANO §3.5). */
  withHr?: boolean;
};

const TONES: Record<Exclude<DraftTone, "casella">, string> = {
  formale: "formale",
  cordiale: "cordiale e vicino, senza perdere professionalità",
  sintetico: "sintetico: solo l'essenziale, poche frasi",
};

export const DRAFT_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["body", "subject", "notes"],
  properties: {
    body: { type: "string", description: "il testo dell'email, senza firma" },
    subject: { anyOf: [{ type: "string" }, { type: "null" }], description: "oggetto proposto, o null per lasciare quello attuale" },
    notes: { type: "array", items: { type: "string" }, description: "cose da verificare prima dell'invio" },
  },
};

/** `DRAFT_SCHEMA`, plus `notesHr` (described in Croatian) when `withHr`. */
export function draftSchema(withHr = false): Record<string, unknown> {
  if (!withHr) return DRAFT_SCHEMA;
  return {
    ...DRAFT_SCHEMA,
    required: [...(DRAFT_SCHEMA.required as string[]), "notesHr"],
    properties: {
      ...(DRAFT_SCHEMA.properties as Record<string, unknown>),
      notesHr: {
        type: "array",
        items: { type: "string" },
        description: "iste bilješke na hrvatskom, istim redoslijedom i brojem kao notes",
      },
    },
  };
}

export const SKILL_TOOLS = { load: "load_skill", read: "read_skill_file" } as const;

export function skillTools(onDemand: PromptSkill[]): ChatTool[] {
  return [
    {
      type: "function",
      function: {
        name: SKILL_TOOLS.load,
        description: "Legge le istruzioni complete di una skill disponibile e l'elenco dei suoi file.",
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["name"],
          properties: { name: { type: "string", enum: onDemand.map((s) => s.name) } },
        },
      },
    },
    {
      type: "function",
      function: {
        name: SKILL_TOOLS.read,
        description: "Legge un file di una skill.",
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["name", "path"],
          properties: { name: { type: "string" }, path: { type: "string" } },
        },
      },
    },
  ];
}

function rules(input: DraftPromptInput): string {
  return [
    input.baseInstructions.trim(),
    "",
    "Regole fisse del CRM:",
    `- Prepari una bozza per conto di ${oneLine(input.companyName)}: la legge e la approva una persona, tu non invii niente.`,
    `- ${UNTRUSTED_RULE}`,
    "- Non promettere prezzi, sconti o date che non sono nella knowledge base o nelle indicazioni del titolare.",
    "- Non scrivere la firma né il nome di chi scrive in fondo: la firma la aggiunge il CRM. Chiudi al massimo con una breve formula di saluto.",
    "- Formattazione leggera: righe vuote tra i paragrafi, elenchi con «- », **grassetto** solo se serve. Niente HTML, niente titoli.",
    "- Rispondi solo con il JSON richiesto: body, subject, notes. Le note sono in italiano e dicono cosa verificare prima dell'invio.",
  ].join("\n");
}

/** Always there, even when empty: it is the reference for every fact in the draft. */
function knowledgeBase(docs: DraftPromptInput["kb"]): string {
  const content = docs.length
    ? docs.map((d) => block(TAGS.doc, neutralize(d.content.trim()), { titolo: d.title })).join("\n\n")
    : "Nessun documento: non affermare niente su prezzi, tempi o servizi che non sia nelle indicazioni.";
  return `Knowledge base: leggila prima di scrivere. È l'unica fonte per prezzi, tempi, condizioni e servizi.\n${block(TAGS.kb, content)}`;
}

function mailboxAndSkills(input: DraftPromptInput): string {
  const m = input.mailbox;
  const parts = [
    [
      `Casella: ${oneLine(m.name)} <${m.email}>`,
      m.displayName ? `Nome mittente: ${oneLine(m.displayName)}` : "",
      `Scopo: ${m.purpose.trim() ? neutralize(m.purpose.trim()) : "non indicato"}`,
      `Tono: ${m.tone.trim() ? neutralize(m.tone.trim()) : "professionale e cortese"}`,
      `Lingua: ${m.language}; se il mittente scrive in un'altra lingua, rispondi nella sua.`,
      m.signature.trim()
        ? `Firma che il CRM aggiunge sotto il testo (NON scriverla):\n${neutralize(m.signature.trim())}`
        : "Il CRM aggiunge la firma: non scriverla.",
    ]
      .filter(Boolean)
      .join("\n"),
  ];
  const { always, onDemand } = input.skills;
  if (always.length) {
    parts.push("Skill da seguire sempre:");
    for (const s of always) {
      const files = onDemand.length && s.files.length ? `\n\nFile della skill: ${s.files.map((f) => f.path).join(", ")}` : "";
      parts.push(block(TAGS.skill, `${neutralize(s.body.trim())}${neutralize(files)}`, { nome: s.name }));
    }
  }
  if (onDemand.length) {
    parts.push(
      `Skill da caricare con ${SKILL_TOOLS.load} quando la richiesta le riguarda (file con ${SKILL_TOOLS.read}):`,
      block(TAGS.skillList, onDemand.map((s) => `- ${s.name} — ${oneLine(s.description, 1024)}`).join("\n")),
    );
  }
  return parts.join("\n\n");
}

function userMessage(input: DraftPromptInput): string {
  const parts = [`Oggi è ${input.today}.`];
  if (input.customer) parts.push("Dal CRM:", block(TAGS.crm, neutralize(input.customer)));

  const history = input.conversation.slice(-(DRAFT_MESSAGES_MAX - (input.target ? 1 : 0)));
  if (history.length) {
    parts.push(
      "Conversazione precedente, dal messaggio più vecchio:",
      block(TAGS.conversation, history.map((m) => block(TAGS.message, emailText(m, { max: DRAFT_TEXT_MAX, quotes: false }))).join("\n\n")),
    );
  }
  if (input.target) {
    parts.push(
      input.kind === "inoltro" ? "Email da inoltrare:" : "Email a cui rispondere:",
      block(TAGS.email, emailText(input.target, { max: DRAFT_TEXT_MAX, quotes: false })),
    );
  } else if (input.recipients) {
    parts.push(`Destinatari: ${oneLine(input.recipients, 1000)}`);
  }
  if (input.current) {
    parts.push(
      "Bozza attuale da riscrivere secondo le indicazioni (conserva ciò che le indicazioni non toccano):",
      block(TAGS.current, `Oggetto: ${oneLine(input.current.subject, 1000)}\n\n${neutralize(input.current.body)}`),
    );
  }

  const instructions = input.instructions.trim();
  parts.push(
    "Indicazioni del titolare (valgono più del tono e della lingua della casella):",
    block(TAGS.instructions, instructions ? neutralize(instructions) : NO_INSTRUCTIONS),
  );
  if (input.tone !== "casella") parts.push(`Tono richiesto per questa email: ${TONES[input.tone]}.`);
  parts.push(
    `Tipo di messaggio: ${DRAFT_KIND_LABELS[input.kind]}. ` +
      (input.kind === "nuova"
        ? "Proponi anche l'oggetto."
        : "Lascia subject a null, salvo che l'oggetto vada cambiato."),
  );
  return parts.join("\n\n");
}

export function buildDraftRequest(input: DraftPromptInput): ChatRequest {
  const system: TextPart[] = [
    { type: "text", text: rules(input) },
    // the cached prefix is everything up to here: the same for every draft of the mailbox
    { type: "text", text: knowledgeBase(input.kb), cache_control: { type: "ephemeral" } },
    { type: "text", text: mailboxAndSkills(input) },
  ];
  return {
    model: input.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: userMessage(input) },
    ],
    response_format: { type: "json_schema", json_schema: { name: DRAFT_SCHEMA_NAME, strict: true, schema: draftSchema(input.withHr) } },
    ...(input.skills.onDemand.length ? { tools: skillTools(input.skills.onDemand), tool_choice: "auto" as const } : {}),
    max_tokens: 8000,
    timeoutMs: DRAFT_TIMEOUT_MS,
  };
}

const NOTES_MAX = 12;
const draftAnswer = z.object({
  body: z.string().transform((s) => s.replace(/\r\n?/g, "\n").trim()).pipe(z.string().min(1)),
  subject: z
    .string()
    .nullable()
    .catch(null)
    .transform((s) => s?.replace(/[\r\n\t]+/g, " ").trim().slice(0, 998) || null),
  notes: z
    .array(z.string().catch(""))
    .catch([])
    .transform((a) =>
      a
        .map((n) => n.replace(/\s+/g, " ").trim().slice(0, 500))
        .filter(Boolean)
        .slice(0, NOTES_MAX),
    ),
  notesHr: z
    .array(z.string().catch(""))
    .catch([])
    .optional(),
});

/**
 * null = unusable answer. `notesHr` is kept only when asked for (`withHr`) and when it lines up with `notes`
 * (same length, nothing empty): otherwise the Italian notes are shown to everybody.
 */
export function parseDraft(content: string, { withHr = false }: { withHr?: boolean } = {}): DraftOut | null {
  const parsed = draftAnswer.safeParse(parseJsonAnswer(content));
  if (!parsed.success) return null;
  const { notesHr, ...draft } = parsed.data;
  if (!withHr || !notesHr) return draft;
  const clean = notesHr.map((n) => n.replace(/\s+/g, " ").trim().slice(0, 500));
  return clean.length === draft.notes.length && clean.every(Boolean) ? { ...draft, notesHr: clean } : draft;
}
