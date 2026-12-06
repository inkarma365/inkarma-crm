import { ChevronLeft, Mail, Phone } from "lucide-react";
import Link from "next/link";
import { WS_DOT } from "@/components/shell/nav-items";
import { WORKSPACES } from "@/domain/catalog";
import { daysSince, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { JobPageData } from "@/server/job-page";
import { CustomerEditDialog } from "@/components/customer/customer-edit-dialog";
import { StatusBadge, UrgencyBadge } from "./status-badge";
import { StatusActions } from "./status-menu";

/**
 * Job page header: code, workspace, status/urgency, customer contacts, status actions.
 */
export function JobHeader({ data }: { data: JobPageData }) {
  const { job, customer, emailEnabled } = data;
  const ws = WORKSPACES[job.workspace];
  const days = daysSince(job.statusChangedAt);
  const stale = days >= data.staleDays && job.status !== "riconsegnato" && job.status !== "annullato";
  return (
    <section aria-label="Intestazione pratica" className="mb-6 space-y-4">
      <Link
        href={`/w/${job.workspace}`}
        className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:min-h-0"
      >
        <ChevronLeft className="size-4" aria-hidden />
        <span className={cn("size-2 rounded-full", WS_DOT[job.workspace])} aria-hidden />
        {ws.label}
      </Link>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="font-mono text-2xl font-semibold tracking-tight">{job.code}</h1>
            <StatusBadge status={job.status} data-testid="job-status" />
            <UrgencyBadge urgency={job.urgency} hideStandard />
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
          <p className="text-xs text-muted-foreground">
            Aperta il {formatDate(job.createdAt)}
            {data.createdBy && ` da ${data.createdBy}`} ·{" "}
            <span className={stale ? "font-medium text-amber-700 dark:text-amber-400" : undefined}>
              {days === 0 ? "stato cambiato oggi" : `stato fermo da ${days} ${days === 1 ? "giorno" : "giorni"}`}
            </span>
          </p>
        </div>
        <StatusActions
          jobId={job.id}
          status={job.status}
          emailEnabled={emailEnabled}
          customerEmail={customer.email}
          clearsSecret={job.hasSecret}
          quote={data.quote}
        />
      </div>
    </section>
  );
}
