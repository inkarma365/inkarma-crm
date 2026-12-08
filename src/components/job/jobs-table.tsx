import { Eye, EyeOff, Inbox } from "lucide-react";
import Link from "next/link";
import { categoriesText } from "@/domain/categories";
import { projectHref } from "@/domain/paths";
import { isTerminal } from "@/domain/status";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { daysSince, initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { getFormat, getT, getUiLocale } from "@/i18n/server";
import jobsList from "@/i18n/messages/jobs-list";
import labels from "@/i18n/messages/labels";
import type { JobListRow } from "@/server/job-list";
import { CategoryChips } from "./category-chips";
import { formatDeadlineShort, isOverdue } from "./deadline";
import { StatusBadge, UrgencyBadge } from "./status-badge";

type Translate = Awaited<ReturnType<typeof getT<typeof jobsList.it>>>;
type Labels = Awaited<ReturnType<typeof getT<typeof labels.it>>>;
type Format = Awaited<ReturnType<typeof getFormat>>;

/** proposta_inviata rows: an eye when the customer opened the quote link, a crossed one when not yet. */
function QuoteSeen({ row, t, format }: { row: JobListRow; t: Translate; format: Format }) {
  if (row.quoteOpenedAt === undefined) return null;
  const label = row.quoteOpenedAt
    ? t("table.quoteOpened", { when: format.dateTime(row.quoteOpenedAt) })
    : t("table.quoteNotOpened");
  const Icon = row.quoteOpenedAt ? Eye : EyeOff;
  return (
    <span title={label} data-testid="quote-seen" data-opened={row.quoteOpenedAt ? "true" : "false"}>
      <Icon className={cn("size-4", row.quoteOpenedAt ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")} aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

function Assignees({ list }: { list: JobListRow["assignees"] }) {
  if (list.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex -space-x-1.5" title={list.map((a) => a.name).join(", ")}>
      <span className="sr-only">{list.map((a) => a.name).join(", ")}</span>
      {list.map((a) => (
        <span
          key={a.id}
          aria-hidden
          className="flex size-7 items-center justify-center rounded-full bg-brand/15 text-[11px] font-semibold ring-2 ring-background"
        >
          {initials(a.name)}
        </span>
      ))}
    </span>
  );
}

function Updated({ at, staleDays, closed, now, t }: { at: Date; staleDays: number; closed: boolean; now: Date; t: Translate }) {
  const d = daysSince(at, now);
  const stale = !closed && d >= staleDays;
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
      <span className="tabular-nums text-muted-foreground">{d === 0 ? t("table.today") : t("table.daysAgo", { days: d })}</span>
      {stale && (
        <span className="inline-flex h-5 items-center rounded-full bg-amber-500/15 px-2 text-xs font-medium whitespace-nowrap text-amber-800 dark:text-amber-300">
          {t.plural("table.stale", d)}
        </span>
      )}
    </span>
  );
}

function Deadline({ row, now, t, locale }: { row: JobListRow; now: Date; t: Translate; locale: Awaited<ReturnType<typeof getUiLocale>> }) {
  if (!row.deadline) return <span className="text-muted-foreground">—</span>;
  const late = isOverdue(row.deadline, row.status, now);
  return (
    <span className={cn("tabular-nums", late ? "font-semibold text-destructive" : "text-muted-foreground")}>
      {formatDeadlineShort(row.deadline, now, locale)}
      {late && <span className="sr-only"> {t("table.late")}</span>}
    </span>
  );
}

/** Services as a muted subtitle (the categories are chips). */
const servicesOf = (r: JobListRow) => categoriesText(r.services);

/**
 * Project list: a table from md up, stacked cards on phones. Rows link to the project page.
 * Under each title: category chips (at most 2 then "+N") and the services as a muted subtitle.
 */
export async function JobsTable({
  rows,
  staleDays,
  showCustomer = true,
  empty,
}: {
  rows: JobListRow[];
  staleDays: number;
  showCustomer?: boolean;
  empty?: string;
}) {
  const t = await getT(jobsList);
  const tl: Labels = await getT(labels);
  const format = await getFormat();
  const locale = await getUiLocale();
  const now = new Date();
  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Inbox className="size-6" aria-hidden />
        </span>
        <p className="text-sm text-muted-foreground">{empty ?? t("table.empty")}</p>
      </div>
    );
  }
  const urgencyText = (urgency: JobListRow["urgency"]) => t(`urgency.${urgency}`);
  return (
    <>
      {/* phones */}
      <ul className="divide-y rounded-lg border md:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={projectHref(r.id)} className="block space-y-1.5 px-3 py-3 active:bg-muted/60">
              <span className="flex items-center gap-2">
                <span className="font-mono text-sm font-semibold">{r.code}</span>
                <UrgencyBadge urgency={r.urgency} hideStandard labelText={urgencyText(r.urgency)} />
                <span className="ml-auto text-xs">
                  <Updated at={r.statusChangedAt} staleDays={staleDays} closed={isTerminal(r.status)} now={now} t={t} />
                </span>
              </span>
              <span className="block truncate text-sm font-medium">{r.title}</span>
              {showCustomer && <span className="block truncate text-sm text-muted-foreground">{r.customerName}</span>}
              {r.categories.length > 0 && <CategoryChips categories={r.categories} className="flex" />}
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-sm text-muted-foreground">
                  {[servicesOf(r), r.deadline && t("table.dueShort", { date: formatDeadlineShort(r.deadline, now, locale) })]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="flex items-center gap-1.5">
                  <QuoteSeen row={r} t={t} format={format} />
                  <StatusBadge status={r.status} labelText={tl(`status.${r.status}`)} />
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>

      {/* tablets and desktop */}
      <div className="hidden overflow-hidden rounded-lg border md:block">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead>{t("table.code")}</TableHead>
              <TableHead>{t("table.project")}</TableHead>
              {showCustomer && <TableHead>{t("table.customer")}</TableHead>}
              <TableHead>{t("table.status")}</TableHead>
              <TableHead>{t("table.due")}</TableHead>
              <TableHead>{t("table.assignees")}</TableHead>
              <TableHead className="text-right" title={t("table.updatedHint")}>
                {t("table.updated")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className="relative">
                <TableCell>
                  <Link
                    href={projectHref(r.id)}
                    className="inline-flex items-center gap-2 font-mono font-semibold underline-offset-4 after:absolute after:inset-0 hover:underline"
                  >
                        {r.code}
                  </Link>
                </TableCell>
                <TableCell className="max-w-64">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium">{r.title}</span>
                    <UrgencyBadge urgency={r.urgency} hideStandard labelText={urgencyText(r.urgency)} />
                  </span>
                  {r.categories.length > 0 && <CategoryChips categories={r.categories} className="mt-1 flex" />}
                  {servicesOf(r) && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{servicesOf(r)}</span>}
                </TableCell>
                {showCustomer && <TableCell className="max-w-56 truncate">{r.customerName}</TableCell>}
                <TableCell>
                  <span className="flex items-center gap-1.5">
                    <StatusBadge status={r.status} labelText={tl(`status.${r.status}`)} />
                    <QuoteSeen row={r} t={t} format={format} />
                  </span>
                </TableCell>
                <TableCell>
                  <Deadline row={r} now={now} t={t} locale={locale} />
                </TableCell>
                <TableCell>
                  <Assignees list={r.assignees} />
                </TableCell>
                <TableCell className="text-right">
                  <Updated at={r.statusChangedAt} staleDays={staleDays} closed={isTerminal(r.status)} now={now} t={t} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
