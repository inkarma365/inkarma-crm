/**
 * Types, enums and Italian labels of the «Assistenza» module (docs/assistenza/DESIGN.md).
 * Pure and dependency-free: `src/db/schema.ts` imports it with an explicit `.ts` extension.
 */

export const TICKET_STATUSES = ["da_confermare", "nuovo", "in_lavorazione", "in_attesa_cliente", "risolto", "chiuso", "spam"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
/** Tickets someone has to work on (SLA runs, AI runs, shown in the queue). */
export const ACTIVE_STATUSES = ["nuovo", "in_lavorazione", "in_attesa_cliente"] as const satisfies readonly TicketStatus[];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  da_confermare: "Da confermare",
  nuovo: "Nuovo",
  in_lavorazione: "In lavorazione",
  in_attesa_cliente: "In attesa del cliente",
  risolto: "Risolto",
  chiuso: "Chiuso",
  spam: "Spam",
};

/** What the customer reads in the portal («Lei»). Spam shows as «Chiusa». */
export const TICKET_STATUS_LABELS_CUSTOMER: Record<TicketStatus, string> = {
  da_confermare: "In attesa di conferma",
  nuovo: "Ricevuta",
  in_lavorazione: "In lavorazione",
  in_attesa_cliente: "In attesa di una sua risposta",
  risolto: "Risolta",
  chiuso: "Chiusa",
  spam: "Chiusa",
};

/** One sentence under the status in the portal. */
export const TICKET_STATUS_HINTS_CUSTOMER: Record<TicketStatus, string> = {
  da_confermare: "Apra il link che Le abbiamo inviato per email e confermi la richiesta.",
  nuovo: "Abbiamo ricevuto la Sua richiesta e la prenderemo in carico al più presto.",
  in_lavorazione: "Ci stiamo lavorando.",
  in_attesa_cliente: "Ci serve una Sua risposta per proseguire.",
  risolto: "Riteniamo la richiesta risolta. Se non è così, può riaprirla.",
  chiuso: "La richiesta è chiusa.",
  spam: "La richiesta è chiusa.",
};

export const TICKET_CATEGORIES = ["sito", "email", "dominio_hosting", "modifiche", "amministrazione", "commerciale", "altro"] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export const TICKET_CATEGORY_LABELS: Record<TicketCategory, string> = {
  sito: "Sito",
  email: "Email",
  dominio_hosting: "Dominio e hosting",
  modifiche: "Modifiche",
  amministrazione: "Amministrazione",
  commerciale: "Commerciale",
  altro: "Altro",
};

export const TICKET_CATEGORY_LABELS_CUSTOMER: Record<TicketCategory, string> = {
  sito: "Il sito non funziona o ha un problema",
  email: "Email e caselle di posta",
  dominio_hosting: "Dominio, hosting o certificato",
  modifiche: "Richiesta di modifiche o contenuti",
  amministrazione: "Fatture e pagamenti",
  commerciale: "Nuovo progetto o preventivo",
  altro: "Altro",
};

/** Short hint under each category card of the public form. */
export const TICKET_CATEGORY_HINTS: Record<TicketCategory, string> = {
  sito: "Indichi l'indirizzo della pagina e cosa non va.",
  email: "Indichi quale casella e che errore compare.",
  dominio_hosting: "Indichi il nome del dominio interessato.",
  modifiche: "Descriva cosa vuole cambiare e dove.",
  amministrazione: "Indichi il numero della fattura, se c'è.",
  commerciale: "Ci racconti di cosa ha bisogno.",
  altro: "Descriva la Sua richiesta.",
};

export const TICKET_PRIORITIES = [0, 1, 2, 3] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export const TICKET_PRIORITY_LABELS: Record<TicketPriority, string> = { 0: "Bassa", 1: "Normale", 2: "Alta", 3: "Urgente" };

export const TICKET_CHANNELS = ["web", "email"] as const;
export type TicketChannel = (typeof TICKET_CHANNELS)[number];

export const TICKET_MESSAGE_KINDS = ["cliente", "staff", "nota"] as const;
export type TicketMessageKind = (typeof TICKET_MESSAGE_KINDS)[number];

export const TICKET_MESSAGE_SOURCES = ["web", "email", "crm"] as const;
export type TicketMessageSource = (typeof TICKET_MESSAGE_SOURCES)[number];

export const TICKET_AI_STATUSES = ["da_fare", "in_corso", "fatto", "saltato", "errore"] as const;
export type TicketAiStatus = (typeof TICKET_AI_STATUSES)[number];

export const TICKET_SENTIMENTS = ["positivo", "neutro", "negativo", "arrabbiato"] as const;
export type TicketSentiment = (typeof TICKET_SENTIMENTS)[number];
export const TICKET_SENTIMENT_LABELS: Record<TicketSentiment, string> = {
  positivo: "Positivo",
  neutro: "Neutro",
  negativo: "Negativo",
  arrabbiato: "Arrabbiato",
};

export const TICKET_CUSTOMER_MATCHES = ["email", "dominio", "staff"] as const;
export type TicketCustomerMatch = (typeof TICKET_CUSTOMER_MATCHES)[number];

