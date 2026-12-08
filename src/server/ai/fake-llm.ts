/**
 * The assistant of `OPENROUTER_TRANSPORT=fake` (tests and e2e only): deterministic answers by
 * request kind, no network. Triage follows keyword rules on the email; a draft quotes the owner's
 * instructions, so a test can look for them.
 */
import type { Category, Priority, SuggestedAction, Triage } from "@/domain/mail/types";
import { DRAFT_SCHEMA_NAME, NO_INSTRUCTIONS, SKILL_TOOLS } from "./prompts/draft";
import { TAGS } from "./prompts/shared";
import { TICKET_TRIAGE_SCHEMA_NAME } from "./prompts/ticket-triage";
import { TRIAGE_SCHEMA_NAME } from "./prompts/triage";
import type { ChatMessage, ChatRequest, ChatResponse, ChatUsage, LlmPort } from "./openrouter";

// i18n: data (output of the fake model, which writes Italian like the real one)
export const FAKE_NOTE = "Bozza scritta dall'assistente di prova";
// i18n: data (output of the fake model)
export const FAKE_CHECK_NOTE = "Verificare prezzi, date e impegni prima di inviare";

const textOf = (m: ChatMessage): string =>
  typeof m.content === "string" ? m.content : (m.content ?? []).map((p) => p.text).join("\n");

/** Content of the last `<tag>` block, "" when absent. */
function inside(text: string, tag: string): string {
  const matches = [...text.matchAll(new RegExp(`<${tag}(?: [^>]*)?>\\n([\\s\\S]*?)\\n</${tag}>`, "g"))];
  return matches.at(-1)?.[1] ?? "";
}

type Verdict = {
  category: Category;
  priority: Priority;
  needsReply: boolean;
  isSpam?: boolean;
  isPhishing?: boolean;
  action: SuggestedAction;
  reason: string;
};

const RULES: [RegExp, Verdict][] = [
  [
    /verifica (le |la )?(tue |sue |tua |sua )?(credenziali|password|identit)|conferma (la |le )?(tua |sua )?password|casella (è )?(quasi )?piena|account (sarà |verrà )?(sospeso|bloccato|disattivato)/i,
    { category: "phishing", priority: 0, needsReply: false, isPhishing: true, action: "segnala_spam", reason: "Chiede credenziali: sembra un tentativo di truffa" },
  ],
  [
    /hai vinto|lotteria|viagra|casin[oò]|criptovalut|guadagna subito|soldi facili/i,
    { category: "spam", priority: 0, needsReply: false, isSpam: true, action: "segnala_spam", reason: "Messaggio pubblicitario ingannevole" },
  ],
  [
    /newsletter|disiscri|annulla (la tua )?iscrizione|unsubscribe/i,
    { category: "newsletter", priority: 0, needsReply: false, action: "disiscriviti", reason: "Invio periodico a una lista" },
  ],
  [
    /urgente|non funziona|(sito|posta).{0,30}(gi[uù]|offline|down|irraggiungibile|bloccat)|errore 50\d/i,
    { category: "supporto", priority: 3, needsReply: true, action: "rispondi", reason: "Qualcosa è fermo e il mittente aspetta" },
  ],
  [
    /preventivo|quanto costa|quotazione/i,
    { category: "commerciale", priority: 2, needsReply: true, action: "rispondi", reason: "Chiede un preventivo" },
  ],
  [
    /fattura|f24|pagamento|bonifico|\biban\b|commercialista/i,
    { category: "amministrazione", priority: 2, needsReply: false, action: "leggi", reason: "Riguarda soldi o adempimenti" },
  ],
  [
    /no-?reply|notifica|rinnovo|scadenza|registro/i,
    { category: "notifica", priority: 1, needsReply: false, action: "leggi", reason: "Avviso automatico" },
  ],
  [
    /sconto|offerta|promozion|saldi/i,
    { category: "promozione", priority: 0, needsReply: false, action: "archivia", reason: "Pubblicità" },
  ],
];

