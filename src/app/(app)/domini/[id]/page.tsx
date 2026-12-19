import { eq } from "drizzle-orm";
import { ChevronLeft, ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { DeleteDomainButton, DomainRefreshButtons } from "@/components/domain/domain-actions";
import { DomainFormDialog } from "@/components/domain/domain-form-dialog";
import { toEditableDomain } from "@/components/domain/editable";
import { eppStatusLabel } from "@/components/domain/epp-status";
import { relativeTime } from "@/components/domain/relative-time";
import { ExpiryBadge, SiteStatusDot, siteState } from "@/components/domain/site-status";
import { AgentEditNotice } from "@/components/service/agent-edit-notice";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db/client";
import { customer } from "@/db/schema";
import { defaultMonitorUrl, displayDomainName } from "@/domain/domain-name";
import { daysBetweenKeys, romeDateKey } from "@/domain/rome-time";
import { getFormat, getLocale, getT } from "@/i18n/server";
import calendarDomain from "@/i18n/messages/calendar-domain";
import { formatDate, formatDateTime, formatEuro, formatTime } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { domainUptime, getDomain } from "@/server/domains";
import { localizeStoredError } from "@/server/stored-errors";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(calendarDomain))("detail.pageTitle") };
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[9rem_1fr] sm:gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

const none = <span className="text-muted-foreground">—</span>;

function Box({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="space-y-2 text-sm">{children}</dl>
      </CardContent>
    </Card>
  );
}

// protocol names are not translated (RDAP, WHOIS); the manual source is
const SOURCE_NAME: Record<string, string> = { rdap: "RDAP", whois: "WHOIS" };
const BAR: Record<string, string> = { online: "bg-emerald-500", errore: "bg-amber-500", offline: "bg-red-500" };
const BAR_KEY: Record<string, "detail.bar.online" | "detail.bar.error" | "detail.bar.offline"> = {
  online: "detail.bar.online",
  errore: "detail.bar.error",
  offline: "detail.bar.offline",
};