export const TICKET_EVENT_TYPES = [
  "creato", "confermato", "stato", "priorita", "categoria", "assegnato", "cliente", "progetto", "oggetto", "tag",
  "unito", "spam", "non_spam", "riaperto", "voto", "ai", "sla_avviso", "sla_scaduto", "email_inviata", "email_errore",
  "mittente_diverso", "doppione",
] as const;
export type TicketEventType = (typeof TICKET_EVENT_TYPES)[number];

export const TICKET_EVENT_ACTORS = ["staff", "cliente", "sistema", "ai"] as const;
export type TicketEventActor = (typeof TICKET_EVENT_ACTORS)[number];

export const TICKET_BLOCK_KINDS = ["email", "dominio"] as const;
export type TicketBlockKind = (typeof TICKET_BLOCK_KINDS)[number];

export const TICKET_MAIL_OUTCOMES = ["in_corso", "collegato", "creato", "ignorato"] as const;
export type TicketMailOutcome = (typeof TICKET_MAIL_OUTCOMES)[number];

export const TICKET_ANTIBOT_LEVELS = ["normale", "alta"] as const;
export type TicketAntiBot = (typeof TICKET_ANTIBOT_LEVELS)[number];

/** A file uploaded from the web by the customer (stored under `${DATA_DIR}/ticket-uploads/<ticketId>/<id>`). */
export type TicketUpload = { id: string; filename: string; mime: string; size: number };

/** Output of the AI triage of a ticket (DESIGN «Smistamento del ticket»). */
export type TicketTriage = {
  category: TicketCategory;
  priority: TicketPriority;
  /** ≤ 200 characters, Italian: what the customer asks. */
  summary: string;
  i18n?: { hr: { summary: string; missingInfo: string[]; reason: string } };
  /** ISO 639-1. */
  language: string;
  sentiment: TicketSentiment;
  isSpam: boolean;
  /** 0..1 */
  spamConfidence: number;
  /** ≤ 4 questions to ask the customer. */
  missingInfo: string[];
  /** ≤ 4, lowercase, short. */
  tags: string[];
  /** ≤ 160: why this priority. */
  reason: string;
};

/** Data of a `ticket_event`: free-form but small. */
export type TicketEventData = { from?: string | number | null; to?: string | number | null; note?: string; [k: string]: unknown };

export type TicketBusinessHours = {
  /** 0 = Sunday … 6 = Saturday (JS `getDay` convention, like `Date#getUTCDay`). */
  days: number[];
  /** `HH:MM` Rome time, start < end. */
  start: string;
  end: string;
  /** Exclude the Italian national holidays and Easter Monday. */
  holidays: boolean;
};

export type TicketSlaSettings = {
  /** Per priority 0..3, in business hours. */
  firstResponseHours: [number, number, number, number];
  resolutionHours: [number, number, number, number];
  /** Priority 3 counts calendar hours, not business hours. */
  urgent24x7: boolean;
};

/** The `tickets` block of the settings. */
export type TicketSettings = {
  enabled: boolean;
  accountId: string | null;
  emailIntake: boolean;
  /** ISO string: only mail received after it becomes a ticket. Set by the server. */
  intakeSince: string | null;
  emailAck: boolean;
  aiTriage: boolean;
  aiAutoDraft: boolean;
  csat: boolean;
  antiBot: TicketAntiBot;
  privacyUrl: string;
  intro: string;
  assignment: Partial<Record<TicketCategory, string>>;
  businessHours: TicketBusinessHours;
  sla: TicketSlaSettings;
  autoResolveDays: number;
  autoCloseDays: number;
  reopenDays: number;
};

/** Default `tickets` settings (also used by `DEFAULT_SETTINGS`). */
export const DEFAULT_TICKET_SETTINGS: TicketSettings = {
  enabled: false,
  accountId: null,
  emailIntake: true,
  intakeSince: null,
  emailAck: true,
  aiTriage: true,
  aiAutoDraft: true,
  csat: true,
  antiBot: "normale",
  privacyUrl: "",
  intro: "",
  assignment: {},
  businessHours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", holidays: true },
  sla: { firstResponseHours: [24, 8, 4, 1], resolutionHours: [120, 40, 16, 8], urgent24x7: true },
  autoResolveDays: 7,
  autoCloseDays: 7,
  reopenDays: 30,
};

/** Limits shared by forms, server validation and the database columns. */
export const TICKET_LIMITS = {
  subject: { min: 5, max: 150, db: 200 },
  name: 100,
  email: 254,
  phone: 40,
  company: 120,
  domain: 253,
  description: { min: 20, max: 5000 },
  reply: { min: 1, max: 5000 },
  messageBody: 50_000,
  note: 5000,
  csatComment: 1000,
  tags: { count: 8, length: 30 },
  aiSummary: 300,
  cannedTitle: 80,
  cannedBody: 5000,
  blockNote: 200,
  intro: 1000,
  maxLinks: 5,
  files: { count: 3, perFileBytes: 4 * 1024 * 1024, totalBytes: 8 * 1024 * 1024 },
  /** Total of all ticket uploads on disk (sum of the sizes in the database). */
  quotaBytes: 500 * 1024 * 1024,
} as const;