function fakeTriage(request: ChatRequest): Triage {
  const user = textOf(request.messages.at(-1)!);
  const email = inside(user, TAGS.email);
  const subject = /^Oggetto: (.*)$/m.exec(email)?.[1] ?? "";
  const isCustomer = !user.includes("non risulta tra i clienti");
  const matched = RULES.find(([re]) => re.test(email))?.[1];
  const verdict: Verdict = matched ?? {
    category: user.includes("Invio massivo") ? "newsletter" : isCustomer ? "cliente" : "altro",
    priority: user.includes("Invio massivo") ? 0 : 1,
    needsReply: !user.includes("Invio massivo") && email.includes("?"),
    action: email.includes("?") ? "rispondi" : "leggi",
    reason: "Nessun segnale particolare",
  };
  return {
    category: verdict.category,
    priority: verdict.priority,
    needsReply: verdict.needsReply,
    isSpam: !!verdict.isSpam,
    isPhishing: !!verdict.isPhishing,
    confidence: 0.95,
    summary: `Riassunto di prova: ${subject || "messaggio senza oggetto"}`.slice(0, 200),
    keyPoints: [subject || "Nessun oggetto"],
    deadline: null,
    suggestedAction: verdict.action,
    reason: verdict.reason,
    language: "it",
  };
}

/** Skills listed as on demand whose name appears in the owner's instructions. */
function wantedSkills(request: ChatRequest): string[] {
  if (!request.tools?.length || request.tool_choice === "none") return [];
  const system = textOf(request.messages[0]);
  const instructions = inside(textOf(request.messages[1]), TAGS.instructions).toLowerCase();
  const listed = [...inside(system, TAGS.skillList).matchAll(/^- ([a-z0-9-]+) — /gm)].map((m) => m[1]);
  return listed.filter((name) => instructions.includes(name));
}

const loadedSkills = (request: ChatRequest): string[] =>
  request.messages.flatMap((m) =>
    m.role === "assistant" ? (m.tool_calls ?? []).map((c) => String(JSON.parse(c.function.arguments).name)) : [],
  );

function fakeDraft(request: ChatRequest): { subject: string | null; body: string; notes: string[] } {
  const user = textOf(request.messages[1]);
  const written = inside(user, TAGS.instructions);
  const instructions = written === NO_INSTRUCTIONS ? "" : written;
  const sender = /^Mittente: ([^<\n]+) </m.exec(inside(user, TAGS.email))?.[1]?.trim();
  const revision = !!inside(user, TAGS.current);
  const skills = loadedSkills(request);
  const body = [
    sender ? `Gentile ${sender},` : "Buongiorno,",
    "grazie per il Suo messaggio.",
    instructions
      ? `${revision ? "Ho riscritto la bozza seguendo" : "Ho seguito"} queste indicazioni: «${instructions}»`
      : "Questa è una proposta di risposta senza indicazioni.",
    ...(skills.length ? [`Skill usate: ${skills.join(", ")}.`] : []),
    "Restiamo a disposizione.",
  ].join("\n\n");
  return {
    body,
    subject: user.includes("Proponi anche l'oggetto") ? "Messaggio di prova" : null,
    notes: [FAKE_NOTE, FAKE_CHECK_NOTE],
  };
}

/** Keyword rules on the text of a support ticket (the `email_ricevuta` block of the ticket triage prompt). */
function fakeTicketTriage(request: ChatRequest) {
  const text = inside(textOf(request.messages.at(-1)!), TAGS.email);
  const subject = /^Oggetto: (.*)$/m.exec(text)?.[1] ?? "";
  const has = (re: RegExp) => re.test(text);
  const spam = has(/hai vinto|lotteria|viagra|casin[oò]|criptovalut|guadagna subito|soldi facili/i);
  const category = has(/fattura|pagamento|bonifico/i)
    ? "amministrazione"
    : has(/preventivo|nuovo progetto|quanto costa/i)
      ? "commerciale"
      : has(/dominio|dns|hosting|certificato/i)
        ? "dominio_hosting"
        : has(/casella|posta elettronica|\bemail\b|\bmail\b/i)
          ? "email"
          : has(/modific|aggiorn|cambiare|sostituire/i)
            ? "modifiche"
            : has(/sito|pagina|errore/i)
              ? "sito"
              : "altro";
  const urgent = has(/urgente|non funziona|fermo|offline|irraggiungibile|errore 50\d/i);
  return {
    category,
    priority: spam ? 0 : urgent ? 3 : 1,
    summary: `Riassunto di prova: ${subject || "richiesta senza oggetto"}`.slice(0, 200),
    language: "it",
    sentiment: has(/inaccettabile|vergogna|arrabbiat/i) ? "arrabbiato" : "neutro",
    isSpam: spam,
    spamConfidence: spam ? 0.95 : 0.02,
    missingInfo: text.length < 120 && !spam ? ["Può indicare l'indirizzo della pagina interessata?"] : [],
    tags: urgent ? ["urgente"] : [],
    reason: urgent ? "Qualcosa è fermo e il cliente aspetta" : "Nessun segnale particolare",
  };
}