export default async function DominioPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const t = await getT(calendarDomain);
  const f = await getFormat();
  const locale = await getLocale();
  const pct = (v: number | null) => (v === null ? "—" : `${f.number(v)}%`);
  const sourceLabel = (s: string) => SOURCE_NAME[s] ?? (s === "manuale" ? t("detail.source.manual") : s);
  const { id } = await params;
  const db = getDb();
  const now = new Date();
  const today = romeDateKey(now);
  const d = getDomain(db, id, today);
  if (!d) notFound();
  const c = d.customerId ? (db.select().from(customer).where(eq(customer.id, d.customerId)).get() ?? null) : null;
  const up = domainUptime(db, id, now);
  const site = siteState(d, locale);
  const shown = displayDomainName(d.name);
  const reading = !d.whoisCheckedAt && !d.whoisError;
  const sslDays = d.sslExpiresAt ? daysBetweenKeys(today, romeDateKey(d.sslExpiresAt)) : null;
  const url = d.monitorUrl ?? defaultMonitorUrl(d.name);

  return (
    <>
      <Link
        href="/domini"
        className="-ml-1 mb-3 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:min-h-0"
      >
        <ChevronLeft className="size-4" aria-hidden />
        {t("detail.back")}
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight break-words">{shown}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {c ? (
              <Link href={`/clienti/${c.id}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline md:min-h-0">
                {d.customerLabel}
              </Link>
            ) : (
              <span className="inline-flex min-h-11 items-center md:min-h-0">{t("noCustomer")}</span>
            )}
            <SiteStatusDot domain={d} locale={locale} />
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <DomainRefreshButtons id={d.id} monitorEnabled={d.monitorEnabled} />
          <DomainFormDialog domain={toEditableDomain(d, c)} />
          <DeleteDomainButton id={d.id} name={d.name} displayName={shown} />
        </div>
      </div>

      {reading && (
        <p role="status" className="mb-4 rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
          {t("detail.reading")}
        </p>
      )}
      {d.whoisError && (
        <p role="alert" className="mb-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-800 dark:text-red-300">
          {t("detail.readFailed", { error: localizeStoredError(d.whoisError, locale) })}
          {d.whoisCheckedAt && <span className="text-muted-foreground">{t("detail.readAttempt", { date: formatDateTime(d.whoisCheckedAt, locale) })}</span>}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Box title={t("detail.box.registration")}>
          <Row label={t("detail.row.registrar")}>{d.registrar ?? none}</Row>
          <Row label={t("detail.row.registeredAt")}>{d.registeredAt ? formatDate(d.registeredAt, locale) : none}</Row>
          <Row label={t("detail.row.expiresAt")}>
            <ExpiryBadge expiryKey={d.expiryKey} daysLeft={d.daysLeft} locale={locale} />
            {d.expiresAtManual && d.expiryKey === d.expiresAtManual && (
              <span className="ml-2 text-xs text-muted-foreground">{t("detail.row.manualDate")}</span>
            )}
          </Row>
          <Row label={t("detail.row.daysLeft")}>
            {d.daysLeft === null ? none : d.daysLeft < 0 ? t.plural("detail.row.expiredFor", -d.daysLeft) : d.daysLeft}
          </Row>
          <Row label={t("detail.row.status")}>
            {d.whoisStatus && d.whoisStatus.length > 0 ? (
              <ul className="space-y-0.5">
                {d.whoisStatus.map((s) => (
                  <li key={s} title={s}>
                    {eppStatusLabel(s, locale)}
                  </li>
                ))}
              </ul>
            ) : (
              none
            )}
          </Row>
          <Row label={t("detail.row.lastRead")}>
            {d.whoisCheckedAt
              ? `${formatDateTime(d.whoisCheckedAt, locale)}${d.whoisSource ? ` · ${t("detail.row.source", { source: sourceLabel(d.whoisSource) })}` : ""}`
              : t("detail.row.never")}
          </Row>
        </Box>

        <Box title={t("detail.box.dns")}>
          <Row label={t("detail.row.dnsProvider")}>{d.dnsProvider ?? none}</Row>
          <Row label={t("detail.row.nameservers")}>{d.nameservers && d.nameservers.length > 0 ? <span className="font-mono text-xs">{d.nameservers.join(", ")}</span> : none}</Row>
          <Row label="A (IPv4)">{d.dns?.a?.length ? <span className="font-mono text-xs">{d.dns.a.join(", ")}</span> : none}</Row>
          <Row label="AAAA (IPv6)">{d.dns?.aaaa?.length ? <span className="font-mono text-xs break-all">{d.dns.aaaa.join(", ")}</span> : none}</Row>
          <Row label={t("detail.row.mail")}>
            {d.dns?.mx?.length ? (
              <ul className="space-y-0.5 font-mono text-xs">
                {[...d.dns.mx]
                  .sort((a, b) => a.priority - b.priority)
                  .map((m) => (
                    <li key={`${m.priority}-${m.exchange}`}>
                      {m.priority} {m.exchange}
                    </li>
                  ))}
              </ul>
            ) : (
              none
            )}
          </Row>
        </Box>

        <Box title={t("detail.box.site")}>
          <Row label={t("detail.row.status")}>
            <span className="inline-flex flex-wrap items-center gap-x-2">
              <SiteStatusDot domain={d} locale={locale} />
              {d.monitorEnabled && d.siteStatusSince && (
                <span className="text-muted-foreground">{t("detail.row.since", { date: formatDateTime(d.siteStatusSince, locale) })}</span>
              )}
            </span>
          </Row>
          {d.monitorEnabled && (
            <>
              <Row label={t("detail.row.address")}>
                <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
                  <span className="break-all">{url}</span>
                  <ExternalLink className="size-3.5 shrink-0" aria-hidden />
                </a>
              </Row>
              <Row label={t("detail.row.httpCode")}>{d.siteHttpStatus ?? none}</Row>
              {d.siteError && (
                <Row label={t("detail.row.error")}>
                  <span className={cn(site.key === "online" ? "" : site.text)}>{d.siteError}</span>
                </Row>
              )}
              <Row label={t("detail.row.response")}>{d.siteResponseMs === null ? none : `${d.siteResponseMs} ms`}</Row>
              <Row label={t("detail.row.lastCheck")}>
                {d.siteCheckedAt ? `${relativeTime(d.siteCheckedAt, now, locale)} (${formatTime(d.siteCheckedAt, locale)})` : t("detail.row.never")}
              </Row>
            </>
          )}
          <Row label={t("detail.row.uptime")}>
            <span className="tabular-nums">
              {t("detail.uptime", { day: pct(up.pct24h), week: pct(up.pct7d), month: pct(up.pct30d) })}
            </span>
          </Row>
          <div className="pt-1">
            <p className="mb-1.5 text-muted-foreground">{t("detail.row.lastHours")}</p>
            <ul className="flex h-8 gap-px" aria-label={t("detail.barsLabel")}>
              {up.bars.map((b) => {
                const label = `${formatTime(b.start, locale)}: ${b.status ? t(BAR_KEY[b.status]) : t("detail.bar.none")}`;
                return (
                  <li
                    key={b.start.getTime()}
                    title={label}
                    aria-label={label}
                    className={cn("min-w-0 flex-1 rounded-[2px]", b.status ? BAR[b.status] : "bg-muted")}
                  />
                );
              })}
            </ul>
            <div className="mt-1 flex justify-between text-xs text-muted-foreground" aria-hidden>
              <span>{t("detail.hoursAgo")}</span>
              <span>{t("relative.now")}</span>
            </div>
          </div>
          <Row label={t("detail.row.ssl")}>
            {d.sslExpiresAt && sslDays !== null ? (
              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                {t("detail.sslExpires", { date: formatDate(d.sslExpiresAt, locale) })}
                {d.sslIssuer && <span className="text-muted-foreground">· {d.sslIssuer}</span>}
                {sslDays <= 14 && (
                  <span className="rounded-4xl bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-700 dark:text-red-300">
                    {sslDays < 0 ? t("detail.sslExpired") : sslDays === 0 ? t("detail.sslToday") : t.plural("detail.sslIn", sslDays)}
                  </span>
                )}
              </span>
            ) : (
              none
            )}
          </Row>
        </Box>

        <Box title={t("detail.box.renewal")}>
          <Row label={t("detail.row.managed")}>{d.managedByUs ? t("detail.row.managedYes") : t("detail.row.managedNo")}</Row>
          {d.managedByUs && (
            <>
              <Row label={t("detail.row.price")}>
                {d.renewalPriceCents === null ? none : t("detail.row.priceWithVat", { amount: formatEuro(d.renewalPriceCents, locale) })}
              </Row>
              <Row label={t("detail.row.reminder")}>
                {!c ? t("detail.row.reminderNoCustomer") : d.reminderEnabled ? t("detail.row.reminderOn") : t("detail.row.reminderOff")}
                {d.agentEditedAt && (
                  <span className="mt-1 block">
                    <AgentEditNotice kind="dominio" id={d.id} customerId={c?.id} />
                  </span>
                )}
              </Row>
            </>
          )}
          <Row label={t("detail.row.monitoring")}>{d.monitorEnabled ? t("detail.row.monitorOn") : t("detail.row.monitorOff")}</Row>
          {d.notes && (
            <Row label={t("detail.row.notes")}>
              <span className="whitespace-pre-wrap">{d.notes}</span>
            </Row>
          )}
        </Box>
      </div>
    </>
  );
}
