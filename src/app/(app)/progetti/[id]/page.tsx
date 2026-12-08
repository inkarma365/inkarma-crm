import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { JobEventsList, JobEventsProvider } from "@/components/calendar/job-events";
import { AssigneesCard } from "@/components/job/assignees-card";
import { DocumentsCard, PrintPrompt } from "@/components/job/documents";
import { EditJobDialog } from "@/components/job/edit-job-dialog";
import { formatDeadline } from "@/components/job/deadline";
import { JobHeader } from "@/components/job/header";
import { LinkedJobs } from "@/components/job/linked-jobs";
import { NoteComposer } from "@/components/job/notes";
import { PhotosCard } from "@/components/job/photos";
import { QuoteCard } from "@/components/job/quote-card";
import { SignatureCard } from "@/components/job/signature-card";
import { TasksCard } from "@/components/job/tasks-card";
import { Timeline } from "@/components/job/timeline";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db/client";
import { categoriesText } from "@/domain/categories";
import { URGENCY_OPTIONS } from "@/domain/intake";
import { romeDateKey } from "@/domain/rome-time";
import { isTerminal } from "@/domain/status";
import { requireUser } from "@/lib/session";
import jobsList from "@/i18n/messages/jobs-list";
import { listCategories } from "@/server/categories";
import { getDeps } from "@/server/deps";
import { customerDomainOptions } from "@/server/intake";
import { assignableUsers, linkCandidates, loadEditableJob } from "@/server/job-edit";
import { loadJobPage, type JobPageData } from "@/server/job-page";
import { getT, getUiLocale } from "@/i18n/server";
import jobsDetail from "@/i18n/messages/jobs-detail";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(jobsDetail);
  return { title: t("page.meta") };
}

/** A card with an h2. `regionId`: also a landmark region named by the title. */
function Section({ title, children, action, regionId }: { title: string; children: ReactNode; action?: ReactNode; regionId?: string }) {
  return (
    <Card {...(regionId ? { role: "region", "aria-labelledby": regionId } : {})}>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="font-semibold">
          <h2 id={regionId}>{title}</h2>
        </CardTitle>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[11rem_1fr] sm:gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words whitespace-pre-wrap">{children}</dd>
    </div>
  );
}

async function BriefCard({ data }: { data: JobPageData }) {
  const { job } = data;
  const t = await getT(jobsDetail);
  const tu = await getT(jobsList);
  const locale = await getUiLocale();
  const categories = categoriesText(job.categories);
  const services = categoriesText(job.services);
  return (
    <div className="space-y-3 text-sm">
      <p className="break-words whitespace-pre-wrap">{job.description}</p>
      <dl className="space-y-3 border-t pt-3">
        {categories && <Row label={t("brief.categories")}>{categories}</Row>}
        {services && <Row label={t("brief.services")}>{services}</Row>}
        <Row label={t("brief.urgency")}>{URGENCY_OPTIONS.some((o) => o.key === job.urgency) ? tu(`urgency.${job.urgency}`) : job.urgency}</Row>
        <Row label={t("brief.deadline")}>
          {job.deadline ? formatDeadline(job.deadline, new Date(), locale) : <span className="text-muted-foreground">{t("brief.notSet")}</span>}
        </Row>
      </dl>
    </div>
  );
}

/**
 * Project page. `?stampa=1` (intake "Crea e stampa") shows the print banner; `?firma=1` (intake
 * "Crea e firma") opens the on-screen signature dialog. The parameters are then removed from
 * the URL.
 */
export default async function ProgettoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const t = await getT(jobsDetail);
  const { id } = await params;
  const { stampa, firma } = await searchParams;
  const data = loadJobPage(getDb(), id, getDeps().baseUrl, new Date(), await getUiLocale());
  if (!data) notFound();
  const { job } = data;
  // "Modifica progetto" and "Assegnatari", read-only once the project is closed
  const db = getDb();
  const closed = isTerminal(job.status);
  const editable = closed ? null : loadEditableJob(db, job.id);

  return (
    <JobEventsProvider
      job={{ id: job.id, code: job.code }}
      assigneeIds={data.assignees.map((a) => a.id)}
      users={data.users}
      meId={me.id}
    >
      <JobHeader data={data} />
      <PrintPrompt jobId={job.id} code={job.code} open={stampa === "1"} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="min-w-0 space-y-4">
          <Section
            title={t("page.brief")}
            action={
              editable && (
                <EditJobDialog job={editable} candidates={linkCandidates(db, job.id)} domains={customerDomainOptions(db, job.customerId)}
                  catalog={listCategories(db, { includeArchived: true, locale: await getUiLocale() }).filter((c) => !c.archived || editable.categoryIds.includes(c.id))} />
              )
            }
          >
            <BriefCard data={data} />
          </Section>

          <QuoteCard
            jobId={job.id}
            status={job.status}
            quote={data.quote}
            emailEnabled={data.emailEnabled}
            customerEmail={data.customer.email}
            attachPdfByDefault={data.attachPdfByDefault}
            vatRate={data.vatRate}
          />

          <Card>
            <CardContent>
              <PhotosCard jobId={job.id} code={job.code} photos={data.photos} />
            </CardContent>
          </Card>
          <Section title={t("page.notes")}>
            <div className="space-y-6">
              <NoteComposer jobId={job.id} />
              <Timeline items={data.timeline} />
            </div>
          </Section>
        </div>

        <aside className="min-w-0 space-y-4">
          <Section title={t("page.assignees")}>
            <AssigneesCard jobId={job.id} assignees={data.assignees} users={closed ? [] : assignableUsers(db)} closed={closed} />
          </Section>

          <Section title={t("page.tasks")} regionId="attivita">
            <TasksCard
              jobId={job.id}
              tasks={data.tasks.map((t) => ({
                ...t,
                // author, assignee or admin (the server checks again)
                canAct: me.role === "admin" || t.createdById === me.id || t.assigneeId === me.id,
              }))}
              users={data.users}
              meId={me.id}
              today={romeDateKey(new Date())}
              closed={closed}
            />
          </Section>

          <Section title={t("page.calendar")}>
            <JobEventsList events={data.events} today={romeDateKey(new Date())} closed={closed} />
          </Section>

          <Section title={t("page.sheet")}>
            <div className="space-y-5">
              <DocumentsCard jobId={job.id} customerEmail={data.customer.email} />
              <div className="border-t pt-4">
            <SignatureCard
              jobId={job.id}
              code={job.code}
              signature={data.signature}
              signLink={data.signLink}
              customerName={data.customer.name}
              customerEmail={data.customer.email}
              closed={isTerminal(job.status)}
              autoOpen={firma === "1"}
              updatedAt={job.updatedAt.getTime()}
            />
              </div>
            </div>
          </Section>

          <Section title={t("page.linked")}>
            <LinkedJobs jobId={job.id} linked={data.linked} />
          </Section>
        </aside>
      </div>
    </JobEventsProvider>
  );
}
