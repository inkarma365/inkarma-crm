/**
 * Zod schemas of the «Assistenza» module (Italian messages), shared by the forms (client) and the
 * server actions. Public texts address the customer with «Lei», staff texts with «tu».
 */
import { z } from "@/lib/zod-it";
import { isEmailAddress } from "../mail/addresses";
import { cleanPersonName, NAME_MIN_LETTERS } from "../person-name";
import { isHttpUrl, ticketSettingsSchema } from "../settings-validation";
import { countLinks, hasMarkupLinks, normalizeDomain } from "./text";
import {
  TICKET_BLOCK_KINDS,
  TICKET_CATEGORIES,
  TICKET_LIMITS as L,
  TICKET_STATUSES,
  type TicketPriority,
} from "./types";

export { ticketSettingsSchema };
export const TICKET_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const letters = (s: string) => (s.match(/\p{L}/gu) ?? []).length;
const control = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
/** Free text: line breaks kept, control characters removed, trimmed. */
const cleanText = (s: string) => s.replace(/\r\n?/g, "\n").replace(control, "").trim();
const oneLine = (s: string) => cleanPersonName(s);

const email = z
  .string({ error: "Inserisca l'indirizzo email" })
  .transform((s) => s.trim().toLowerCase())
  .pipe(
    z
      .string()
      .min(1, "Inserisca l'indirizzo email")
      .max(L.email, "Indirizzo email troppo lungo")
      .refine(isEmailAddress, "Indirizzo email non valido"),
  );

const optionalLine = (max: number, msg: string) =>
  z
    .string()
    .optional()
    .transform((s) => oneLine(s ?? ""))
    .pipe(z.string().max(max, msg));

const phone = z
  .string()
  .optional()
  .transform((s) => oneLine(s ?? ""))
  .pipe(
    z
      .string()
      .max(L.phone, `Telefono troppo lungo (massimo ${L.phone} caratteri)`)
      .refine((v) => v === "" || /^[+()\d\s./-]+$/.test(v), "Telefono non valido"),
  );

const domainField = z
  .string()
  .optional()
  .transform((s) => (s ?? "").trim())
  .pipe(z.string().max(2048, "Indirizzo troppo lungo"))
  .refine((v) => v === "" || normalizeDomain(v) !== null, "Indirizzo del sito non valido (es. www.example.com)")
  .transform((v) => (v === "" ? "" : (normalizeDomain(v) ?? "")));

const categoryField = z.enum(TICKET_CATEGORIES, { error: "Scelga una categoria" });

/** The public form of `/tickets` (what the customer types). */
export const publicTicketSchema = z
  .object({
    name: z
      .string({ error: "Inserisca nome e cognome" })
      .transform(oneLine)
      .pipe(
        z
          .string()
          .max(L.name, `Nome troppo lungo (massimo ${L.name} caratteri)`)
          .refine((v) => letters(v) >= NAME_MIN_LETTERS, "Inserisca nome e cognome"),
      ),
    email,
    phone,
    company: optionalLine(L.company, `Azienda troppo lunga (massimo ${L.company} caratteri)`),
    domain: domainField,
    category: categoryField,
    subject: z
      .string({ error: "Inserisca l'oggetto" })
      .transform(oneLine)
      .pipe(
        z
          .string()
          .min(L.subject.min, `L'oggetto deve avere almeno ${L.subject.min} caratteri`)
          .max(L.subject.max, `L'oggetto può avere al massimo ${L.subject.max} caratteri`),
      ),
    description: z
      .string({ error: "Descriva la richiesta" })
      .transform(cleanText)
      .pipe(
        z
          .string()
          .min(L.description.min, `La descrizione deve avere almeno ${L.description.min} caratteri`)
          .max(L.description.max, `La descrizione può avere al massimo ${L.description.max} caratteri`)
          .refine((v) => countLinks(v) <= L.maxLinks, `Nella descrizione può inserire al massimo ${L.maxLinks} link`)
          .refine((v) => !hasMarkupLinks(v), "Nella descrizione non può inserire codice HTML o link formattati"),
      ),
    blocking: z.boolean().default(false),
    privacy: z.literal(true, { error: "Per procedere deve accettare l'informativa sulla privacy" }),
  })
  .refine((v) => v.subject.toLowerCase() !== v.description.toLowerCase(), {
    path: ["description"],
    message: "La descrizione deve aggiungere dettagli rispetto all'oggetto",
  });
export type PublicTicketInput = z.infer<typeof publicTicketSchema>;

/** Antibot fields that travel with the form: the honeypot `website` (must stay empty) and the solved challenge. */
export const antibotFieldsSchema = z.object({
  website: z.string().max(500).optional().default(""),
  challenge: z.string().max(2048).default(""),
  nonce: z.string().max(32).default(""),
});

const token = z.string({ error: "Link non valido" }).regex(TICKET_TOKEN_RE, "Link non valido");

/** A reply written in the portal. */
export const portalReplySchema = z.object({
  token,
  body: z
    .string({ error: "Scriva il messaggio" })
    .transform(cleanText)
    .pipe(
      z
        .string()
        .min(L.reply.min, "Scriva il messaggio")
        .max(L.reply.max, `Il messaggio può avere al massimo ${L.reply.max} caratteri`)
        .refine((v) => countLinks(v) <= L.maxLinks, `Nel messaggio può inserire al massimo ${L.maxLinks} link`)
        .refine((v) => !hasMarkupLinks(v), "Nel messaggio non può inserire codice HTML o link formattati"),
    ),
});
export type PortalReplyInput = z.infer<typeof portalReplySchema>;

