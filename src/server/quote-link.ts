import { and, asc, desc, eq, gte, isNull, lt, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, job, jobAssignee, quoteLink, quoteView } from "@/db/schema";
import { describeDevice, isLikelyBot } from "@/domain/bots";
import { projectHref } from "@/domain/paths";
import { quoteValidUntil } from "@/domain/quote-follow-up";
import { quoteTotals } from "@/domain/quote-totals";
import { makeFormat } from "@/i18n/format";
import notifyText from "@/i18n/messages/notify-text";
import { tFor } from "@/i18n/translate";
import { isQuoteToken, newQuoteToken } from "@/domain/quote-token";
import type { Settings } from "@/domain/defaults";
import { getBrandLogo } from "@/server/brand-logo";
import { currentConditions } from "@/server/conditions";
import type { Deps } from "@/server/deps";
import { txt } from "@/server/documents";
import { fireNotify } from "@/server/jobs";
import { getSettings } from "@/server/settings";

export type QuoteLink = typeof quoteLink.$inferSelect;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** The same visitor opening again within this window is one open. */
export const QUOTE_OPEN_DEDUP_MS = 30 * MINUTE_MS;
export const QUOTE_VIEW_RETENTION_DAYS = 365;
const UA_MAX = 300;

// ---------------------------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------------------------

export type CreateQuoteLinkInput = {
  jobId: string;
  version: number;
  amountCents: number;
  description: string;
  sentAt: Date;
  sentById: string | null;
  pdfAttached: boolean;
};

/** Inserts the link of a quote version; call it inside the sendQuote transaction. Returns the token. */
export function createQuoteLink(tx: Db, input: CreateQuoteLinkInput): string {
  const token = newQuoteToken();
  tx.insert(quoteLink)
    .values({ id: crypto.randomUUID(), token, ...input })
    .run();
  return token;
}

export function quoteLinkByToken(db: Db, token: string): QuoteLink | null {
  if (!isQuoteToken(token)) return null;
  return db.select().from(quoteLink).where(eq(quoteLink.token, token)).get() ?? null;
}

/** The link of the job's current quote version, or null. */
export function currentQuoteLink(db: Db, jobId: string): QuoteLink | null {
  return db.select().from(quoteLink).where(eq(quoteLink.jobId, jobId)).orderBy(desc(quoteLink.version)).limit(1).get() ?? null;
}

// ---------------------------------------------------------------------------------------------
// Public page data
// ---------------------------------------------------------------------------------------------

export type PublicQuote = {
  linkId: string;
  token: string;
  /** `<code>-v<version>`. */
  number: string;
  code: string;
  title: string;
  version: number;
  amountCents: number;
  description: string;
  sentAt: Date;
  /** Printed "valid until" date, or null (validityDays 0). The link itself never expires. */
  validUntil: Date | null;
  amountNote: string;
  /** VAT rate % (0 = no breakdown) and the customer's kind: decide what the amount shows. */
  vatRate: number;
  customerKind: "privato" | "azienda";
  /** The printed validity is over (informative: the customer can still answer). */
  expired: boolean;
  /** Privacy policy link (https) or "". */
  privacyUrl: string;
  /** `/s/<publicToken>` token, for the "Segui il progetto" button. */
  projectToken: string;
  customer: { name: string; address: string | null; taxCode: string | null };
  /** Another, newer version of this quote exists. */
  superseded: boolean;
  /** Token of the job's current quote link when this one is superseded. */
  currentToken: string | null;
  /** This version awaits the customer's answer (the form is shown). */
  canRespond: boolean;
  response: { decision: "approvato" | "rifiutato"; at: Date } | null;
  company: Pick<Settings["company"], "name" | "legalName" | "vat" | "address" | "phone" | "email" | "website">;
};

/**
 * What `/preventivo-<token>` may show: the snapshot of that version, the customer's own name and
 * address, the company. No notes, brief or operator names (same rule as `/s/`).
 */
