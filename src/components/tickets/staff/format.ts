/** Words and small decisions of the staff desk: pure, shared by server and client components. */
import { INTL_TAG, type Locale } from "@/i18n/locales";
import labels from "@/i18n/messages/labels";
import ticketsFormat from "@/i18n/messages/tickets-format";
import { tFor, type Translator } from "@/i18n/translate";
import {
  TICKET_CATEGORY_LABELS,
  TICKET_PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
  type TicketCategory,
  type TicketEventType,
  type TicketPriority,
  type TicketStatus,
} from "@/domain/tickets/types";

type Fmt = Translator<typeof ticketsFormat.it>;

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

/** «2 h», «1 g 3 h», «40 min»: a duration in the words of the locale (Croatian days are «d»). */
function slaDuration(ms: number, t: Fmt): string {
  const abs = Math.abs(ms);
  const minutes = Math.round(abs / 60_000);
  if (minutes < 60) return `${minutes} min`; // unit symbols are the same in both languages
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest ? t("duration.daysHours", { days, hours: rest }) : t("duration.days", { count: days });
}

/** The SLA as the desk writes it: «scade tra 2 h», «in ritardo di 1 g 3 h», «in pausa», «rispettata». */
export function slaText(sla: { state: string; kind: string | null; remainingMs: number | null }, locale: Locale = "it"): string {
  const t = tFor(ticketsFormat, locale);
  const what = sla.kind === "prima_risposta" ? t("sla.what.firstResponse") : sla.kind === "risoluzione" ? t("sla.what.resolution") : t("sla.what.generic");
  switch (sla.state) {
    case "scaduto":
      return sla.remainingMs === null ? t("sla.overdue") : t("sla.overdueFor", { duration: slaDuration(sla.remainingMs, t) });
    case "a_rischio":
    case "ok":
      return sla.remainingMs === null ? "" : t("sla.dueIn", { what, duration: slaDuration(sla.remainingMs, t) });
    case "in_pausa":
      return t("sla.paused");
    case "rispettato":
      return t("sla.met");
    default:
      return "";
  }
}

/** Short form for a list row: «In ritardo di 2 h», «Scade tra 3 h», «In pausa»; empty when nothing to say. */
export function slaShort(sla: { state: string; remainingMs: number | null }, locale: Locale = "it"): string {
  const t = tFor(ticketsFormat, locale);
  switch (sla.state) {
    case "scaduto":
      return sla.remainingMs === null ? t("sla.shortOverdue") : t("sla.overdueFor", { duration: slaDuration(sla.remainingMs, t) });
    case "a_rischio":
    case "ok":
      return sla.remainingMs === null ? "" : t("sla.shortDueIn", { duration: slaDuration(sla.remainingMs, t) });
    case "in_pausa":
      return t("sla.shortPaused");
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
export function ago(date: Date | string | number, now: number = Date.now(), locale: Locale = "it"): string {
  const t = tFor(ticketsFormat, locale);
  const ms = now - new Date(date).getTime();
  if (ms < 60_000) return t("ago.now");
  const min = Math.floor(ms / 60_000);
  if (min < 60) return t("ago.minutes", { count: min });
  const h = Math.floor(min / 60);
  if (h < 24) return t("ago.hours", { count: h });
  const d = Math.floor(h / 24);
  if (d < 7) return t("ago.days", { count: d });
  return new Date(date).toLocaleDateString(INTL_TAG[locale], { day: "2-digit", month: "2-digit", timeZone: "Europe/Rome" });
}

/** Names the events refer to by id (users and tickets), for a readable log. */
export type EventNames = { users: Record<string, string> };

type EventLike = { type: TicketEventType; actor: string; userName: string | null; data: { from?: string | number | null; to?: string | number | null; note?: string; [k: string]: unknown } };

/** One line for the log of a ticket. */
export function describeEvent(e: EventLike, names: EventNames, locale: Locale = "it"): string {
  const t = tFor(ticketsFormat, locale);
  const tl = tFor(labels, locale);
  const { from, to, note } = e.data;
  const user = (id: unknown) => (typeof id === "string" ? (names.users[id] ?? t("actor.someone")) : t("actor.nobody"));
  const status = (v: unknown) => (Object.hasOwn(TICKET_STATUS_LABELS, String(v)) ? tl(`tickets.status.${v as TicketStatus}`) : String(v ?? ""));
  const priority = (v: unknown) => (Object.hasOwn(TICKET_PRIORITY_LABELS, String(Number(v))) ? labels[locale].tickets.priority[Number(v) as TicketPriority] : String(v ?? ""));
  const category = (v: unknown) => (Object.hasOwn(TICKET_CATEGORY_LABELS, String(v)) ? tl(`tickets.category.${v as TicketCategory}`) : String(v ?? ""));
  switch (e.type) {
    case "creato":
      return e.data.channel === "email" ? t("event.createdEmail") : t("event.createdWeb");
    case "confermato":
      return t("event.confirmed");
    case "stato":
      return t("event.status", { from: status(from), to: status(to) });
    case "priorita":
      return t("event.priority", { from: priority(from), to: priority(to) });
    case "categoria":
      return t("event.category", { from: category(from), to: category(to) });
    case "assegnato":
      return to ? t("event.assignedTo", { user: user(to) }) : t("event.unassigned");
    case "cliente":
      return to ? t("event.customerLinked") : t("event.customerUnlinked");
    case "progetto":
      return to ? t("event.projectLinked") : t("event.projectUnlinked");
    case "oggetto":
      return t("event.subjectChanged");
    case "tag":
      return t("event.tagsChanged");
    case "unito":
      return from
        ? t("event.mergedFrom", { ticket: note ?? t("event.mergedFallback") })
        : t("event.mergedInto", { ticket: note ?? t("event.mergedFallback") });
    case "spam":
      return e.actor === "ai" ? t("event.spamByAssistant") : t("event.spam");
    case "non_spam":
      return t("event.notSpam");
    case "riaperto":
      return t("event.reopened");
    case "voto":
      return t("event.vote", { rating: to ?? "" });
    case "ai":
      return t("event.assistant");
    case "sla_avviso":
      return t("event.slaWarning");
    case "sla_scaduto":
      return t("event.slaOverdue");
    case "email_inviata":
      return t("event.replySent");
    case "email_errore":
      return t("event.replyFailed");
    case "mittente_diverso":
      return t("event.foreignSender");
    case "doppione":
      return t("event.duplicate");
  }
}

/** Who did it, for the log: a name for staff, else the kind of actor. */
export function eventActor(e: Pick<EventLike, "actor" | "userName">, locale: Locale = "it"): string {
  const t = tFor(ticketsFormat, locale);
  if (e.actor === "staff") return e.userName ?? t("actor.staff");
  return e.actor === "cliente" ? t("actor.customer") : e.actor === "ai" ? t("actor.assistant") : t("actor.system");
}

export const BLOCKED_DOMAIN_HINT = "Dominio di posta pubblico: blocca solo l'indirizzo";

/** Hint under the «block the domain» choice: a public mail provider can only be blocked by address. */
export function blockedDomainHint(locale: Locale = "it"): string {
  return tFor(ticketsFormat, locale)("blockedDomainHint");
}
