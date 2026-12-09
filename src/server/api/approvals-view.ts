import { inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { apiKey, customer, job } from "@/db/schema";
import type { Locale } from "@/i18n/locales";
import messages from "@/i18n/messages/approvals";
import labelMessages from "@/i18n/messages/labels";
import { tFor } from "@/i18n/translate";
import { formatDateTime, formatEuro } from "@/lib/format";
import { localizeStoredError } from "@/server/stored-errors";
import { ACTION_EXPIRY_MS, CONTACT_WARNING_MS, kindLabel, recipientSource, type ActionRow, type RecipientSource, type QuotePayload, type SharePayload, type StatusPayload } from "./approvals";

/*
 * What /approvazioni shows for a request: the content the agent asked for, who would receive it,
 * the project and customer, the key that proposed it. A person reads this before approving, so it is
 * built from the stored proposal and the live customer, never from a link or a token.
 */

export type ActionView = {
  id: string;
  kind: ActionRow["kind"];
  kindLabel: string;
  status: ActionRow["status"];
  createdAt: Date;
  decidedAt: Date | null;
  error: string | null;
  /** Counters and statuses of the outcome; never a link. */
  result: Record<string, string | number | boolean | null> | null;
  keyName: string;
  job: { id: string; code: string; title: string } | null;
  customer: { id: string; name: string; email: string | null; phone: string | null } | null;
  /** Where the content goes, as resolved when the agent asked. */
  recipients: string[];
  /**
   * Provenance of each recipient, recomputed now: `customer` (the email of that customer), `sender`
   * (only the sender of a received email: anyone can plant it) or `unknown` (no longer known).
   * `changed`: that customer's contact was created or changed by an agent in the last 7 days.
   */
  recipientInfo: { address: string; source: RecipientSource | "unknown"; customerName: string | null; changed: boolean }[];
  /** Some recipient is known only as the sender of a received email. */
  senderWarning: boolean;
  /** The customer's email or phone was changed by an agent in the last 7 days. */
  contactWarning: boolean;
  /** What would be sent, as label/value rows. */
  preview: { label: string; value: string }[];
  expiresAt: Date;
};

function previewOf(a: ActionRow, locale: Locale): ActionView["preview"] {
  const t = tFor(messages, locale);
  const labels = tFor(labelMessages, locale);
  const action = t("preview.action");
  if (a.kind === "quote.send") {
    const p = a.payload as QuotePayload;
    return [
      { label: t("preview.amount"), value: formatEuro(p.amountCents, locale) },
      { label: t("preview.description"), value: p.description },
      { label: t("preview.pdf"), value: p.attachPdf ? t("preview.yes") : t("preview.no") },
      { label: action, value: t("preview.quoteAction") },
    ];
  }
  if (a.kind === "receipt.send") return [{ label: action, value: t("preview.receiptAction") }];
  if (a.kind === "status.notify") {
    const p = a.payload as StatusPayload;
    return [
      { label: t("preview.status"), value: `${labels(`status.${p.expectedFrom}`)} → ${labels(`status.${p.to}`)}` },
      { label: action, value: t("preview.statusAction") },
    ];
  }
  const p = a.payload as SharePayload;
  return [
    { label: t("preview.title"), value: p.title },
    ...(p.message ? [{ label: t("preview.message"), value: p.message }] : []),
    { label: t("preview.files"), value: p.paths.join(", ") },
    { label: t("preview.storage"), value: labels(`storage.${p.storage}`) },
    { label: t("preview.expiry"), value: formatDateTime(new Date(p.expiresAt), locale) },
    { label: action, value: t("preview.shareAction") },
  ];
}

/** The views of some requests, with the project, customer and key names loaded in three queries. */
export function describeActions(db: Db, rows: ActionRow[], now: Date, locale: Locale = "it"): ActionView[] {
  const jobIds = rows.filter((r) => r.targetType === "job").map((r) => r.targetId);
  const jobs = new Map(
    (jobIds.length ? db.select({ id: job.id, code: job.code, title: job.title, customerId: job.customerId }).from(job).where(inArray(job.id, jobIds)).all() : []).map((j) => [j.id, j]),
  );
  const customerIds = new Set<string>();
  for (const r of rows) {
    const jc = jobs.get(r.targetId)?.customerId;
    if (r.targetType === "job" && jc) customerIds.add(jc);
    if (r.kind === "share.create" && (r.payload as SharePayload).customerId) customerIds.add((r.payload as SharePayload).customerId!);
  }
  const customers = new Map(
    (customerIds.size
      ? db
          .select({ id: customer.id, name: customer.name, companyName: customer.companyName, kind: customer.kind, email: customer.email, phone: customer.phone, changedAt: customer.contactChangedByServiceAt })
          .from(customer)
          .where(inArray(customer.id, [...customerIds]))
          .all()
      : []
    ).map((c) => [c.id, c]),
  );
  const keys = new Map(
    (rows.length ? db.select({ id: apiKey.id, name: apiKey.name }).from(apiKey).where(inArray(apiKey.id, [...new Set(rows.map((r) => r.apiKeyId))])).all() : []).map((k) => [k.id, k.name]),
  );
  const since = now.getTime() - CONTACT_WARNING_MS;
  // a share goes to addresses: the customers who own them count too
  const shareEmails = [...new Set(rows.filter((r) => r.kind === "share.create").flatMap((r) => r.recipients))];
  const changedOwners = new Set(
    (shareEmails.length
      ? db
          .select({ email: customer.email, changedAt: customer.contactChangedByServiceAt })
          .from(customer)
          .where(inArray(sql`lower(${customer.email})`, shareEmails))
          .all()
      : []
    )
      .filter((c) => c.email && c.changedAt && c.changedAt.getTime() > since)
      .map((c) => c.email!.toLowerCase()),
  );

  const infoCache = new Map<string, ActionView["recipientInfo"]>();
  const info = (a: ActionRow): ActionView["recipientInfo"] => {
    let v = infoCache.get(a.id);
    if (!v) {
      v = a.kind !== "share.create"
        ? []
        : a.recipients.map((address) => {
            const s = recipientSource(db, address);
            return { address, source: s?.source ?? "unknown", customerName: s?.customerName ?? null, changed: changedOwners.has(address) };
          });
      infoCache.set(a.id, v);
    }
    return v;
  };

  return rows.map((a) => {
    const j = a.targetType === "job" ? jobs.get(a.targetId) : undefined;
    const cid = j?.customerId ?? (a.kind === "share.create" ? (a.payload as SharePayload).customerId : null);
    const c = cid ? customers.get(cid) : undefined;
    return {
      id: a.id,
      kind: a.kind,
      kindLabel: kindLabel(a.kind, locale),
      status: a.status,
      createdAt: a.createdAt,
      decidedAt: a.decidedAt,
      error: a.error && localizeStoredError(a.error, locale),
      result: a.result as ActionView["result"],
      keyName: keys.get(a.apiKeyId) ?? tFor(messages, locale)("card.deletedKey"),
      job: j ? { id: j.id, code: j.code, title: j.title } : null,
      customer: c ? { id: c.id, name: c.kind === "azienda" && c.companyName ? c.companyName : c.name, email: c.email, phone: c.phone } : null,
      recipients: a.recipients,
      recipientInfo: info(a),
      senderWarning: info(a).some((r) => r.source !== "customer"),
      // what the agent saw when it asked, or what the customer's contact is right now
      contactWarning:
        a.contactChangedWarning || (!!c?.changedAt && c.changedAt.getTime() > since) || (a.kind === "share.create" && a.recipients.some((r) => changedOwners.has(r))),
      preview: previewOf(a, locale),
      expiresAt: new Date(a.createdAt.getTime() + ACTION_EXPIRY_MS),
    };
  });
}

/** One request, used by the detail page. */
export function describeAction(db: Db, row: ActionRow, now: Date, locale: Locale = "it"): ActionView {
  return describeActions(db, [row], now, locale)[0];
}