export function loadPublicQuote(db: Db, token: string, deps: Pick<Deps, "now"> = { now: () => new Date() }): PublicQuote | null {
  const link = quoteLinkByToken(db, token);
  if (!link) return null;
  const row = db
    .select({ job, customer })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, link.jobId))
    .get();
  if (!row) return null;
  const j = row.job;
  const c = row.customer;
  const settings = getSettings(db);
  const current = link.version === j.quoteVersion;
  const answered = current && j.quoteResponse && j.quoteResponse.version === link.version ? j.quoteResponse : null;
  const newer = current ? null : currentQuoteLink(db, j.id);
  const co = settings.company;
  const validUntil = quoteValidUntil(link.sentAt, settings.quote.validityDays);
  return {
    linkId: link.id,
    token: link.token,
    number: `${j.code}-v${link.version}`,
    code: j.code,
    title: j.title,
    version: link.version,
    amountCents: link.amountCents,
    description: link.description,
    sentAt: link.sentAt,
    validUntil,
    amountNote: settings.quote.amountNote,
    vatRate: settings.quote.vatRate,
    customerKind: c.kind,
    expired: !!validUntil && deps.now().getTime() > validUntil.getTime(),
    privacyUrl: co.privacyUrl,
    projectToken: j.publicToken,
    customer: {
      name: c.kind === "azienda" && c.companyName ? c.companyName : c.name,
      address: c.address,
      taxCode: c.taxCode,
    },
    superseded: !current,
    currentToken: newer && newer.id !== link.id ? newer.token : null,
    canRespond: current && j.status === "proposta_inviata" && !answered,
    response: answered ? { decision: answered.decision, at: new Date(answered.at) } : null,
    company: { name: co.name, legalName: co.legalName, vat: co.vat, address: co.address, phone: co.phone, email: co.email, website: co.website },
  };
}

// ---------------------------------------------------------------------------------------------
// Tracking
// ---------------------------------------------------------------------------------------------

export type QuoteRequestInfo = {
  ip: string | null;
  userAgent: string | null;
  /** The request carries a valid staff session: the operator checking the link is not the customer. */
  staff?: boolean;
};

export type QuoteOpenKind = "open" | "pdf";
export type QuoteSource = "preventivo" | "progetto";
export type QuoteOpenResult = "recorded" | "deduped" | "ignored";

/** A server GET of the page: raw log only (a scanner or a preview may be behind it), never an open. */
export function recordQuoteFetch(db: Db, linkId: string, req: QuoteRequestInfo, deps: Pick<Deps, "now">, source: QuoteSource = "preventivo"): void {
  if (req.staff) return;
  try {
    db.insert(quoteView)
      .values({
        id: crypto.randomUUID(),
        quoteLinkId: linkId,
        at: deps.now(),
        kind: "fetch",
        source,
        bot: isLikelyBot(req.userAgent),
        ip: req.ip,
        userAgent: req.userAgent?.slice(0, UA_MAX) ?? null,
      })
      .run();
  } catch (e) {
    console.error("[preventivo] registrazione visita non riuscita", e instanceof Error ? e.message : e);
  }
}

/**
 * A real open (JS beacon after 1.5 s of visibility) or a PDF download from the public page.
 * Staff sessions and bots are ignored; the same ip + user agent + kind within 30 minutes only moves
 * `lastOpenedAt`. The first open of a version (a PDF download counts) notifies the assignees, once.
 * Never throws: tracking must not break the page.
 */
