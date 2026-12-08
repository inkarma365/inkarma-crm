import { eq } from "drizzle-orm";
import { ChevronLeft, Mail, Phone } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AddressSummary } from "@/components/address/address-summary";
import { ContactChangedNotice } from "@/components/customer/contact-changed-notice";
import { CustomerDocumentsCard } from "@/components/customer/documents-card";
import { CustomerDomainsCard } from "@/components/customer/domains-card";
import { CustomerEditDialog } from "@/components/customer/customer-edit-dialog";
import { CustomerEmailsCard } from "@/components/customer/emails-card";
import { CustomerRemindersCard } from "@/components/customer/reminders-card";
import { CustomerServicesCard } from "@/components/customer/services-card";
import { CustomerTicketsCard } from "@/components/customer/tickets-card";
import { JobsTable } from "@/components/job/jobs-table";
import { Card, CardContent } from "@/components/ui/card";
import { getDb } from "@/db/client";
import { customer } from "@/db/schema";
import { isTerminal } from "@/domain/status";
import { getFormat, getLocale, getT } from "@/i18n/server";
import customersAddress from "@/i18n/messages/customers-address";
import customersPages from "@/i18n/messages/customers-pages";
import { requireUser } from "@/lib/session";
import { listJobs } from "@/server/job-list";
import { getSettings } from "@/server/settings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(customersPages);
  return { title: t("detail.metaTitle") };
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[9rem_1fr] sm:gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words whitespace-pre-wrap">{children}</dd>
    </div>
  );
}

/** Customer card: contact data and every project in both work lines. */
export default async function ClientePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const t = await getT(customersPages);
  const tAddress = await getT(customersAddress);
  const fmt = await getFormat();
  const { id } = await params;
  const db = getDb();
  const c = db.select().from(customer).where(eq(customer.id, id)).get();
  if (!c) notFound();
  const jobs = listJobs(db, { customerId: id, status: "tutte", locale: await getLocale() });
  const { staleDays } = getSettings(db);
  const company = c.kind === "azienda" && c.companyName;
  const open = jobs.filter((j) => !isTerminal(j.status)).length;

  return (
    <>
      <Link
        href="/clienti"
        className="-ml-1 mb-3 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:min-h-0"
      >
        <ChevronLeft className="size-4" aria-hidden />
        {t("detail.back")}
      </Link>
      <div className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight break-words">{company ? c.companyName : c.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {company ? t("detail.companyContact", { name: c.name }) : t("detail.private")} · {t("detail.since", { date: fmt.date(c.createdAt) })}
            </p>
          </div>
          <CustomerEditDialog customer={c} />
        </div>
        {c.contactChangedByServiceAt && <ContactChangedNotice customerId={c.id} />}
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {c.phone && (
            <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} className="inline-flex min-h-11 items-center gap-1.5 underline-offset-4 hover:underline md:min-h-0">
              <Phone className="size-4 text-muted-foreground" aria-hidden />
              {c.phone}
            </a>
          )}
          {c.email && (
            <a href={`mailto:${c.email}`} className="inline-flex min-h-11 min-w-0 items-center gap-1.5 underline-offset-4 hover:underline md:min-h-0">
              <Mail className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{c.email}</span>
            </a>
          )}
        </div>
      </div>

      <Card className="mb-6">
        <CardContent>
          <dl className="space-y-2 text-sm">
            <Row label={t("detail.address")}>
              <AddressSummary parts={c.addressParts} legacyText={c.address} empty={t("detail.noAddress")} t={tAddress} />
            </Row>
            {c.taxCode && <Row label={company ? t("detail.taxCodeCompany") : t("detail.taxCodePrivate")}>{c.taxCode}</Row>}
            <Row label={t("detail.privacy")}>
              {c.privacyAcceptedAt ? (
                t("detail.consentOn", { date: fmt.date(c.privacyAcceptedAt) })
              ) : (
                <span className="text-muted-foreground">{t("detail.consentMissing")}</span>
              )}
            </Row>
            {c.notes && <Row label={t("detail.notes")}>{c.notes}</Row>}
          </dl>
        </CardContent>
      </Card>

      {/* each card is a server component owned by one module (docs/domini-servizi/DESIGN.md) */}
      <CustomerDomainsCard customerId={c.id} />
      <CustomerServicesCard customerId={c.id} />
      <CustomerRemindersCard customerId={c.id} />
      {user.role === "admin" && <CustomerEmailsCard customerId={c.id} />}
      <CustomerDocumentsCard customerId={c.id} />
      <CustomerTicketsCard customerId={c.id} />

      <h2 className="mb-3 font-semibold">
        {t("detail.jobs")} <span className="font-normal text-muted-foreground">· {jobs.length}{open > 0 && t.plural("detail.openCount", open)}</span>
      </h2>
      <JobsTable rows={jobs} staleDays={staleDays} showCustomer={false} empty={t("detail.noJobs")} />
    </>
  );
}