/** The customer's rating. */
export const csatSchema = z.object({
  token,
  rating: z.coerce
    .number({ error: "Scelga un voto da 1 a 5" })
    .int("Scelga un voto da 1 a 5")
    .min(1, "Scelga un voto da 1 a 5")
    .max(5, "Scelga un voto da 1 a 5"),
  comment: z
    .string()
    .optional()
    .transform((s) => cleanText(s ?? ""))
    .pipe(z.string().max(L.csatComment, `Il commento può avere al massimo ${L.csatComment} caratteri`)),
});
export type CsatInput = z.infer<typeof csatSchema>;

/** `/tickets/recupera`. */
export const recoverySchema = z.object({ email });
export type RecoveryInput = z.infer<typeof recoverySchema>;

// ── Staff ────────────────────────────────────────────────────────────────────────────────────

const id = z.string().min(1).max(100);

const tagList = z
  .array(
    z
      .string()
      .transform((s) => oneLine(s).toLowerCase())
      .pipe(z.string().min(1, "Etichetta vuota").max(L.tags.length, `Ogni etichetta può avere al massimo ${L.tags.length} caratteri`)),
  )
  .max(L.tags.count, `Al massimo ${L.tags.count} etichette`)
  .transform((a) => [...new Set(a)]);

/** Fields staff edit on the desk: every key optional, unknown keys refused. */
export const staffTicketPatchSchema = z
  .strictObject({
    subject: z.string().transform(oneLine).pipe(z.string().min(1, "Scrivi l'oggetto").max(L.subject.db, `Massimo ${L.subject.db} caratteri`)),
    category: z.enum(TICKET_CATEGORIES, { error: "Categoria non valida" }),
    priority: z.coerce
      .number({ error: "Priorità non valida" })
      .int("Priorità non valida")
      .min(0, "Priorità non valida")
      .max(3, "Priorità non valida")
      .transform((n) => n as TicketPriority),
    assigneeId: id.nullable(),
    tags: tagList,
    domain: z
      .string()
      .transform((s) => s.trim())
      .refine((v) => v === "" || normalizeDomain(v) !== null, "Indirizzo del sito non valido")
      .transform((v) => (v === "" ? null : normalizeDomain(v))),
    requesterName: z.string().transform(oneLine).pipe(z.string().min(1, "Scrivi il nome").max(L.name)),
    requesterPhone: z.string().transform(oneLine).pipe(z.string().max(L.phone)).transform((v) => v || null),
    requesterCompany: z.string().transform(oneLine).pipe(z.string().max(L.company)).transform((v) => v || null),
    customerId: id.nullable(),
    jobId: id.nullable(),
  })
  .partial();
export type StaffTicketPatch = z.infer<typeof staffTicketPatchSchema>;

export const ticketStatusSchema = z.enum(TICKET_STATUSES, { error: "Stato non valido" });

/** An internal note. */
export const ticketNoteSchema = z.object({
  body: z
    .string({ error: "Scrivi la nota" })
    .transform(cleanText)
    .pipe(z.string().min(1, "Scrivi la nota").max(L.note, `La nota può avere al massimo ${L.note} caratteri`)),
});

export const cannedResponseSchema = z.object({
  title: z.string({ error: "Scrivi il titolo" }).transform(oneLine).pipe(z.string().min(1, "Scrivi il titolo").max(L.cannedTitle, `Massimo ${L.cannedTitle} caratteri`)),
  body: z
    .string({ error: "Scrivi il testo" })
    .transform(cleanText)
    .pipe(z.string().min(1, "Scrivi il testo").max(L.cannedBody, `Massimo ${L.cannedBody} caratteri`)),
  category: z.enum(TICKET_CATEGORIES).nullable().default(null),
});
export type CannedResponseInput = z.infer<typeof cannedResponseSchema>;

/** A blocked sender: an email address or a whole domain (lowercase). */
export const blockSchema = z
  .object({
    kind: z.enum(TICKET_BLOCK_KINDS, { error: "Tipo non valido" }),
    value: z.string({ error: "Scrivi l'indirizzo" }).transform((s) => s.trim().toLowerCase()),
    note: z.string().optional().transform((s) => oneLine(s ?? "")).pipe(z.string().max(L.blockNote, `Massimo ${L.blockNote} caratteri`)),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "email" && !isEmailAddress(v.value)) ctx.addIssue({ code: "custom", path: ["value"], message: "Indirizzo email non valido" });
    if (v.kind === "dominio" && normalizeDomain(v.value) === null) ctx.addIssue({ code: "custom", path: ["value"], message: "Dominio non valido (es. example.com)" });
  })
  .transform((v) => ({ ...v, value: v.kind === "dominio" ? (normalizeDomain(v.value) ?? v.value) : v.value }));
export type BlockInput = z.infer<typeof blockSchema>;

/** Optional privacy link for the settings form: kept here so D can reuse the same check. */
export const privacyUrlSchema = z.string().trim().refine((v) => v === "" || isHttpUrl(v), "Indirizzo non valido");
