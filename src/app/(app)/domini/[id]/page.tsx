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
import { formatDate, formatDateTime, formatEuro, formatTime } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { domainUptime, getDomain } from "@/server/domains";

export const metadata: Metadata = { title: "Dominio · inKarma CRM" };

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

const SOURCE: Record<string, string> = { rdap: "RDAP", whois: "WHOIS", manuale: "inserita a mano" };
const pct = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("it-IT")}%`);
const BAR: Record<string, string> = { online: "bg-emerald-500", errore: "bg-amber-500", offline: "bg-red-500" };
const BAR_TEXT: Record<string, string> = { online: "online", errore: "errore", offline: "offline" };

export default async function DominioPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const db = getDb();
  const now = new Date();
  const today = romeDateKey(now);
  const d = getDomain(db, id, today);
  if (!d) notFound();
  const c = db.select().from(customer).where(eq(customer.id, d.customerId)).get();
  if (!c) notFound();
  const up = domainUptime(db, id, now);
  const site = siteState(d);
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
        Domini
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight break-words">{shown}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <Link href={`/clienti/${c.id}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline md:min-h-0">
              {d.customerLabel}
            </Link>
            <SiteStatusDot domain={d} />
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
          Lettura dati in corso… Ricarica la pagina tra qualche istante.
        </p>
      )}
      {d.whoisError && (
        <p role="alert" className="mb-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-800 dark:text-red-300">
          Lettura dei dati del dominio non riuscita: {d.whoisError}
          {d.whoisCheckedAt && <span className="text-muted-foreground"> (tentativo del {formatDateTime(d.whoisCheckedAt)})</span>}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Box title="Registrazione">
          <Row label="Registrar">{d.registrar ?? none}</Row>
          <Row label="Registrato il">{d.registeredAt ? formatDate(d.registeredAt) : none}</Row>
          <Row label="Scade il">
            <ExpiryBadge expiryKey={d.expiryKey} daysLeft={d.daysLeft} />
            {d.expiresAtManual && d.expiryKey === d.expiresAtManual && (
              <span className="ml-2 text-xs text-muted-foreground">data inserita a mano</span>
            )}
          </Row>
          <Row label="Giorni mancanti">
            {d.daysLeft === null ? none : d.daysLeft < 0 ? `Scaduto da ${-d.daysLeft} giorni` : d.daysLeft}
          </Row>
          <Row label="Stato">
            {d.whoisStatus && d.whoisStatus.length > 0 ? (
              <ul className="space-y-0.5">
                {d.whoisStatus.map((s) => (
                  <li key={s} title={s}>
                    {eppStatusLabel(s)}
                  </li>
                ))}
              </ul>
            ) : (
              none
            )}
          </Row>
          <Row label="Ultima lettura">
            {d.whoisCheckedAt ? `${formatDateTime(d.whoisCheckedAt)}${d.whoisSource ? ` · fonte ${SOURCE[d.whoisSource]}` : ""}` : "Mai"}
          </Row>
        </Box>

        <Box title="DNS">
          <Row label="Provider DNS">{d.dnsProvider ?? none}</Row>
          <Row label="Nameserver">{d.nameservers && d.nameservers.length > 0 ? <span className="font-mono text-xs">{d.nameservers.join(", ")}</span> : none}</Row>
          <Row label="A (IPv4)">{d.dns?.a?.length ? <span className="font-mono text-xs">{d.dns.a.join(", ")}</span> : none}</Row>
          <Row label="AAAA (IPv6)">{d.dns?.aaaa?.length ? <span className="font-mono text-xs break-all">{d.dns.aaaa.join(", ")}</span> : none}</Row>
          <Row label="Posta (MX)">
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

        <Box title="Sito">
          <Row label="Stato">
            <span className="inline-flex flex-wrap items-center gap-x-2">
              <SiteStatusDot domain={d} />
              {d.monitorEnabled && d.siteStatusSince && (
                <span className="text-muted-foreground">da {formatDateTime(d.siteStatusSince)}</span>
              )}
            </span>
          </Row>
          {d.monitorEnabled && (
            <>
              <Row label="Indirizzo">
                <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
                  <span className="break-all">{url}</span>
                  <ExternalLink className="size-3.5 shrink-0" aria-hidden />
                </a>
              </Row>
              <Row label="Codice HTTP">{d.siteHttpStatus ?? none}</Row>
              {d.siteError && (
                <Row label="Errore">
                  <span className={cn(site.key === "online" ? "" : site.text)}>{d.siteError}</span>
                </Row>
              )}
              <Row label="Risposta">{d.siteResponseMs === null ? none : `${d.siteResponseMs} ms`}</Row>
              <Row label="Ultimo controllo">{d.siteCheckedAt ? `${relativeTime(d.siteCheckedAt, now)} (${formatTime(d.siteCheckedAt)})` : "Mai"}</Row>
            </>
          )}
          <Row label="Uptime">
            <span className="tabular-nums">
              24 ore {pct(up.pct24h)} · 7 giorni {pct(up.pct7d)} · 30 giorni {pct(up.pct30d)}
            </span>
          </Row>
          <div className="pt-1">
            <p className="mb-1.5 text-muted-foreground">Ultime 24 ore</p>
            <ul className="flex h-8 gap-px" aria-label="Controlli delle ultime 24 ore, una barra ogni 30 minuti">
              {up.bars.map((b) => {
                const label = `${formatTime(b.start)}: ${b.status ? BAR_TEXT[b.status] : "nessun dato"}`;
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
              <span>24 ore fa</span>
              <span>adesso</span>
            </div>
          </div>
          <Row label="Certificato SSL">
            {d.sslExpiresAt && sslDays !== null ? (
              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                scade il {formatDate(d.sslExpiresAt)}
                {d.sslIssuer && <span className="text-muted-foreground">· {d.sslIssuer}</span>}
                {sslDays <= 14 && (
                  <span className="rounded-4xl bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-700 dark:text-red-300">
                    {sslDays < 0 ? "scaduto" : sslDays === 0 ? "scade oggi" : `scade tra ${sslDays} ${sslDays === 1 ? "giorno" : "giorni"}`}
                  </span>
                )}
              </span>
            ) : (
              none
            )}
          </Row>
        </Box>

        <Box title="Rinnovo">
          <Row label="Gestito da noi">{d.managedByUs ? "Sì" : "No: il rinnovo lo gestisce il cliente o altri"}</Row>
          {d.managedByUs && (
            <>
              <Row label="Prezzo annuo">{d.renewalPriceCents === null ? none : `${formatEuro(d.renewalPriceCents)} + IVA`}</Row>
              <Row label="Promemoria al cliente">
                {d.reminderEnabled ? "Attivi" : "Disattivati"}
                {d.agentEditedAt && (
                  <span className="mt-1 block">
                    <AgentEditNotice kind="dominio" id={d.id} customerId={d.customerId} />
                  </span>
                )}
              </Row>
            </>
          )}
          <Row label="Monitoraggio">{d.monitorEnabled ? "Attivo" : "Spento"}</Row>
          {d.notes && (
            <Row label="Note">
              <span className="whitespace-pre-wrap">{d.notes}</span>
            </Row>
          )}
        </Box>
      </div>
    </>
  );
}
