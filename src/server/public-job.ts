import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, job, quoteLink, statusEvent } from "@/db/schema";
import { deadlineLabel } from "@/domain/calendar";
import { categoriesText } from "@/domain/categories";
import type { Settings } from "@/domain/defaults";
import { quoteValidUntil } from "@/domain/quote-follow-up";
import { phaseIndex, type Status } from "@/domain/status";
import { loadJobCatalog } from "@/server/categories";
import { getSettings } from "@/server/settings";

/** Public tokens are 32 random bytes in base64url (43 chars); anything else is not looked up. */
const TOKEN_RE = /^[\w-]{20,100}$/;

export function isPublicToken(token: string): boolean {
  return TOKEN_RE.test(token);
}

export type PublicJob = {
  code: string;
  title: string;
  /** Categories (label and palette color; no ids on the public page). */
  categories: { label: string; color: string }[];
  /** Category labels, comma separated ("Siti web, Marketing"). */
  categoriesLabel: string;
  /** Service labels, comma separated ("E-commerce"), "" when none. */
  servicesLabel: string;
  status: Status;
  /** Index (0-5) of the last phase reached in `PROJECT_PHASES`; -1 for rifiutato / annullato. */
  phaseIndex: number;
  statusChangedAt: Date;
  createdAt: Date;
  /** Expected delivery, Rome day `YYYY-MM-DD`, or null. */
  deadline: string | null;
  /** "24 dicembre 2026", or null. */
  deadlineLabel: string | null;
  /** Oldest first; `revised` marks a revised quote (proposta_inviata → proposta_inviata). */
  timeline: { status: Status; at: Date; revised: boolean }[];
  /** A quote was ever sent: the page keeps the quote panel mounted (outcome messages survive). */
  hasQuote: boolean;
  /**
   * Shown while the quote awaits an answer, or once the current version has one.
   * `response` carries no name, IP or channel.
   */
  quote: {
    amountCents: number;
    description: string;
    version: number;
    sentAt: Date | null;
    canRespond: boolean;
    response: { decision: "approvato" | "rifiutato"; at: Date } | null;
    /** VAT rate % and the customer's kind: what the amount shows (net + IVA, or gross). */
    vatRate: number;
    customerKind: "privato" | "azienda";
    /** The printed validity ended (informative: the customer can still answer); null while valid or without validity. */
    expiredOn: Date | null;
  } | null;
  /** Token of the quote link of the current version (`/preventivo-<token>`), or null. */
  quoteLinkToken: string | null;
  company: Pick<Settings["company"], "name" | "legalName" | "vat" | "address" | "phone" | "email" | "website">;
  /** Privacy policy link (https) or "". */
  privacyUrl: string;
};

/**
 * Everything the customer page `/s/<token>` may show, and nothing else: code, title, categories and
 * services, status with phase, expected delivery, status history with dates, the quote and the company
 * contacts. No ids, internal notes, the brief, customer contacts, domain or operator names.
 */
export function loadPublicJob(db: Db, token: string, now: Date = new Date()): PublicJob | null {
  if (!isPublicToken(token)) return null;
  const j = db.select().from(job).where(eq(job.publicToken, token)).get();
  if (!j) return null;

  const timeline = db
    .select({ from: statusEvent.from, to: statusEvent.to, at: statusEvent.at })
    .from(statusEvent)
    .where(eq(statusEvent.jobId, j.id))
    .orderBy(asc(statusEvent.at), asc(sql`rowid`)) // rowid: insertion order for equal timestamps
    .all()
    .map((e) => ({ status: e.to, at: e.at, revised: e.from === e.to }));

  const answered = j.quoteResponse && j.quoteResponse.version === j.quoteVersion ? j.quoteResponse : null;
  const canRespond = j.status === "proposta_inviata" && !answered;
  const settings = getSettings(db);
  const kind = db.select({ kind: customer.kind }).from(customer).where(eq(customer.id, j.customerId)).get()?.kind ?? "azienda";
  const until = j.quoteSentAt ? quoteValidUntil(j.quoteSentAt, settings.quote.validityDays) : null;
  const quote =
    j.quoteVersion > 0 && j.quoteAmountCents != null && (canRespond || answered)
      ? {
          amountCents: j.quoteAmountCents,
          description: j.quoteDescription ?? "",
          version: j.quoteVersion,
          sentAt: j.quoteSentAt,
          canRespond,
          response: answered ? { decision: answered.decision, at: new Date(answered.at) } : null,
          vatRate: settings.quote.vatRate,
          customerKind: kind,
          expiredOn: until && now.getTime() > until.getTime() ? until : null,
        }
      : null;

  const catalog = loadJobCatalog(db, j.id);
  const c = settings.company;
  return {
    code: j.code,
    title: j.title,
    categories: catalog.categories.map(({ label, color }) => ({ label, color })),
    categoriesLabel: categoriesText(catalog.categories),
    servicesLabel: categoriesText(catalog.services),
    status: j.status,
    phaseIndex: phaseIndex(j.status),
    statusChangedAt: j.statusChangedAt,
    createdAt: j.createdAt,
    deadline: j.deadline,
    deadlineLabel: j.deadline ? deadlineLabel(j.deadline) : null,
    timeline,
    hasQuote: j.quoteVersion > 0,
    quote,
    quoteLinkToken:
      j.quoteVersion > 0
        ? (db.select({ token: quoteLink.token }).from(quoteLink).where(and(eq(quoteLink.jobId, j.id), eq(quoteLink.version, j.quoteVersion))).get()?.token ?? null)
        : null,
    company: {
      name: c.name,
      legalName: c.legalName,
      vat: c.vat,
      address: c.address,
      phone: c.phone,
      email: c.email,
      website: c.website,
    },
    privacyUrl: c.privacyUrl,
  };
}
