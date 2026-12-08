/**
 * The drafting request of a support ticket. The draft engine of the Posta (`prompts/draft.ts`) does
 * the work: this module only turns a ticket conversation into its input (knowledge base first and
 * cached, skills, base instructions, tone). Pure.
 */
import type { DraftTone } from "@/domain/mail/types";
import type { TicketCategory, TicketSentiment } from "@/domain/tickets/types";
import { TICKET_CATEGORY_LABELS, TICKET_SENTIMENT_LABELS } from "@/domain/tickets/types";
import type { ChatRequest } from "../openrouter";
import { buildDraftRequest, type DraftPromptInput } from "./draft";
import type { PromptMessage } from "./shared";

/** Messages of the conversation handed to the model (the engine keeps the last ones that fit). */
export const TICKET_DRAFT_MESSAGES_MAX = 8;
/** Characters of one message. */
export const TICKET_DRAFT_TEXT_MAX = 6000;

export type TicketDraftConversationMessage = {
  kind: "cliente" | "staff";
  authorName: string;
  /** Address shown as the sender. */
  address: string;
  date: string;
  body: string;
};

export type TicketDraftInput = {
  model: string;
  baseInstructions: string;
  companyName: string;
  mailbox: DraftPromptInput["mailbox"];
  kb: DraftPromptInput["kb"];
  skills: DraftPromptInput["skills"];
  tone: DraftTone;
  /** Free instructions of the person asking for the draft. */
  instructions: string;
  subject: string;
  /** Oldest first; the last `cliente` message is the one being answered. */
  conversation: TicketDraftConversationMessage[];
  /** Support mailbox address, as the sender of staff messages. */
  supportAddress: string;
  requesterEmail: string;
  ticket: {
    code: string;
    category: TicketCategory;
    summary: string | null;
    sentiment: TicketSentiment | null;
    missingInfo: string[];
    /** Customer, projects and domains from the CRM, as a few lines. */
    customer: string | null;
  };
  today: string;
};

function asPrompt(m: TicketDraftConversationMessage, input: TicketDraftInput): PromptMessage {
  const ours = m.kind === "staff";
  return {
    fromName: m.authorName,
    fromAddress: m.address,
    to: ours ? input.requesterEmail : input.supportAddress,
    cc: "",
    subject: input.subject,
    date: m.date,
    text: m.body,
    ours,
    attachments: [],
  };
}

/** Facts of the ticket for the `<contesto_crm>` block (already neutralized by the engine). */
function context(input: TicketDraftInput): string {
  const t = input.ticket;
  return [
    `Richiesta di assistenza ${t.code}, categoria: ${TICKET_CATEGORY_LABELS[t.category]}.`,
    t.summary ? `Riassunto: ${t.summary}` : "",
    t.sentiment ? `Tono del cliente: ${TICKET_SENTIMENT_LABELS[t.sentiment].toLowerCase()}.` : "",
    t.missingInfo.length ? `Informazioni che mancano (chiedile al cliente se servono):\n${t.missingInfo.map((q) => `- ${q}`).join("\n")}` : "",
    t.customer ?? "Il richiedente non risulta tra i clienti del CRM.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildTicketDraftRequest(input: TicketDraftInput): ChatRequest {
  const recent = input.conversation.slice(-TICKET_DRAFT_MESSAGES_MAX).map((m) => ({ ...m, body: m.body.slice(0, TICKET_DRAFT_TEXT_MAX) }));
  const lastCustomer = recent.map((m) => m.kind).lastIndexOf("cliente");
  const target = lastCustomer >= 0 ? recent[lastCustomer] : null;
  const history = recent.filter((_, i) => i !== lastCustomer);
  return buildDraftRequest({
    model: input.model,
    baseInstructions: input.baseInstructions,
    companyName: input.companyName,
    mailbox: input.mailbox,
    kb: input.kb,
    skills: input.skills,
    kind: "risposta",
    tone: input.tone,
    instructions: input.instructions,
    customer: context(input),
    conversation: history.map((m) => asPrompt(m, input)),
    target: target ? asPrompt(target, input) : null,
    recipients: input.requesterEmail,
    current: null,
    today: input.today,
  });
}
