import { ArrowLeft, FolderOpen, Lock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { describeUserAgent, shareStatus } from "@/components/files/format";
import { baseName, browserHref, parentPath } from "@/components/files/paths";
import { ResendButton, ShareActions } from "@/components/files/share-actions";
import { ShareKindBadge, ShareStatusBadge } from "@/components/files/share-badges";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import type { Locale } from "@/i18n/locales";
import { getLocale, getT } from "@/i18n/server";
import filesFormat from "@/i18n/messages/files-format";
import filesShares from "@/i18n/messages/files-shares";
import servicesExtra from "@/i18n/messages/services-extra";
import labels from "@/i18n/messages/labels";
import { formatDate, formatDateTime } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { getShareDetail } from "@/server/files/shares";
import { localizeStoredError } from "@/server/stored-errors";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(filesShares))("meta.detail") };
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words">{children}</dd>
    </div>
  );
}

function Section({ title, children, count }: { title: string; children: React.ReactNode; count?: string }) {
  return (
    <section className="mt-8" aria-labelledby={`s-${title}`}>
      <h2 id={`s-${title}`} className="mb-2 flex items-baseline gap-2 text-base font-semibold">
        {title}
        {count && <span className="text-sm font-normal text-muted-foreground">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

/** One share: what is shared, who got it, who downloaded and when. */
export default async function ShareDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const t = await getT(filesShares);
  const tx = await getT(servicesExtra);
  const tf = await getT(filesFormat);
  const tl = await getT(labels);
  const locale: Locale = await getLocale();
  const { id } = await params;
  const now = new Date();
  const d = getShareDetail(getDb(), id.slice(0, 100), now);
  if (!d) notFound();
  const { share, recipients, downloads } = d;
  const status = shareStatus(share, now);
  const usable = status === "attivo";
  const kindLabel = share.kind === "link" ? tf("kind.link") : tf("kind.transfer");
  const emailStatus = {
    in_invio: { label: t("emailStatus.sending"), variant: "secondary" },
    inviata: { label: t("emailStatus.sent"), variant: "secondary" },
    errore: { label: t("emailStatus.error"), variant: "destructive" },
  } as const;

  return (
    <>
      <PageHeader
        title={share.title}
        description={d.createdByName ? t("detail.createdBy", { kind: kindLabel, date: formatDateTime(share.createdAt, locale), name: d.createdByName }) : t("detail.createdOn", { kind: kindLabel, date: formatDateTime(share.createdAt, locale) })}
        actions={
          <Button asChild variant="ghost" className="h-11 md:h-9">
            <Link href="/file/condivisioni">
              <ArrowLeft aria-hidden />
              <span className="max-sm:sr-only">{t("detail.allShares")}</span>
            </Link>
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ShareStatusBadge status={status} />
        <ShareKindBadge kind={share.kind} />
        {share.proposedByActionId && (
          <Badge variant="outline" className="font-normal">
            {tx("agent.proposed")}
          </Badge>
        )}
        {share.passwordHash && (
          <Badge variant="outline" className="font-normal">
            <Lock aria-hidden /> {t("detail.withPassword")}
          </Badge>
        )}
      </div>

      <ShareActions shareId={share.id} title={share.title} status={status} kind={share.kind} deletesFiles={share.deleteFilesOnExpiry} />

      <dl className="mt-6 grid gap-4 rounded-lg border p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t("detail.fact.expiry")}>{share.expiresAt ? formatDateTime(share.expiresAt, locale) : t("detail.none")}</Fact>
        <Fact label={t("detail.fact.download")}>
          {share.downloadCount === 0 ? t("detail.noneDownloaded") : tf.plural("count.download", share.downloadCount)}
          {share.lastDownloadAt && <span className="block text-xs text-muted-foreground">{t("detail.lastDownload", { date: formatDateTime(share.lastDownloadAt, locale) })}</span>}
        </Fact>
        <Fact label={t("detail.fact.storage")}>{tl(share.storage === "hetzner" ? "storage.hetzner" : "storage.locale")}</Fact>
        <Fact label={t("detail.fact.customer")}>
          {d.customer ? (
            <Link href={`/clienti/${d.customer.id}`} className="underline underline-offset-4">
              {d.customer.name}
            </Link>
          ) : (
            "—"
          )}
        </Fact>
        <Fact label={t("detail.fact.notify")}>{share.notifyOnDownload ? t("detail.yes") : t("detail.no")}</Fact>
        {share.kind === "trasferimento" && (
          <Fact label={t("detail.fact.filesAtExpiry")}>{share.filesDeletedAt ? t("detail.deletedOn", { date: formatDate(share.filesDeletedAt, locale) }) : share.deleteFilesOnExpiry ? t("detail.willBeDeleted") : t("detail.stayInArchive")}</Fact>
        )}
        {share.message && (
          <div className="sm:col-span-2 lg:col-span-4">
            <Fact label={t("detail.fact.message")}>
              <span className="whitespace-pre-wrap">{share.message}</span>
            </Fact>
          </div>
        )}
      </dl>

      <Section title={t("detail.sharedTitle")} count={tf.plural("count.item", share.paths.length)}>
        {share.filesDeletedAt ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{t("detail.filesGone")}</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {share.paths.map((p) => (
              <li key={p} className="flex items-center gap-2 py-1 pl-3">
                <span className="min-w-0 flex-1 truncate text-sm" title={p}>
                  {share.kind === "trasferimento" && share.paths.length === 1 ? p : baseName(p)}
                </span>
                <Button asChild variant="ghost" size="sm" className="h-11 md:h-8">
                  <Link href={browserHref(share.storage, parentPath(p))} aria-label={t("detail.openFolderOf", { name: baseName(p) })}>
                    <FolderOpen aria-hidden />
                    <span className="max-sm:sr-only">{t("detail.openInFiles")}</span>
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t("detail.recipientsTitle")} count={recipients.length > 0 ? tf.plural("count.recipient", recipients.length) : undefined}>
        {recipients.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{t("detail.noEmailSent")}</p>
        ) : (
          <>
            <ul className="divide-y rounded-lg border md:hidden">
              {recipients.map((r) => (
                <li key={r.id} className="flex items-center gap-1 py-1 pr-1 pl-3">
                  <div className="min-w-0 flex-1 py-1">
                    <p className="truncate text-sm font-medium">{r.email}</p>
                    <p className="text-xs text-muted-foreground">
                      {emailStatus[r.emailStatus].label} · {r.firstDownloadAt ? t("detail.downloadedOn", { date: formatDateTime(r.firstDownloadAt, locale) }) : t("detail.notDownloadedYet")}
                    </p>
                    {r.emailError && <p className="text-xs text-destructive">{localizeStoredError(r.emailError, locale)}</p>}
                  </div>
                  <ResendButton shareId={share.id} recipientId={r.id} email={r.email} disabled={!usable} />
                </li>
              ))}
            </ul>
            <div className="hidden overflow-hidden rounded-lg border md:block">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead>{t("detail.colEmail")}</TableHead>
                    <TableHead>{t("detail.colSending")}</TableHead>
                    <TableHead>{t("detail.colFirstDownload")}</TableHead>
                    <TableHead className="text-right">{t("detail.colDownloads")}</TableHead>
                    <TableHead className="w-28">
                      <span className="sr-only">{t("detail.colActions")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recipients.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="max-w-72 truncate font-medium">{r.email}</TableCell>
                      <TableCell>
                        <Badge variant={emailStatus[r.emailStatus].variant}>{emailStatus[r.emailStatus].label}</Badge>
                        {r.emailStatus === "errore" && r.emailError && <span className="mt-0.5 block text-xs text-destructive">{localizeStoredError(r.emailError, locale)}</span>}
                        {r.sentAt && r.emailStatus === "inviata" && <span className="mt-0.5 block text-xs text-muted-foreground">{formatDateTime(r.sentAt, locale)}</span>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{r.firstDownloadAt ? formatDateTime(r.firstDownloadAt, locale) : <span className="text-muted-foreground">{t("detail.notYet")}</span>}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.downloadCount}</TableCell>
                      <TableCell className="text-right">
                        <ResendButton shareId={share.id} recipientId={r.id} email={r.email} disabled={!usable} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </Section>

      <Section title={t("detail.historyTitle")} count={downloads.length > 0 ? t("detail.lastN", { count: downloads.length }) : undefined}>
        {downloads.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{t("detail.nobodyYet")}</p>
        ) : (
          <>
            <ul className="divide-y rounded-lg border md:hidden">
              {downloads.map((x) => (
                <li key={x.id} className="space-y-0.5 px-3 py-2.5">
                  <p className="truncate text-sm font-medium">{x.recipientEmail ?? t("detail.genericLink")}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(x.at, locale)} · {x.path ? baseName(x.path) : t("detail.allFilesZip")}
                  </p>
                  <p className="text-xs text-muted-foreground">{[describeUserAgent(x.userAgent, locale), x.ip].filter((v) => v && v !== "—").join(" · ")}</p>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-hidden rounded-lg border md:block">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead>{t("detail.colWhen")}</TableHead>
                    <TableHead>{t("detail.colWho")}</TableHead>
                    <TableHead>{t("detail.colWhat")}</TableHead>
                    <TableHead>{t("detail.colDevice")}</TableHead>
                    <TableHead>{t("detail.colIp")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {downloads.map((x) => (
                    <TableRow key={x.id}>
                      <TableCell className="whitespace-nowrap">{formatDateTime(x.at, locale)}</TableCell>
                      <TableCell className="max-w-56 truncate">{x.recipientEmail ?? <span className="text-muted-foreground">{t("detail.genericLink")}</span>}</TableCell>
                      <TableCell className="max-w-56 truncate">{x.path ? baseName(x.path) : t("detail.allFilesZip")}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{describeUserAgent(x.userAgent, locale)}</TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">{x.ip ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </Section>
    </>
  );
}
