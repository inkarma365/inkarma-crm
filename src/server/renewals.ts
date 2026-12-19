import { and, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Db } from "@/db/client";
import { customer, domainName, service, type BillingPeriod, type RenewalItemKind, type ServiceKind } from "@/db/schema";
import { effectiveExpiryKey } from "@/domain/domain-expiry";
import { displayDomainName } from "@/domain/domain-name";
import storedMessages from "@/i18n/messages/server-stored";
import type { Locale } from "@/i18n/locales";
import { tFor } from "@/i18n/translate";
import type { PaymentMethod } from "@/domain/payment";

/**
 * Something a customer must pay to renew: a managed domain (expiry from WHOIS / manual date) or an
 * active service (next renewal date). The single source for the "Rinnovi" page, the customer page
 * and the reminder emails (server/renewal-reminders.ts), so they never disagree.
 */
export type RenewalItem = {
  kind: RenewalItemKind;
  id: string;
  customerId: string;
  /** Company name for companies, else the person's name. */
  customerLabel: string;
  customerEmail: string | null;
  /** "Dominio esempio.it", "Hosting — Piano Pro (esempio.it)". */
  label: string;
  /** Rome day `YYYY-MM-DD`. */
  dueDate: string;
  /** Price of this renewal, cents VAT excluded; null when unknown (domain without price). */
  amountCents: number | null;
  /** Domains renew yearly. */
  period: BillingPeriod;
  serviceKind: ServiceKind | null;
  reminderEnabled: boolean;
  /** An agent (external API) wrote it and no person has confirmed it yet: no reminder email goes out. */
  agentEdited: boolean;
  /** An agent changed the customer's email or phone and no person has confirmed it: the reminder would go to an unchecked address. */
  contactChanged: boolean;
  autoRenew: boolean;
  /** Services only: own notice days (null = the global settings). */
  reminderDays: number[] | null;
  paymentMethod: PaymentMethod | null;
  /** Add-on services: the main service. */
  parentServiceId: string | null;
  parentDescription: string | null;
};

export type RenewalFilter = {
  /** Inclusive bounds on `dueDate` (day keys); omit for no bound. */
  fromKey?: string;
  toKey?: string;
  customerId?: string;
  /** Language of the built labels, for the operator UI. Emails to customers keep the Italian default. */
  locale?: Locale;
};

const customerLabel = (c: { kind: string; name: string; companyName: string | null }) =>
  c.kind === "azienda" && c.companyName ? c.companyName : c.name;

/** Managed domains of a customer with a known expiry and active (not cancelled) services, by due date then label. */
export function listRenewals(db: Db, f: RenewalFilter = {}): RenewalItem[] {
  const out: RenewalItem[] = [];
  const inRange = (k: string) => (!f.fromKey || k >= f.fromKey) && (!f.toKey || k <= f.toKey);

  // inner join: a domain without customer is nobody's renewal (no row, no reminder, nothing to collect)
  const domains = db
    .select({ d: domainName, c: customer })
    .from(domainName)
    .innerJoin(customer, eq(customer.id, domainName.customerId))
    .where(and(eq(domainName.managedByUs, true), f.customerId ? eq(domainName.customerId, f.customerId) : undefined))
    .all();
  for (const { d, c } of domains) {
    const due = effectiveExpiryKey(d);
    if (!due || !inRange(due)) continue;
    out.push({
      kind: "dominio",
      id: d.id,
      customerId: c.id,
      customerLabel: customerLabel(c),
      customerEmail: c.email,
      label: tFor(storedMessages, f.locale ?? "it")("renewal.domain", { name: displayDomainName(d.name) }),
      dueDate: due,
      amountCents: d.renewalPriceCents,
      period: "annuale",
      serviceKind: null,
      reminderEnabled: d.reminderEnabled,
      agentEdited: d.agentEditedAt !== null,
      contactChanged: c.contactChangedByServiceAt !== null,
      autoRenew: true,
      reminderDays: null,
      paymentMethod: null,
      parentServiceId: null,
      parentDescription: null,
    });
  }

  const parent = alias(service, "parent");
  const services = db
    .select({ s: service, c: customer, domain: domainName.name, parent: parent.description })
    .from(service)
    .innerJoin(customer, eq(customer.id, service.customerId))
    .leftJoin(domainName, eq(domainName.id, service.domainId))
    .leftJoin(parent, eq(parent.id, service.parentServiceId))
    .where(and(isNull(service.cancelledAt), f.customerId ? eq(service.customerId, f.customerId) : undefined))
    .all();
  for (const { s, c, domain, parent: parentDescription } of services) {
    if (!inRange(s.nextRenewalAt)) continue;
    out.push({
      kind: "servizio",
      id: s.id,
      customerId: c.id,
      customerLabel: customerLabel(c),
      customerEmail: c.email,
      label: domain ? `${s.description} (${displayDomainName(domain)})` : s.description,
      dueDate: s.nextRenewalAt,
      amountCents: s.priceCents,
      period: s.period,
      serviceKind: s.kind,
      reminderEnabled: s.reminderEnabled,
      agentEdited: s.agentEditedAt !== null,
      contactChanged: c.contactChangedByServiceAt !== null,
      autoRenew: s.autoRenew,
      reminderDays: s.reminderDays,
      paymentMethod: s.paymentMethod,
      parentServiceId: s.parentServiceId,
      parentDescription,
    });
  }

  return out.sort((a, b) => (a.dueDate === b.dueDate ? a.label.localeCompare(b.label, "it") : a.dueDate < b.dueDate ? -1 : 1));
}
