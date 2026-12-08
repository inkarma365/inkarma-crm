import { ArrowLeft, Send, Share2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { CopyLinkButton } from "@/components/files/copy-link-button";
import { shareStatus } from "@/components/files/format";
import { ShareKindBadge, ShareStatusBadge } from "@/components/files/share-badges";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import type { Locale } from "@/i18n/locales";
import { getLocale, getT } from "@/i18n/server";
import filesFormat from "@/i18n/messages/files-format";
import filesShares from "@/i18n/messages/files-shares";
import { formatDate, formatDateTime } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { listShares, type ShareListItem } from "@/server/files/shares";
import { cn } from "@/lib/utils";

type Status = "attivi" | "scaduti" | "tutti";

const href = (status: Status, mine: boolean) => {
  const q = new URLSearchParams();
  if (status !== "attivi") q.set("stato", status);
  if (mine) q.set("chi", "mie");
  const s = q.toString();
  return s ? `/file/condivisioni?${s}` : "/file/condivisioni";
};

function Expiry({ s, locale, none }: { s: ShareListItem; locale: Locale; none: string }) {
  return <>{s.expiresAt ? formatDate(s.expiresAt, locale) : none}</>;
}

function Downloads({ s, locale, none, countLabel }: { s: ShareListItem; locale: Locale; none: string; countLabel: (n: number) => string }) {
  if (s.downloadCount === 0) return <span className="text-muted-foreground">{none}</span>;
  return (
    <span>
      {countLabel(s.downloadCount)}
      {s.lastDownloadAt && <span className="text-muted-foreground"> · {formatDateTime(s.lastDownloadAt, locale)}</span>}
    </span>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(filesShares))("meta.list") };
}

/** Every link and transfer: filter active / expired / all, mine or everyone's. */
export default async function CondivisioniPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const t = await getT(filesShares);
  const tf = await getT(filesFormat);
  const locale = await getLocale();
  const sp = await searchParams;
  const status: Status = sp.stato === "scaduti" || sp.stato === "tutti" ? sp.stato : "attivi";
  const mine = sp.chi === "mie";
  const now = new Date();
  const rows = listShares(getDb(), { status, createdById: mine ? user.id : undefined, now });
  const statusTabs: { id: Status; label: string }[] = [
    { id: "attivi", label: t("list.tabActive") },
    { id: "scaduti", label: t("list.tabExpired") },
    { id: "tutti", label: t("list.tabAll") },
  ];
  const countDownloads = (n: number) => tf.plural("count.download", n);

  return (
    <>
      <PageHeader
        title={t("list.title")}
        description={t("list.description")}
        actions={
          <>
            <Button asChild variant="ghost" className="h-11 md:h-9">
              <Link href="/file">
                <ArrowLeft aria-hidden />
                <span className="max-sm:sr-only">{t("list.back")}</span>
              </Link>
            </Button>
            <Button asChild className="h-11 md:h-9">
              <Link href="/file/trasferimento">
                <Send aria-hidden />
                <span className="max-sm:sr-only">{t("list.newTransfer")}</span>
              </Link>
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label={t("list.statusNav")} className="flex gap-1 rounded-lg bg-muted p-1">
          {statusTabs.map((tab) => (
            <Link
              key={tab.id}
              href={href(tab.id, mine)}
              aria-current={status === tab.id ? "page" : undefined}
              className={cn(
                "flex min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:min-h-8",
                status === tab.id ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
        <Link
          href={href(status, !mine)}
          aria-pressed={mine}
          className={cn("flex min-h-11 items-center rounded-md border px-3 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:min-h-8", mine ? "border-primary bg-primary/5 font-medium" : "text-muted-foreground hover:text-foreground")}
        >
          {t("list.mineOnly")}
        </Link>
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Share2 className="size-6" aria-hidden />
          </span>
          <p className="font-medium">{status === "attivi" ? t("list.emptyActive") : status === "scaduti" ? t("list.emptyExpired") : t("list.emptyAll")}</p>
          <p className="max-w-sm text-sm text-muted-foreground">{t("list.emptyText")}</p>
        </div>
      ) : (
        <>
          <ul className="divide-y rounded-lg border md:hidden" aria-label={t("list.mobileAria")}>
            {rows.map((s) => (
              <li key={s.id} className="flex items-start gap-1 pr-1">
                <Link href={`/file/condivisioni/${s.id}`} className="block min-w-0 flex-1 space-y-1 px-3 py-3 active:bg-muted/60">
                  <span className="block truncate font-medium">{s.title}</span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    <ShareStatusBadge status={shareStatus(s, now)} />
                    <ShareKindBadge kind={s.kind} />
                  </span>
                  <span className="block text-sm text-muted-foreground">
                    {t("list.expires")} <Expiry s={s} locale={locale} none={t("list.none")} /> · <Downloads s={s} locale={locale} none={t("list.noDownloads")} countLabel={countDownloads} />
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{[s.createdByName, s.customerName].filter(Boolean).join(" · ")}</span>
                </Link>
                <CopyLinkButton shareId={s.id} iconOnly label={t("list.copyOf", { title: s.title })} variant="ghost" disabled={shareStatus(s, now) !== "attivo"} />
              </li>
            ))}
          </ul>
          <div className="hidden overflow-hidden rounded-lg border md:block">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>{t("list.colTitle")}</TableHead>
                  <TableHead>{t("list.colStatus")}</TableHead>
                  <TableHead>{t("list.colExpiry")}</TableHead>
                  <TableHead>{t("list.colDownload")}</TableHead>
                  <TableHead>{t("list.colRecipients")}</TableHead>
                  <TableHead>{t("list.colCreatedBy")}</TableHead>
                  <TableHead className="w-12">
                    <span className="sr-only">{t("list.colActions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="max-w-64">
                      <Link href={`/file/condivisioni/${s.id}`} className="block truncate font-medium underline-offset-4 hover:underline">
                        {s.title}
                      </Link>
                      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <ShareKindBadge kind={s.kind} />
                        {s.customerName && <span className="truncate">{s.customerName}</span>}
                      </span>
                    </TableCell>
                    <TableCell>
                      <ShareStatusBadge status={shareStatus(s, now)} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Expiry s={s} locale={locale} none={t("list.none")} />
                    </TableCell>
                    <TableCell>
                      <Downloads s={s} locale={locale} none={t("list.noDownloads")} countLabel={countDownloads} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">{s.recipientCount === 0 ? t("list.linkOnly") : tf.plural("count.recipient", s.recipientCount)}</TableCell>
                    <TableCell className="max-w-40 truncate text-muted-foreground">{s.createdByName ?? "—"}</TableCell>
                    <TableCell className="text-right">
                      <CopyLinkButton shareId={s.id} iconOnly label={t("list.copyOf", { title: s.title })} variant="ghost" disabled={shareStatus(s, now) !== "attivo"} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </>
  );
}
