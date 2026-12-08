/** Words and small decisions of the staff desk: pure, shared by server and client components. */
import { formatSlaDuration } from "@/domain/tickets/sla";
import {
  TICKET_CATEGORY_LABELS,
  TICKET_PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
  type TicketCategory,
  type TicketEventType,
  type TicketPriority,
  type TicketStatus,
} from "@/domain/tickets/types";

/** Where the staff opens an uploaded file (raster images may be shown inline, everything else downloads). */
export function uploadHref(ticketId: string, fileId: string, inline = false): string {
  return `/api/assistenza/allegati/${encodeURIComponent(ticketId)}/${encodeURIComponent(fileId)}${inline ? "?inline=1" : ""}`;
}

export const isRasterImage = (mime: string): boolean => ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(mime);

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

/** The SLA as the desk writes it: «scade tra 2 h», «in ritardo di 1 g 3 h», «in pausa», «rispettata». */
export function slaText(sla: { state: string; kind: string | null; remainingMs: number | null }): string {
  const what = sla.kind === "prima_risposta" ? "prima risposta" : sla.kind === "risoluzione" ? "risoluzione" : "";
  switch (sla.state) {
    case "scaduto":
      return sla.remainingMs === null ? "Scaduta" : `In ritardo di ${formatSlaDuration(sla.remainingMs)}`;
    case "a_rischio":
    case "ok":
      return sla.remainingMs === null ? "" : `${what ? `${what[0].toUpperCase()}${what.slice(1)}` : "Scadenza"} tra ${formatSlaDuration(sla.remainingMs)}`;
    case "in_pausa":
      return "In pausa (attende il cliente)";
    case "rispettato":
      return "Rispettata";
    default:
      return "";
  }
}

/** Short form for a list row: «In ritardo di 2 h», «Scade tra 3 h», «In pausa»; empty when nothing to say. */
export function slaShort(sla: { state: string; remainingMs: number | null }): string {
  switch (sla.state) {
    case "scaduto":
      return sla.remainingMs === null ? "In ritardo" : `In ritardo di ${formatSlaDuration(sla.remainingMs)}`;
    case "a_rischio":
    case "ok":
      return sla.remainingMs === null ? "" : `Scade tra ${formatSlaDuration(sla.remainingMs)}`;
    case "in_pausa":
      return "In pausa";
    default:
      return "";
  }
}

/** Text colour classes for the SLA state; the words always say the same thing (colour is never alone). */
export function slaTone(state: string): string {
  if (state === "scaduto") return "text-destructive font-medium";
  if (state === "a_rischio") return "font-medium text-foreground";
  return "text-muted-foreground";
}

export const PRIORITY_DOT: Record<TicketPriority, string> = {
  0: "bg-muted-foreground/40",
  1: "bg-muted-foreground/70",
  2: "bg-mail-important",
  3: "bg-mail-urgent",
};

export const STATUS_DOT: Record<TicketStatus, string> = {
  da_confermare: "bg-muted-foreground/40",
  nuovo: "bg-brand",
  in_lavorazione: "bg-mail-unread",
  in_attesa_cliente: "bg-mail-important",
  risolto: "bg-muted-foreground/60",
  chiuso: "bg-muted-foreground/40",
  spam: "bg-destructive/70",
};

/** «5 min fa», «2 h fa», «ieri», else the date: for lists. */
export function ago(date: Date | string | number, now: number = Date.now()): string {
  const ms = now - new Date(date).getTime();
  if (ms < 60_000) return "ora";
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} min fa`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h fa`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} g fa`;
  return new Date(date).toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", timeZone: "Europe/Rome" });
}

/** Names the events refer to by id (users and tickets), for a readable log. */
export type EventNames = { users: Record<string, string> };

type EventLike = { type: TicketEventType; actor: string; userName: string | null; data: { from?: string | number | null; to?: string | number | null; note?: string; [k: string]: unknown } };

const label = {
  status: (v: unknown) => TICKET_STATUS_LABELS[v as TicketStatus] ?? String(v ?? ""),
  priority: (v: unknown) => TICKET_PRIORITY_LABELS[Number(v) as TicketPriority] ?? String(v ?? ""),
  category: (v: unknown) => TICKET_CATEGORY_LABELS[v as TicketCategory] ?? String(v ?? ""),
};

/** One line for the log of a ticket. */
export function describeEvent(e: EventLike, names: EventNames): string {
  const { from, to, note } = e.data;
  const user = (id: unknown) => (typeof id === "string" ? (names.users[id] ?? "un operatore") : "nessuno");
  switch (e.type) {
    case "creato":
      return e.data.channel === "email" ? "Richiesta arrivata per email" : "Richiesta aperta dal web";
    case "confermato":
      return "Richiesta confermata dal cliente";
    case "stato":
      return `Stato: ${label.status(from)} → ${label.status(to)}`;
    case "priorita":
      return `Priorità: ${label.priority(from)} → ${label.priority(to)}`;
    case "categoria":
      return `Categoria: ${label.category(from)} → ${label.category(to)}`;
    case "assegnato":
      return to ? `Assegnata a ${user(to)}` : "Assegnazione tolta";
    case "cliente":
      return to ? "Cliente collegato" : "Cliente scollegato";
    case "progetto":
      return to ? "Progetto collegato" : "Progetto scollegato";
    case "oggetto":
      return "Oggetto modificato";
    case "tag":
      return "Etichette modificate";
    case "unito":
      return from ? `Unita da ${note ?? "un'altra richiesta"}` : `Unita a ${note ?? "un'altra richiesta"}`;
    case "spam":
      return e.actor === "ai" ? "Segnata come spam dall'assistente" : "Segnata come spam";
    case "non_spam":
      return "Non è spam";
    case "riaperto":
      return "Riaperta";
    case "voto":
      return `Voto del cliente: ${to ?? ""}/5`;
    case "ai":
      return "Smistamento dell'assistente";
    case "sla_avviso":
      return "Scadenza vicina";
    case "sla_scaduto":
      return "Scadenza superata";
    case "email_inviata":
      return "Risposta inviata";
    case "email_errore":
      return "Invio email non riuscito";
    case "mittente_diverso":
      return "Messaggio da un indirizzo diverso dal richiedente";
    case "doppione":
      return "Possibile doppione";
  }
}

/** Who did it, for the log: a name for staff, else the kind of actor. */
export function eventActor(e: Pick<EventLike, "actor" | "userName">): string {
  if (e.actor === "staff") return e.userName ?? "Operatore";
  return e.actor === "cliente" ? "Cliente" : e.actor === "ai" ? "Assistente" : "Sistema";
}

export const BLOCKED_DOMAIN_HINT = "Dominio di posta pubblico: blocca solo l'indirizzo";
