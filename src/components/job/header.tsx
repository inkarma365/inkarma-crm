import { CalendarClock, ChevronLeft, Globe, Mail, Phone } from "lucide-react";
import Link from "next/link";
import { categoriesText } from "@/domain/categories";
import { isTerminal } from "@/domain/status";
import { daysSince } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { JobPageData } from "@/server/job-page";
import { getFormat, getT, getUiLocale } from "@/i18n/server";
import jobsDetail from "@/i18n/messages/jobs-detail";
import jobsList from "@/i18n/messages/jobs-list";
import labels from "@/i18n/messages/labels";
import { CategoryChips } from "./category-chips";
import { CustomerEditDialog } from "@/components/customer/customer-edit-dialog";
import { formatDeadline, isOverdue } from "./deadline";
import { StatusBadge, UrgencyBadge } from "./status-badge";
import { StatusActions } from "./status-menu";

/**
 * Project page header: code, title, categories and services, status/urgency, deadline, domain, customer
 * contacts, status actions.
 */
export async function JobHeader({ data }: { data: JobPageData }) {
  const t = await getT(jobsDetail);
  const tu = await getT(jobsList);
  const tl = await getT(labels);
  const format = await getFormat();
  const locale = await getUiLocale();
  const { job, customer, emailEnabled } = data;
  const days = daysSince(job.statusChangedAt);
  const stale = days >= data.staleDays && !isTerminal(job.status);
  const late = isOverdue(job.deadline, job.status);
  const services = categoriesText(job.services);
  return (
    <section aria-label={t("header.aria")} className="mb-6 space-y-4">
      <Link
        href="/progetti"
        className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:min-h-0"
      >
        <ChevronLeft className="size-4" aria-hidden />
        {tu("title")}
      </Link>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <span data-testid="job-code" className="font-mono font-semibold text-foreground">{job.code}</span>
            <CategoryChips categories={job.categories} max={4} />
            {services && <span>· {services}</span>}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="text-2xl font-semibold tracking-tight break-words">{job.title}</h1>
            <StatusBadge status={job.status} data-testid="job-status" labelText={tl(`status.${job.status}`)} />
            <UrgencyBadge urgency={job.urgency} hideStandard labelText={tu(`urgency.${job.urgency}`)} />
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <Link
              href={`/clienti/${customer.id}`}
              className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline md:min-h-0"
            >
              {customer.kind === "azienda" && customer.companyName ? `${customer.companyName} · ${customer.name}` : customer.name}
            </Link>
            {customer.phone && (
              <a href={`tel:${customer.phone.replace(/[^\d+]/g, "")}`} className="inline-flex min-h-11 items-center gap-1 text-muted-foreground hover:text-foreground md:min-h-0">
                <Phone className="size-3.5" aria-hidden />
                {customer.phone}
              </a>
            )}
            {customer.email && (
              <a href={`mailto:${customer.email}`} className="inline-flex min-h-11 min-w-0 items-center gap-1 text-muted-foreground hover:text-foreground md:min-h-0">
                <Mail className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{customer.email}</span>
              </a>
            )}
            <CustomerEditDialog customer={customer} compact />
          </div>
          {(job.deadline || job.domain) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {job.deadline && (
                <span
                  data-testid="job-deadline"
                  className={cn("inline-flex items-center gap-1", late ? "font-medium text-destructive" : "text-muted-foreground")}
                >
                  <CalendarClock className="size-3.5" aria-hidden />
                  {t("header.deadline", { date: formatDeadline(job.deadline, new Date(), locale) })}
                  {late && t("header.late")}
                </span>
              )}
              {job.domain && (
                <Link
                  href={`/domini/${job.domain.id}`}
                  className="inline-flex min-h-11 items-center gap-1 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline md:min-h-0"
                >
                  <Globe className="size-3.5" aria-hidden />
                  {job.domain.name}
                </Link>
              )}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {t("header.opened", { date: format.date(job.createdAt) })}
            {data.createdBy && t("header.createdBy", { by: data.createdBy })} ·{" "}
            <span className={stale ? "font-medium text-amber-700 dark:text-amber-400" : undefined}>
              {days === 0 ? t("header.changedToday") : t.plural("header.stillSince", days)}
            </span>
          </p>
        </div>
        <StatusActions
          jobId={job.id}
          status={job.status}
          emailEnabled={emailEnabled}
          customerEmail={customer.email}
          quote={data.quote}
          attachPdfByDefault={data.attachPdfByDefault}
          vatRate={data.vatRate}
        />
      </div>
    </section>
  );
}