export function recordQuoteOpen(
  db: Db,
  token: string,
  req: QuoteRequestInfo,
  opts: { kind: QuoteOpenKind; source: QuoteSource },
  deps: Deps,
): QuoteOpenResult {
  if (req.staff || isLikelyBot(req.userAgent)) return "ignored";
  const link = quoteLinkByToken(db, token);
  if (!link) return "ignored";
  const now = deps.now();
  const ua = req.userAgent?.slice(0, UA_MAX) ?? null;
  let outcome: QuoteOpenResult = "recorded";
  let first = false;
  try {
    db.transaction((txn) => {
      const tx = txn as unknown as Db;
      const dup = tx
        .select({ id: quoteView.id })
        .from(quoteView)
        .where(
          and(
            eq(quoteView.quoteLinkId, link.id),
            eq(quoteView.kind, opts.kind),
            eq(quoteView.bot, false),
            gte(quoteView.at, new Date(now.getTime() - QUOTE_OPEN_DEDUP_MS)),
            req.ip === null ? isNull(quoteView.ip) : eq(quoteView.ip, req.ip),
            ua === null ? isNull(quoteView.userAgent) : eq(quoteView.userAgent, ua),
          ),
        )
        .limit(1)
        .get();
      if (dup) {
        tx.update(quoteLink).set({ lastOpenedAt: now }).where(eq(quoteLink.id, link.id)).run();
        outcome = "deduped";
        return;
      }
      tx.insert(quoteView)
        .values({ id: crypto.randomUUID(), quoteLinkId: link.id, at: now, kind: opts.kind, source: opts.source, bot: false, ip: req.ip, userAgent: ua })
        .run();
      const before = tx.select({ at: quoteLink.firstOpenedAt }).from(quoteLink).where(eq(quoteLink.id, link.id)).get();
      first = !before?.at;
      tx.update(quoteLink)
        .set({
          lastOpenedAt: now,
          firstOpenedAt: sql`coalesce(${quoteLink.firstOpenedAt}, ${now.getTime()})`,
          ...(opts.kind === "pdf"
            ? { pdfDownloadCount: sql`${quoteLink.pdfDownloadCount} + 1` }
            : { openCount: sql`${quoteLink.openCount} + 1` }),
        })
        .where(eq(quoteLink.id, link.id))
        .run();
    });
  } catch (e) {
    console.error("[preventivo] registrazione apertura non riuscita", e instanceof Error ? e.message : e);
    return "ignored";
  }
  if (first) {
    const j = db
      .select({ code: job.code, kind: customer.kind })
      .from(job)
      .innerJoin(customer, eq(customer.id, job.customerId))
      .where(eq(job.id, link.jobId))
      .get();
    const vatRate = getSettings(db).quote.vatRate;
    const userIds = db.select({ userId: jobAssignee.userId }).from(jobAssignee).where(eq(jobAssignee.jobId, link.jobId)).all().map((a) => a.userId);
    fireNotify(deps, {
      userIds,
      text: (locale) => {
        const t = tFor(notifyText, locale);
        const euro = makeFormat(locale).euro;
        const totals = quoteTotals(link.amountCents, vatRate);
        const amount =
          vatRate <= 0
            ? euro(link.amountCents)
            : j?.kind === "privato"
              ? t("quote.grossWithVat", { amount: euro(totals.gross) })
              : t("quote.netPlusVat", { amount: euro(totals.net) });
        return {
          title: t("quote.openedTitle", { code: j?.code ?? "" }),
          body: `v${link.version} · ${amount} · ${describeDevice(req.userAgent)}`,
        };
      },
      url: projectHref(link.jobId),
      tag: `quote-open-${link.id}`,
      // an open is useful but not urgent: push only, no email
      channels: { email: false },
    });
  }
  return outcome;
}

const RATE_WINDOW_MS = MINUTE_MS;
const RATE_MAX = 30;
const hits = new Map<string, number[]>();

/** At most 30 beacon requests per minute for one token + ip (in memory, per process). */
export function quoteOpenAllowed(token: string, ip: string | null, now: number = Date.now()): boolean {
  const key = `${token}|${ip ?? ""}`;
  const recent = (hits.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t >= RATE_WINDOW_MS)) hits.delete(k);
  return true;
}

/** Deletes the raw visit rows older than 12 months; the counters on `quote_link` stay. */
export function purgeOldQuoteViews(db: Db, now: Date): number {
  const cutoff = new Date(now.getTime() - QUOTE_VIEW_RETENTION_DAYS * DAY_MS);
  return Number(db.delete(quoteView).where(lt(quoteView.at, cutoff)).run().changes);
}

// ---------------------------------------------------------------------------------------------
// Operator view
// ---------------------------------------------------------------------------------------------

export type QuoteViewRow = { at: Date; kind: "fetch" | "open" | "pdf"; source: QuoteSource; device: string; bot: boolean };

export type JobQuoteLink = {
  version: number;
  url: string;
  token: string;
  sentAt: Date;
  pdfAttached: boolean;
  firstOpenedAt: Date | null;
  lastOpenedAt: Date | null;
  openCount: number;
  pdfDownloadCount: number;
  /** Device of the first real open (not a fetch, not a bot), or null. */
  firstDevice: string | null;
  /** Latest 20 visits, newest first, bots and raw fetches included (the card filters them). */
  views: QuoteViewRow[];
};