function usageOf(request: ChatRequest, content: string): ChatUsage {
  const promptTokens = Math.ceil(request.messages.reduce((n, m) => n + textOf(m).length, 0) / 4);
  const completionTokens = Math.ceil(content.length / 4);
  return { promptTokens, completionTokens, cachedTokens: 0, costUsd: (promptTokens + completionTokens * 4) / 10_000_000 };
}

function answer(request: ChatRequest): ChatResponse {
  const kind = request.response_format?.json_schema.name;
  const base = { model: request.model, toolCalls: [], finishReason: "stop" };
  if (kind === TRIAGE_SCHEMA_NAME) {
    const result = fakeTriage(request);
    const properties = request.response_format?.json_schema.schema.properties as Record<string, unknown> | undefined;
    const content = JSON.stringify(properties?.summaryHr ? { ...result, summaryHr: "Probni sažetak", keyPointsHr: ["Probna ključna točka"], reasonHr: "Probni razlog" } : result);
    return { ...base, content, usage: usageOf(request, content) };
  }
  if (kind === TICKET_TRIAGE_SCHEMA_NAME) {
    const properties = request.response_format?.json_schema.schema.properties as Record<string, unknown> | undefined;
    const result = fakeTicketTriage(request);
    const content = JSON.stringify(properties?.summaryHr ? { ...result, summaryHr: "Probni sažetak", missingInfoHr: result.missingInfo.map(() => "Probno pitanje"), reasonHr: "Probni razlog" } : result);
    return { ...base, content, usage: usageOf(request, content) };
  }
  if (kind === DRAFT_SCHEMA_NAME) {
    const next = wantedSkills(request).find((name) => !loadedSkills(request).includes(name));
    if (next) {
      return {
        ...base,
        content: "",
        toolCalls: [{ id: `fake_${next}`, type: "function", function: { name: SKILL_TOOLS.load, arguments: JSON.stringify({ name: next }) } }],
        finishReason: "tool_calls",
        usage: usageOf(request, next),
      };
    }
    const result = fakeDraft(request);
    const properties = request.response_format?.json_schema.schema.properties as Record<string, unknown> | undefined;
    const content = JSON.stringify(properties?.notesHr ? { ...result, notesHr: ["Skica probnog asistenta", "Provjeri cijene, datume i obveze prije slanja"] } : result);
    return { ...base, content, usage: usageOf(request, content) };
  }
  const content = "Risposta di prova";
  return { ...base, content, usage: usageOf(request, content) };
}

/** `delayMs` between the streamed pieces (0 in unit tests). */
export function fakeLlm({ delayMs = 60 }: { delayMs?: number } = {}): LlmPort {
  const wait = (signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      // i18n: data (DOMException name)
      const aborted = () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      if (signal?.aborted) return aborted();
      setTimeout(() => (signal?.aborted ? aborted() : resolve()), delayMs);
    });
  return {
    async chat(request) {
      await wait(request.signal);
      return answer(request);
    },
    async *chatStream(request) {
      const response = answer(request);
      const size = Math.max(1, Math.ceil(response.content.length / 6));
      for (let i = 0; i < response.content.length; i += size) {
        await wait(request.signal);
        yield { type: "content", text: response.content.slice(i, i + size) };
      }
      yield { type: "done", response };
    },
  };
}
