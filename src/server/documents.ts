import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, domainName, job, user, type JobSignature } from "@/db/schema";
import { deadlineLabel } from "@/domain/calendar";
import { categoriesText } from "@/domain/categories";
import { cleanText } from "@/domain/documents";
import { URGENCY_OPTIONS } from "@/domain/intake";
import { projectHref } from "@/domain/paths";
import { printable } from "@/pdf/glyphs";
import { getBrandLogo } from "@/server/brand-logo";
import { loadJobCatalog } from "@/server/categories";
import { currentConditions } from "@/server/conditions";
import { getSettings, type Settings } from "@/server/settings";

/**
 * What the «Scheda progetto» PDF prints (the receipt route `/api/jobs/<id>/receipt` and the emails
 * that attach it). Built from an explicit column list: the sign token and internal notes are never
 * read here.
 */
export type ProjectSheetData = {
  company: Settings["company"];
  /** The uploaded logo (Impostazioni › Logo), or null/absent: the company name is printed instead. */
  logo?: { dataUrl: string; width: number; height: number } | null;
  job: {
    id: string;
    code: string;
    /** Category labels, comma separated ("Siti web, Marketing"). */
    categoriesLabel: string;
    /** Service labels, comma separated ("E-commerce, SEO"); "" when none. */
    servicesLabel: string;
    title: string;
    createdAt: Date;
    /** Label: Normale / Alta / Urgente. */
    urgency: string;
    /** The brief (multiline). */
    description: string;
    /** Rome day `YYYY-MM-DD`, or null. */
    deadline: string | null;
    /** "24 dicembre 2026", or null. */
    deadlineLabel: string | null;
    signature: JobSignature | null;
    createdBy: string | null;
  };
  customer: {
    kind: "privato" | "azienda";
    name: string;
    companyName: string | null;
    taxCode: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
  };
  /** Linked domain name (ASCII form), or null. */
  domain: string | null;
  /** The current quote, only when one was sent. */
  quote: {
    amountCents: number;
    description: string;
    version: number;
    sentAt: Date | null;
    /** The customer's answer to this version, if any. */
    response: { decision: "approvato" | "rifiutato"; at: Date } | null;
  } | null;
  /**
   * The conditions with {{ragioneSociale}} filled in: the text the customer signed
   * (signature.conditionsSnapshot) when the project is signed, otherwise the current settings.
   */
  conditions: string;
  /** Customer status page (`/s/<publicToken>`): the sheet QR. */
  publicUrl: string;
  /** Operator project page. */
  jobUrl: string;
};

/**
 * Every printed string goes through here: `cleanText` (NFC, tabs, controls, bidi/zero-width
 * characters, whitespace) then `printable` (graphemes the embedded font lacks → "?").
 */
export function txt(s: string | null | undefined, multiline = false): string | null {
  return printable(cleanText(s, multiline));
}

/**
 * `unsigned`: the document as it is presented for (re)signing — no signature, current conditions
 * (the remote sign link email).
 */
export function loadProjectSheetData(db: Db, jobId: string, baseUrl: string, opts: { unsigned?: boolean } = {}): ProjectSheetData | null {
  const row = db
    .select({
      id: job.id,
      code: job.code,
      title: job.title,
      createdAt: job.createdAt,
      urgency: job.urgency,
      description: job.description,
      deadline: job.deadline,
      domainName: domainName.name,
      quoteAmountCents: job.quoteAmountCents,
      quoteDescription: job.quoteDescription,
      quoteVersion: job.quoteVersion,
      quoteSentAt: job.quoteSentAt,
      quoteResponse: job.quoteResponse,
      signature: job.signature,
      publicToken: job.publicToken,
      createdById: job.createdById,
      customer: {
        kind: customer.kind,
        name: customer.name,
        companyName: customer.companyName,
        taxCode: customer.taxCode,
        phone: customer.phone,
        email: customer.email,
        address: customer.address,
      },
    })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .leftJoin(domainName, eq(domainName.id, job.domainId))
    .where(eq(job.id, jobId))
    .get();
  if (!row) return null;

  const createdBy = db.select({ name: user.name }).from(user).where(eq(user.id, row.createdById)).get()?.name ?? null;
  const settings = getSettings(db);
  const catalog = loadJobCatalog(db, jobId);
  const label = (opts: { key: string; label: string }[], k: string) => opts.find((o) => o.key === k)?.label ?? k;

  const company = Object.fromEntries(
    Object.entries(settings.company).map(([k, v]) => [k, typeof v === "string" ? (txt(v) ?? "") : v]),
  ) as Settings["company"];
  const signed = opts.unsigned ? null : row.signature;
  const signature = signed ? { ...signed, name: txt(signed.name) ?? "" } : null;
  // a signed sheet reproduces what was signed, whatever the settings say today
  const conditionsText = signed?.conditionsSnapshot?.text ?? currentConditions(settings).text;

  const logo = getBrandLogo(db);
  return {
    company,
    logo: logo ? { dataUrl: logo.dataUrl, width: logo.width, height: logo.height } : null,
    job: {
      id: row.id,
      code: row.code,
      categoriesLabel: txt(categoriesText(catalog.categories)) ?? "",
      servicesLabel: txt(categoriesText(catalog.services)) ?? "",
      title: txt(row.title) ?? "",
      createdAt: row.createdAt,
      urgency: label(URGENCY_OPTIONS, row.urgency),
      description: txt(row.description, true) ?? "",
      deadline: row.deadline,
      deadlineLabel: row.deadline ? deadlineLabel(row.deadline) : null,
      signature,
      createdBy: txt(createdBy),
    },
    customer: {
      kind: row.customer.kind,
      name: txt(row.customer.name) ?? "",
      companyName: txt(row.customer.companyName),
      taxCode: txt(row.customer.taxCode),
      phone: txt(row.customer.phone),
      email: txt(row.customer.email),
      address: txt(row.customer.address),
    },
    domain: txt(row.domainName),
    quote:
      row.quoteVersion > 0 && row.quoteAmountCents != null
        ? {
            amountCents: row.quoteAmountCents,
            description: txt(row.quoteDescription, true) ?? "",
            version: row.quoteVersion,
            sentAt: row.quoteSentAt,
            response:
              row.quoteResponse && row.quoteResponse.version === row.quoteVersion
                ? { decision: row.quoteResponse.decision, at: new Date(row.quoteResponse.at) }
                : null,
          }
        : null,
    conditions: txt(conditionsText, true) ?? "",
    publicUrl: `${baseUrl}/s/${row.publicToken}`,
    jobUrl: `${baseUrl}${projectHref(row.id)}`,
  };
}