function firstDevice(db: Db, linkId: string): string | null {
  const v = db
    .select({ userAgent: quoteView.userAgent })
    .from(quoteView)
    .where(and(eq(quoteView.quoteLinkId, linkId), eq(quoteView.bot, false), ne(quoteView.kind, "fetch")))
    .orderBy(asc(quoteView.at))
    .limit(1)
    .get();
  return v ? describeDevice(v.userAgent) : null;
}

/** Links of every version of a job, newest first. */
export function listJobQuoteLinks(db: Db, jobId: string, baseUrl: string): JobQuoteLink[] {
  const base = baseUrl.replace(/\/+$/, "");
  return db
    .select()
    .from(quoteLink)
    .where(eq(quoteLink.jobId, jobId))
    .orderBy(desc(quoteLink.version))
    .all()
    .map((l) => ({
      version: l.version,
      url: `${base}/preventivo-${l.token}`,
      token: l.token,
      sentAt: l.sentAt,
      pdfAttached: l.pdfAttached,
      firstOpenedAt: l.firstOpenedAt,
      lastOpenedAt: l.lastOpenedAt,
      openCount: l.openCount,
      pdfDownloadCount: l.pdfDownloadCount,
      firstDevice: firstDevice(db, l.id),
      views: db
        .select({ at: quoteView.at, kind: quoteView.kind, source: quoteView.source, userAgent: quoteView.userAgent, bot: quoteView.bot })
        .from(quoteView)
        .where(eq(quoteView.quoteLinkId, l.id))
        .orderBy(desc(quoteView.at))
        .limit(20)
        .all()
        .map((v) => ({ at: v.at, kind: v.kind, source: v.source, device: describeDevice(v.userAgent), bot: v.bot })),
    }));
}

// ---------------------------------------------------------------------------------------------
// PDF data
// ---------------------------------------------------------------------------------------------

export type QuotePdfData = {
  company: Settings["company"];
  logo: { dataUrl: string; width: number; height: number } | null;
  number: string;
  code: string;
  title: string;
  version: number;
  sentAt: Date;
  validUntil: Date | null;
  amountCents: number;
  amountNote: string;
  vatRate: number;
  customerKind: "privato" | "azienda";
  description: string;
  customer: { name: string; address: string | null; taxCode: string | null };
  /** The link printed in the "Visualizza e rispondi online" box. */
  url: string;
  /** Contract conditions (current), or "" to leave them out. */
  conditions: string;
};

/** The snapshot of one quote link plus the current customer, company, logo and conditions. */
export function loadQuotePdfData(db: Db, linkId: string, baseUrl: string): QuotePdfData | null {
  const link = db.select().from(quoteLink).where(eq(quoteLink.id, linkId)).get();
  if (!link) return null;
  const row = db
    .select({ code: job.code, title: job.title, customer })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, link.jobId))
    .get();
  if (!row) return null;
  const settings = getSettings(db);
  const c = row.customer;
  const logo = getBrandLogo(db);
  const company = Object.fromEntries(
    Object.entries(settings.company).map(([k, v]) => [k, typeof v === "string" ? (txt(v) ?? "") : v]),
  ) as Settings["company"];
  return {
    company,
    logo: logo ? { dataUrl: logo.dataUrl, width: logo.width, height: logo.height } : null,
    number: `${row.code}-v${link.version}`,
    code: row.code,
    title: txt(row.title) ?? "",
    version: link.version,
    sentAt: link.sentAt,
    validUntil: quoteValidUntil(link.sentAt, settings.quote.validityDays),
    amountCents: link.amountCents,
    amountNote: txt(settings.quote.amountNote) ?? "",
    vatRate: settings.quote.vatRate,
    customerKind: c.kind,
    description: txt(link.description, true) ?? "",
    customer: {
      name: txt(c.kind === "azienda" && c.companyName ? c.companyName : c.name) ?? "",
      address: txt(c.address),
      taxCode: txt(c.taxCode),
    },
    url: `${baseUrl.replace(/\/+$/, "")}/preventivo-${link.token}`,
    conditions: txt(currentConditions(settings).text, true) ?? "",
  };
}
